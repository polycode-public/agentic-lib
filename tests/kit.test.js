// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import "../kit/test/kit/own-env.mjs";
import { spawnSync } from "child_process";
import { chmodSync, existsSync, mkdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VERSION } from "../src/package.mjs";
import {
  GUARD,
  KIT,
  newFolder,
  newPackage,
  newRepository,
  read,
  readJson,
  removeFolders,
  ROOT,
  run,
  tree,
  write,
} from "./kit-world.js";

const PIN = ".agentic-lib/kit.json";
let lib;
let repo;

beforeAll(() => {
  lib = newPackage();
});
beforeEach(() => {
  repo = newRepository();
});
afterAll(removeFolders);

const init = (...args) => run(lib, "init", "--target", repo, ...args);
const check = (from = lib) => run(from, "check", "--target", repo);
const update = (from = lib, ...args) => run(from, "update", "--target", repo, ...args);
const change = (path, edit) => {
  const doc = readJson(repo, path);
  edit(doc);
  write(repo, { [path]: doc });
};

// A command that stops: its exit code, a line of its answer, and no byte changed.
function expectRefusal(command, ...texts) {
  const before = tree(repo);
  const { code, out } = command();
  expect(code).toBe(1);
  for (const text of texts) expect(out).toContain(text);
  expect(tree(repo)).toEqual(before);
}

describe("init", () => {
  it("lays the kit in an empty repository, and check passes with one line", () => {
    expect(init().code).toBe(0);
    expect(Object.keys(tree(repo))).toEqual(
      [
        PIN,
        ".agentic-lib/PARTS.md",
        ".github/workflows/x.yml",
        ".gitignore",
        ".npmrc",
        "NEXT.md",
        "bin/tool",
        "lib/a.mjs",
        "package.json",
        "raw.txt",
        "repositories.toml",
        "settings.json",
      ].sort(),
    );
    const answer = check();
    expect(answer.code).toBe(0);
    expect(answer.lines).toHaveLength(1);
    expect(answer.out).toContain("11 files and 7 merged values hold");
  });

  it("fills the facts, and leaves a GitHub expression and a verbatim file as they are", () => {
    write(repo, { "repositories.toml": '[supervisor]\nfolder = "f"\ngithub = "o/r"\ncheck = "make $& test"\n' });
    init();
    expect(read(repo, "bin/tool")).toBe("#!/bin/sh\necho make $& test\n");
    expect(read(repo, ".github/workflows/x.yml")).toBe("name: x\n# o/r ${{ github.ref }} ${{matrix}}\n");
    expect(read(repo, "raw.txt")).toBe("{{not_a_fact}}\n");
    expect(read(repo, "NEXT.md")).toBe("# The board of f\n");
  });

  it("gives a file the version that runs, which the facts cannot change and a new version moves", () => {
    const kit = { "lib/command.md": "npx agentic-lib@{{kit_version}}\n" };
    write(repo, {
      "repositories.toml": '[supervisor]\nfolder = "f"\ngithub = "o/r"\ncheck = "x"\nkit_version = "1.2.3"\n',
    });
    for (const [command, version] of [
      ["init", "9.0.0"],
      ["update", "9.1.0"],
    ]) {
      const from = newPackage({ version, kit });
      expect(run(from, command, "--target", repo).code).toBe(0);
      expect(read(repo, "lib/command.md")).toBe(`npx agentic-lib@${version}\n`);
      expect(run(from, "check", "--target", repo).code).toBe(0);
    }
  });

  it("reads the first facts from the folder and from the remote", () => {
    spawnSync("git", ["init", "-q", repo]);
    spawnSync("git", ["-C", repo, "remote", "add", "origin", "git@github.com:some-one/the.repo.git"]);
    init();
    expect(read(repo, "repositories.toml")).toContain('github = "some-one/the.repo"');
  });

  it("says when there is no remote to read", () => {
    expect(init().out).toContain('no remote "origin"');
  });

  it("keeps the executable bit, and pins the hash of each file as laid", () => {
    init();
    expect(statSync(join(repo, "bin/tool")).mode & 0o111).toBe(0o111);
    expect(statSync(join(repo, "lib/a.mjs")).mode & 0o111).toBe(0);
    const pin = readJson(repo, PIN);
    expect(pin.version).toBe("9.0.0");
    expect(pin.parts).toEqual([]);
    expect(pin.files["bin/tool"]).toEqual({
      set: "kit",
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      executable: true,
    });
  });

  it("stops at a missing fact, with its name and its files", () => {
    write(repo, { "repositories.toml": '[supervisor]\nfolder = "f"\ngithub = "o/r"\n' });
    expectRefusal(init, 'the fact "check" is missing', "bin/tool");
  });

  it("stops at every file that it did not lay, and --adopt replaces them", () => {
    write(repo, { "bin/tool": "mine\n", "lib/a.mjs": "mine\n", "raw.txt": KIT["raw.txt"], "other.txt": "mine\n" });
    expectRefusal(init, "bin/tool", "lib/a.mjs", "--adopt");
    expect(init().out).not.toContain("raw.txt");
    expect(init("--adopt").code).toBe(0);
    expect(read(repo, "lib/a.mjs")).toBe(KIT["lib/a.mjs"]);
    expect(read(repo, "other.txt")).toBe("mine\n");
    expect(statSync(join(repo, "bin/tool")).mode & 0o111).toBe(0o111);
    expect(check().code).toBe(0);
  });

  it("never replaces a once file, with --adopt too", () => {
    write(repo, { "NEXT.md": "my board\n" });
    init("--adopt");
    expect(read(repo, "NEXT.md")).toBe("my board\n");
    expect(check().code).toBe(0);
  });

  it("writes nothing on a dry run, and names each write", () => {
    const { code, lines } = init("--dry-run");
    expect(code).toBe(0);
    expect(lines).toContain("would add bin/tool");
    expect(lines).toContain(`would add ${PIN}`);
    expect(tree(repo)).toEqual({});
  });

  it("stops when the kit is laid already", () => {
    init();
    expectRefusal(init, "Run update");
  });

  it("stops where a folder, a link or a file above is in the way", () => {
    mkdirSync(join(repo, "raw.txt"));
    writeFileSync(join(repo, "lib"), "a file\n");
    symlinkSync(newFolder(), join(repo, "bin"));
    expectRefusal(init, "raw.txt: it is a folder", "lib/a.mjs:", "bin/tool: its folder is a link that leads outside");
  });

  it("ends with 2 on a wrong option, and with 1 on a target that does not exist", () => {
    expect(init("--frob").code).toBe(2);
    expect(run(lib, "init", "--target", join(repo, "none")).code).toBe(1);
  });
});

describe("the hooks of git", () => {
  const git = (...args) => spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" }).stdout.trim();
  let hooked;
  beforeAll(() => {
    hooked = newPackage({ kit: { ".githooks/pre-commit": "#!/bin/sh\n" } });
  });

  it("are the kit's after init, and a dry run does not set them", () => {
    git("init", "-q");
    const dry = run(hooked, "init", "--target", repo, "--dry-run");
    expect(dry.lines).toContain("would set core.hooksPath to .githooks");
    expect(git("config", "--local", "core.hooksPath")).toBe("");
    expect(run(hooked, "init", "--target", repo).lines).toContain("set core.hooksPath to .githooks");
    expect(git("config", "--local", "core.hooksPath")).toBe(".githooks");
    expect(update(hooked).out).not.toContain("hooksPath");
  });

  const localPath = () => git("config", "--local", "core.hooksPath");
  const shell = (line) => spawnSync("sh", ["-c", line], { cwd: repo, encoding: "utf8" });
  const back = (out) => /^yours: .* To run them again: (git .*)$/m.exec(out)[1];
  const hookOf = (name) => {
    write(repo, { [`.git/hooks/${name}`]: "#!/bin/sh\necho MINE\n" });
    chmodSync(join(repo, ".git/hooks", name), 0o755);
  };

  it("stop init and add at another folder that the repository chose, and --adopt says how to get it back", () => {
    git("init", "-q");
    git("config", "core.hooksPath", ".my hooks");
    expectRefusal(() => run(hooked, "init", "--target", repo), "git reads its hooks from .my hooks");
    expect(localPath()).toBe(".my hooks");
    const { code, out } = run(hooked, "init", "--adopt", "--target", repo);
    expect(code, out).toBe(0);
    expect(localPath()).toBe(".githooks");
    shell(back(out));
    expect(localPath()).toBe(".my hooks");
    expectRefusal(() => run(hooked, "add", "extra", "--target", repo), "git reads its hooks from .my hooks");
    expect(update(hooked).out).toContain("git reads its hooks from .my hooks, so the hooks in .githooks do not run");
    expect(localPath()).toBe(".my hooks");
  });

  it("stop init at a hook in .git/hooks, and not at an example of git", () => {
    git("init", "-q");
    hookOf("pre-push.sample");
    hookOf("pre-commit");
    expectRefusal(
      () => run(hooked, "init", "--target", repo),
      "these hooks are in .git/hooks: pre-commit, and they would stop",
    );
    expect(localPath()).toBe("");
    const { out } = run(hooked, "init", "--adopt", "--target", repo);
    expect(localPath()).toBe(".githooks");
    shell(back(out));
    const commit = ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "--allow-empty", "-m", "x"];
    expect(spawnSync("git", ["-C", repo, ...commit], { encoding: "utf8" }).stderr).toContain("MINE");
    // A command that does not ask leaves them, and says that those of the kit do not run.
    expect(update(hooked).out).toContain(
      "these hooks are in .git/hooks: pre-commit, so the hooks in .githooks do not run",
    );
    expect(localPath()).toBe("");
  });

  // `rev-parse --path-format` came with git 2.31. An older one prints the option itself as its first line, and ends with 0.
  it("stop init at a hook in .git/hooks with a git before 2.31 too", () => {
    git("init", "-q");
    hookOf("pre-commit");
    const old = newFolder();
    const real = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
    const text = `#!/bin/bash\nwords=()\nfor word; do\n  case "$word" in --path-format*) echo "$word" ;; *) words+=("$word") ;; esac\ndone\nexec ${real} "\${words[@]}"\n`;
    writeFileSync(join(old, "git"), text, { mode: 0o755 });
    const { PATH } = process.env;
    try {
      process.env.PATH = `${old}:${PATH}`;
      expectRefusal(() => run(hooked, "init", "--target", repo), "these hooks are in .git/hooks: pre-commit");
    } finally {
      process.env.PATH = PATH;
    }
  });

  it("do not change a repository that holds the target", () => {
    mkdirSync(join(repo, "inside"));
    expectRefusal(() => run(hooked, "init", "--target", join(repo, "inside")), "is not the root of a git repository");
    expect(git("config", "--local", "core.hooksPath")).toBe("");
  });
});

describe("check", () => {
  beforeEach(() => init());

  it.each([
    ["a changed byte", () => writeFileSync(join(repo, "lib/a.mjs"), "export const a = 2;\n"), "lib/a.mjs: changed"],
    ["a missing file", () => rmSync(join(repo, "raw.txt")), "raw.txt: missing"],
    ["a lost executable bit", () => chmodSync(join(repo, "bin/tool"), 0o644), "bin/tool: its executable bit changed"],
    [
      "a changed key",
      () => change("package.json", (doc) => (doc.engines.node = ">=20")),
      'package.json: the kit\'s value is gone: engines.node is ">=24.0.0"',
    ],
    [
      "a removed item",
      () => change("settings.json", (doc) => (doc.permissions.deny = [])),
      "settings.json: the kit's value is gone: permissions.deny",
    ],
    [
      "a changed hook",
      () => change("settings.json", (doc) => (doc.hooks.PreToolUse[0].hooks[0].timeout = 1)),
      "settings.json: the kit's value is gone: hooks.PreToolUse",
    ],
    [
      "a removed line",
      () => writeFileSync(join(repo, ".gitignore"), "node_modules/\n"),
      '.gitignore: the kit\'s value is gone: the line "# secrets"',
    ],
    [
      "a missing fact",
      () => writeFileSync(join(repo, "repositories.toml"), '[supervisor]\nfolder = "f"\ngithub = "o/r"\n'),
      'the fact "check" is missing',
    ],
  ])("ends with 1 at %s", (_name, damage, cause) => {
    damage();
    const { code, out } = check();
    expect(code).toBe(1);
    expect(out).toContain(cause);
  });

  it("ends with 1 when the command is another version than the pin", () => {
    const { code, lines } = check(newPackage({ version: "9.1.0" }));
    expect(code).toBe(1);
    expect(lines).toEqual([expect.stringContaining("it pins 9.0.0, and this command is 9.1.0")]);
  });

  it("ends with 1 at a fact with a new value, and update lays it", () => {
    write(repo, { "repositories.toml": '[supervisor]\nfolder = "f"\ngithub = "o/r"\ncheck = "make"\n' });
    expect(check().out).toContain("bin/tool: the pin differs");
    expect(update().code).toBe(0);
    expect(read(repo, "bin/tool")).toContain("make");
    expect(check().code).toBe(0);
  });

  it("ends with 1 when the pin was changed to hide a changed file", () => {
    const other = newPackage({ kit: { "lib/a.mjs": "export const a = 2;\n" } });
    expect(check(other).out).toContain("lib/a.mjs: the pin differs");
  });

  it("does not read a once file", () => {
    writeFileSync(join(repo, "NEXT.md"), "changed\n");
    expect(check().code).toBe(0);
    rmSync(join(repo, "NEXT.md"));
    expect(check().code).toBe(0);
  });

  it("stops with no pin, with a pin that is not JSON, and with a pin that leads outside", () => {
    writeFileSync(join(repo, PIN), "{");
    expectRefusal(check, "not valid JSON");
    write(repo, { [PIN]: { version: "9.0.0", parts: [], files: { "../a": { sha256: "" } } } });
    expectRefusal(update, "../a");
    rmSync(join(repo, PIN));
    expectRefusal(check, "Run init");
  });
});

describe("the merge", () => {
  const OWN_SETTINGS = {
    model: "mine",
    permissions: { allow: ["ls"], deny: ["mine"] },
    hooks: { PreToolUse: [{ matcher: "Edit", hooks: [{ type: "command", command: "mine" }] }] },
  };

  it("keeps the consumer's own content, and puts the kit's beside it", () => {
    write(repo, {
      "settings.json": OWN_SETTINGS,
      "package.json": { name: "mine", scripts: { test: "t" } },
      ".gitignore": "/mine\n!.env\n",
    });
    expect(init().code).toBe(0);
    expect(readJson(repo, "settings.json")).toEqual({
      model: "mine",
      permissions: { allow: ["ls"], deny: ["mine", "push --force"] },
      hooks: { PreToolUse: [...OWN_SETTINGS.hooks.PreToolUse, { matcher: "Bash", hooks: [GUARD] }] },
    });
    expect(readJson(repo, "package.json")).toEqual({
      name: "mine",
      scripts: { test: "t", kit: "bin/tool" },
      engines: { node: ">=24.0.0" },
    });
    expect(read(repo, ".gitignore")).toBe("node_modules/\n# secrets\n.env\n/mine\n!.env\n");
    expect(check().code).toBe(0);
  });

  it("lets the consumer add a permission, a hook, a script, a dependency and a line later", () => {
    init();
    change("settings.json", (doc) => {
      doc.permissions.allow = ["ls"];
      doc.permissions.deny.unshift("mine");
      doc.hooks.PreToolUse[0].hooks.push({ type: "command", command: "mine" });
      doc.hooks.Stop = [{ hooks: [{ type: "command", command: "mine" }] }];
    });
    change("package.json", (doc) =>
      Object.assign(doc, { dependencies: { a: "1" }, scripts: { ...doc.scripts, mine: "m" } }),
    );
    writeFileSync(join(repo, ".gitignore"), read(repo, ".gitignore") + "/mine\n");
    expect(check().code).toBe(0);
    const before = tree(repo);
    expect(update().out).toContain("0 writes");
    expect(tree(repo)).toEqual(before);
  });

  it("stops at a value of the consumer for a key of the kit, and --adopt replaces it", () => {
    write(repo, { "package.json": { engines: { node: ">=22" } } });
    expectRefusal(init, 'package.json: engines.node is ">=22", and the kit has ">=24.0.0"');
    expect(init("--adopt").code).toBe(0);
    expect(readJson(repo, "package.json").engines.node).toBe(">=24.0.0");
  });

  it("stops at a file that is not JSON", () => {
    write(repo, { "settings.json": "// a comment\n{}\n" });
    expectRefusal(init, "settings.json is not valid JSON");
  });

  it("keeps the indent of the consumer's file", () => {
    write(repo, { "package.json": '{\n    "name": "mine"\n}\n' });
    init();
    expect(read(repo, "package.json")).toContain('\n    "engines": {\n        "node"');
  });
});

describe("update", () => {
  const newer = (kit) => newPackage({ version: "9.1.0", kit });

  it("adds, replaces and deletes files, and moves the pin", () => {
    init();
    const next = newer({ "lib/a.mjs": undefined, "lib/deep/b.mjs": "b\n", "raw.txt": "new\n" });
    const { code, lines } = update(next);
    expect(code).toBe(0);
    expect(lines).toEqual(
      expect.arrayContaining(["add lib/deep/b.mjs", "replace raw.txt", "delete lib/a.mjs", `replace ${PIN}`]),
    );
    expect(existsSync(join(repo, "lib/a.mjs"))).toBe(false);
    expect(readJson(repo, PIN).version).toBe("9.1.0");
    expect(check(next).code).toBe(0);
  });

  it("removes a folder that it left empty", () => {
    init();
    update(newer({ "lib/a.mjs": undefined }));
    expect(existsSync(join(repo, "lib"))).toBe(false);
  });

  it("writes nothing on a dry run, and names each write", () => {
    init();
    const before = tree(repo);
    expect(update(newer({ "raw.txt": "new\n" }), "--dry-run").lines).toContain("would replace raw.txt");
    expect(tree(repo)).toEqual(before);
  });

  it("stops at each file that the consumer changed, also one that the new kit deletes", () => {
    init();
    write(repo, { "raw.txt": "mine\n", "lib/a.mjs": "mine\n" });
    expectRefusal(() => update(newer({ "lib/a.mjs": undefined })), "raw.txt", "lib/a.mjs");
    expectRefusal(() => update(newer({ "lib/a.mjs": undefined }), "--adopt"), "raw.txt");
  });

  it("lays a deleted file again, and stops at a new file that the consumer has", () => {
    init();
    rmSync(join(repo, "raw.txt"));
    write(repo, { "new.txt": "mine\n" });
    const next = newer({ "new.txt": "kit\n" });
    expectRefusal(() => update(next), "new.txt", "--adopt");
    expect(update(next, "--adopt").code).toBe(0);
    expect(read(repo, "new.txt")).toBe("kit\n");
    expect(read(repo, "raw.txt")).toBe(KIT["raw.txt"]);
  });

  it("keeps a once file that changed, and does not lay a deleted one again", () => {
    init();
    writeFileSync(join(repo, "repositories.toml"), read(repo, "repositories.toml") + '\n[mine]\nfolder = "m"\n');
    rmSync(join(repo, "NEXT.md"));
    expect(update(newer({ "NEXT.md": "new\n", "repositories.toml": "[supervisor]\n" })).code).toBe(0);
    expect(read(repo, "repositories.toml")).toContain("[mine]");
    expect(existsSync(join(repo, "NEXT.md"))).toBe(false);
  });

  it("changes, adds and removes the kit's keys and lines, and keeps the consumer's", () => {
    init();
    const mine = { type: "command", command: "mine" };
    change("settings.json", (doc) => doc.hooks.PreToolUse[0].hooks.push(mine));
    change("package.json", (doc) => (doc.name = "mine"));
    writeFileSync(join(repo, ".gitignore"), read(repo, ".gitignore") + "/mine\n");
    const guard = { ...GUARD, timeout: 30 };
    const next = newer({
      "package.json": { engines: { node: ">=26" }, type: "module" },
      "settings.json": { hooks: { PreToolUse: [{ matcher: "Bash", hooks: [guard] }] } },
      "gitignore": "node_modules/\n.DS_Store\n",
    });
    expect(update(next).code).toBe(0);
    expect(readJson(repo, "package.json")).toEqual({ name: "mine", engines: { node: ">=26" }, type: "module" });
    expect(readJson(repo, "settings.json")).toEqual({
      hooks: {
        PreToolUse: [
          { matcher: "Bash", hooks: [mine] },
          { matcher: "Bash", hooks: [guard] },
        ],
      },
    });
    expect(read(repo, ".gitignore")).toBe("node_modules/\n.DS_Store\n/mine\n");
    expect(check(next).code).toBe(0);
  });

  it("stops at a key of the kit that the consumer changed", () => {
    init();
    change("package.json", (doc) => (doc.engines.node = ">=25"));
    expectRefusal(() => update(newer({})), 'package.json: engines.node is ">=25", and the kit has ">=24.0.0"');
  });

  it("moves back to an older version with --back alone", () => {
    run(newer({}), "init", "--target", repo);
    expectRefusal(update, "pins 9.1.0, and this command is 9.0.0, which is older", "give --back");
    expectRefusal(() => run(lib, "add", "extra", "--target", repo), "which is older. Run 9.1.0.");
    expect(update(lib, "--back").out).toContain("9.1.0 to 9.0.0");
    expect(check().code).toBe(0);
  });

  it("stops with no pin", () => expectRefusal(update, "Run init"));
});

describe("a part", () => {
  const add = (...args) => run(lib, "add", ...args, "--target", repo);
  const remove = (...args) => run(lib, "remove", ...args, "--target", repo);

  it("lays its files and its keys, and check covers them", () => {
    init();
    expect(add("extra").code).toBe(0);
    expect(readJson(repo, "package.json").scripts).toEqual({ kit: "bin/tool", extra: "extra/run" });
    expect(readJson(repo, "settings.json").permissions.deny).toEqual(["push --force", "extra"]);
    expect(statSync(join(repo, "extra/run")).mode & 0o111).toBe(0o111);
    expect(check().out).toContain("Parts: extra");
    rmSync(join(repo, "extra/run"));
    expect(check().out).toContain("extra/run: missing");
  });

  it("goes with no trace, and leaves what the consumer had or changed", () => {
    write(repo, { "package.json": { name: "mine", devDependencies: { extra: "1.0.0" } } });
    init();
    const before = tree(repo);
    add("extra");
    expect(remove("extra").code).toBe(0);
    expect(tree(repo)).toEqual(before);
    add("extra");
    writeFileSync(join(repo, "extra.toml"), "a = 2\n");
    remove("extra");
    expect(read(repo, "extra.toml")).toBe("a = 2\n");
    expect(check().code).toBe(0);
  });

  it("stops with no kit, at an unknown name, at another version and with no name", () => {
    expectRefusal(() => add("extra"), "Run init first");
    init();
    expectRefusal(() => add("nope"), "The parts are: engine, extra");
    expectRefusal(() => run(newPackage({ version: "9.1.0" }), "add", "extra", "--target", repo), "Run update first");
    expect(add().code).toBe(2);
  });
});

describe("add engine", () => {
  const add = (...args) => run(lib, "add", "engine", "--target", repo, ...args);

  it("lays the seeds in a repository with no kit, and keeps no pin", () => {
    write(repo, { "package.json": { name: "mine", scripts: { test: "mine" } }, "AGENTS.md": "old\n" });
    expect(add("--adopt").code).toBe(0);
    expect(existsSync(join(repo, ".github/workflows/on-intent.yml"))).toBe(true);
    expect(read(repo, "AGENTS.md")).toBe(read(lib, "seeds/AGENTS.md"));
    expect(existsSync(join(repo, "agentic-lib.toml"))).toBe(true);
    expect(readJson(repo, "package.json").name).toBe("mine");
    expect(existsSync(join(repo, PIN))).toBe(false);
    expect(existsSync(join(repo, "src/lib/main.js"))).toBe(false);
  });

  it("is a part of the pin in a repository with the kit", () => {
    init();
    expect(run(lib, "add", "engine", "--target", repo, "--adopt").code).toBe(0);
    expect(readJson(repo, PIN).parts).toEqual(["engine"]);
    expect(read(repo, "AGENTS.md")).toBe(read(lib, "seeds/AGENTS.md"));
    expect(check().code).toBe(0);
  });

  it("sets INTENT.md from a mission", () => {
    add("--mission", "8-kyu-remember-hello-world");
    expect(read(repo, "INTENT.md")).toBe(read(lib, "missions/8-kyu-remember-hello-world.md"));
  });

  it("writes nothing on a dry run", () => {
    expect(add("--dry-run").out).toContain("(dry run)");
    expect(tree(repo)).toEqual({});
  });

  it("has the seed's package.json, but for what the kit has and does, at the major version that runs", () => {
    const { type, scripts, devDependencies } = readJson(lib, "seeds/package.json");
    const own = Object.entries(scripts).filter(([name]) => !["init", "init:dry"].includes(name));
    const major = `#v${VERSION.split(".")[0]} `;
    expect(readJson(lib, "parts/engine/files/package.json")).toEqual({
      type,
      scripts: Object.fromEntries(own.map(([name, command]) => [name, command.replace(/#v\d+ /, major)])),
      devDependencies,
    });
  });

  it("runs the engine's unit tests in `npm test`, beside a kit that has tests of its own", () => {
    const kit = { "package.json": { engines: { node: ">=24.0.0" }, scripts: { "test:kit": "node --test" } } };
    const from = newPackage({ kit });
    run(from, "init", "--target", repo);
    expect(run(from, "add", "engine", "--target", repo).code).toBe(0);
    symlinkSync(join(ROOT, "node_modules"), join(repo, "node_modules"));
    const npmTest = (value) => {
      const test = `import { expect, it } from "vitest";\nit("a", () => expect(1).toBe(${value}));\n`;
      write(repo, { "tests/unit/a.test.js": test });
      return spawnSync("npm", ["test"], { cwd: repo, encoding: "utf8" }).status;
    };
    // A repository that has no unit test yet. Its first push must be green.
    expect(spawnSync("npm", ["test"], { cwd: repo, encoding: "utf8" }).status).toBe(0);
    expect(npmTest(1)).toBe(0);
    expect(npmTest(2)).not.toBe(0);
    expect(readJson(repo, "package.json").scripts["test:kit"]).toBe("node --test");
  });

  it("keeps the values of the pin through a purge", () => {
    init();
    run(lib, "add", "engine", "--target", repo, "--adopt");
    expect(run(lib, "reset", "--target", repo).code).toBe(0);
    expect(readJson(repo, "package.json").name).toBe("repo");
    expect(readJson(repo, "package.json").scripts.kit).toBe("bin/tool");
    expect(check().code).toBe(0);
  });
});

describe("a defect in the kit", () => {
  const broken = (kit, part) => run(newPackage({ kit, part }), "add", "extra", "--target", repo);

  it.each([
    ["an unknown key", { "kit.toml": 'onec = ["a"]\n' }, {}, "unknown keys onec"],
    ["a merge that does not exist", { "kit.toml": '[merge]\n"a" = "words"\n' }, {}, 'no merge "words"'],
    ["a once path with no file", { "NEXT.md": undefined }, {}, "it names NEXT.md, and has no file"],
    ["a name that npm leaves out", { ".npmrc": "a\n" }, {}, ".npmrc does not reach npm"],
    ["one path in two sets", {}, { "files/raw.txt": "a\n" }, "raw.txt is also in kit"],
    ["one key with two values", {}, { "files/package.json": { scripts: { kit: "other" } } }, "differ on one key"],
  ])("stops the command at %s", (_name, kit, part, cause) => {
    init();
    const { code, out } = broken(kit, part);
    expect(code).toBe(1);
    expect(out).toContain(cause);
  });
});
