// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// No command replaces or deletes a file that a person wrote, unless the person gives --adopt. Each command that writes runs
// here on a repository that has files of its own. Then the answers to a machine that lacks something.

import { spawnSync } from "child_process";
import { chmodSync, existsSync, lstatSync, readdirSync, rmSync, symlinkSync } from "fs";
import { dirname, join } from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { applyWrites } from "../src/disk.mjs";
import { isOlder } from "../src/pin.mjs";
import { partNames, readPart } from "../src/sets.mjs";
import {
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
const MISSION = "8-kyu-remember-hello-world";
const OTHER = "7-kyu-understand-fizz-buzz";
const WORKFLOWS = readdirSync(join(ROOT, "seeds/workflows")).map((file) => `.github/workflows/${file}`);
const SKELETON = [
  "src/lib/main.js",
  "src/web/lib.js",
  "src/web/index.html",
  "tests/unit/main.test.js",
  "tests/unit/web.test.js",
  "tests/behaviour/homepage.test.js",
];
const MINE = "mine\n";
const mine = (paths) => Object.fromEntries(paths.map((path) => [path, MINE]));

let lib;
let repo;
beforeAll(() => {
  // The part `smoke` has an example, which is the repository's, and a file that stays the part's.
  lib = newPackage({
    parts: {
      smoke: {
        "part.toml": 'summary = "Smoke."\nonce = ["smoke/example.js"]\nexamples = ["smoke/example.js"]\n',
        "files/smoke/example.js": "1;\n",
        "files/smoke/run.js": "2;\n",
      },
    },
  });
});
beforeEach(() => {
  repo = newRepository();
});
afterAll(removeFolders);

// A `gh` that writes each call in a file, one word on a line, and answers a list of branches.
function fakeGh(answer) {
  const folder = newFolder("gh-");
  write(folder, {
    gh: `#!${process.execPath}\nconst fs = require("fs");\nconst words = process.argv.slice(2);\nfs.appendFileSync(${JSON.stringify(join(folder, "calls"))}, JSON.stringify(words) + "\\n");\nif (words[1]?.includes("/branches")) console.log(${JSON.stringify(JSON.stringify(answer))});\n`,
  });
  chmodSync(join(folder, "gh"), 0o755);
  const calls = () =>
    read(folder, "calls")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  return { PATH: `${folder}:${process.env.PATH}`, calls };
}

const command = (...args) => run(lib, ...args, "--target", repo);
const mission = (name) => read(lib, `missions/${name}.md`);

// The command stops, names each of `paths` and no other, writes nothing, and gives one command that goes on.
function expectStop(args, paths) {
  const before = tree(repo);
  const { code, lines } = command(...args);
  expect(code).toBe(1);
  expect(lines[0]).toMatch(/^Nothing is written: these are yours/);
  expect(lines.slice(1, -1).map((line) => line.trim().split(": ")[0])).toEqual(expect.arrayContaining(paths));
  expect(lines).toHaveLength(paths.length + 2);
  expect(lines.at(-1)).toMatch(new RegExp(`run: npx .*@9\\.0\\.0 ${args.join(" ")} --adopt --target ${repo}$`));
  expect(tree(repo)).toEqual(before);
}

describe("the engine in a repository with files of its own and no pin", () => {
  const laid = [...WORKFLOWS, "AGENTS.md"];

  it.each([[["init", "--mission", MISSION]], [["add", "engine", "--mission", MISSION]]])(
    "%j stops, and --adopt replaces",
    (args) => {
      write(repo, mine([...laid, "INTENT.md", "agentic-lib.toml", "src/lib/main.js"]));
      // Without a pin both are one command, and the answer names the short one.
      const before = tree(repo);
      const { code, out } = command(...args);
      expect(code).toBe(1);
      for (const path of [...laid, "INTENT.md"]) expect(out).toContain(`\n  ${path}\n`);
      expect(out).not.toContain("main.js");
      expect(out).toMatch(new RegExp(`init --mission ${MISSION} --adopt --target ${repo}\\n$`));
      expect(tree(repo)).toEqual(before);

      expect(command(...args, "--adopt").code).toBe(0);
      expect(read(repo, "INTENT.md")).toBe(mission(MISSION));
      // What the command does not lay stays with --adopt too.
      expect([read(repo, "agentic-lib.toml"), read(repo, "src/lib/main.js")]).toEqual([MINE, MINE]);
    },
  );

  it("add engine stops for its workflows and AGENTS.md, and leaves INTENT.md", () => {
    write(repo, mine([...laid, "INTENT.md"]));
    expectStop(["add", "engine"], laid);
    expect(command("add", "engine", "--adopt").code).toBe(0);
    expect(read(repo, "INTENT.md")).toBe(MINE);
  });

  it("a file that git holds with no change is the person's all the same", () => {
    write(repo, mine(["INTENT.md"]));
    const git = (...args) => spawnSync("git", ["-C", repo, "-c", "user.name=a", "-c", "user.email=a@b.c", ...args]);
    git("add", "-A");
    expect(git("commit", "-q", "-m", "mine").status).toBe(0);
    expectStop(["init", "--mission", MISSION], ["INTENT.md"]);
  });

  it("a value of package.json that is the person's is named, and another one stays", () => {
    write(repo, { "package.json": { name: "mine", type: "commonjs", scripts: { test: "mine", own: "x" } } });
    const { code, out } = command("add", "engine");
    expect(code).toBe(1);
    expect(out).toContain('package.json: scripts.test is "mine", and the engine has "vitest');
    expect(out).toContain('package.json: type is "commonjs", and the engine has "module"');
    expect(existsSync(join(repo, "AGENTS.md"))).toBe(false);
    expect(command("add", "engine", "--adopt").code).toBe(0);
    expect(readJson(repo, "package.json")).toMatchObject({ name: "mine", type: "module", scripts: { own: "x" } });
  });

  it("a package.json that is no JSON is a refusal with no stack", () => {
    write(repo, mine(["package.json"]));
    const { code, out } = command("add", "engine");
    expect([code, out]).toEqual([1, expect.stringMatching(/^package\.json is not valid JSON: /)]);
  });

  it("does not write through a link", () => {
    const outside = newFolder();
    write(outside, mine(["AGENTS.md"]));
    symlinkSync(join(outside, "AGENTS.md"), join(repo, "AGENTS.md"));
    expect(command("add", "engine", "--adopt").out).toContain("AGENTS.md: it is a folder or a link");
    expect(read(outside, "AGENTS.md")).toBe(MINE);
  });

  it("the command that goes on names the target, but for the current folder", () => {
    write(repo, mine(["AGENTS.md"]));
    const at = (cwd, ...more) =>
      spawnSync(process.execPath, [join(lib, "bin/agentic-lib.js"), "add", "engine", ...more], {
        cwd,
        encoding: "utf8",
      });
    expect(at(repo).stderr).toMatch(/ add engine --adopt\n$/);
    expect(at(newFolder(), "--target", repo).stderr).toMatch(new RegExp(` add engine --adopt --target ${repo}\\n$`));
  });

  it("runs a second time, and takes another mission, with no --adopt", () => {
    for (const name of [MISSION, MISSION, OTHER]) expect(command("init", "--mission", name).code).toBe(0);
    expect(read(repo, "INTENT.md")).toBe(mission(OTHER));
  });

  it.each([[["init", "--purge"]], [["reset"]]])("%j stops for each file that it would reset or delete", (args) => {
    const paths = [...laid, "agentic-lib.toml", "INTENT.md", ...SKELETON, "tests/unit/fizzbuzz.test.js"];
    write(repo, { ...mine([...paths, "src/own.js"]), "package.json": { name: "mine" } });
    const before = tree(repo);
    for (const more of [[], ["--dry-run"]]) {
      const { code, lines } = command(...args, ...more);
      expect(code).toBe(1);
      expect(
        lines
          .slice(1, -1)
          .map((line) => line.trim())
          .sort(),
      ).toEqual([...paths, "package.json"].sort());
      expect(lines.at(-1)).toMatch(/ init --purge --adopt --target \S+$/);
    }
    expect(command(...args, "--adopt", "--dry-run").code).toBe(0);
    expect(tree(repo)).toEqual(before);
    expect(command(...args, "--adopt").code).toBe(0);
    expect(existsSync(join(repo, "tests/unit/fizzbuzz.test.js"))).toBe(false);
    expect(read(repo, "src/own.js")).toBe(MINE);
    expect(command(...args).code).toBe(0);
  });
});

describe("the engine in a repository with a pin", () => {
  beforeEach(() => expect(command("init").code).toBe(0));

  it.each([[["init", "--mission", MISSION]], [["add", "engine", "--mission", MISSION]]])(
    "%j names the person's files of the part and INTENT.md in one answer",
    (args) => {
      write(repo, mine(["INTENT.md", "AGENTS.md"]));
      const before = tree(repo);
      const { code, out } = command(...args);
      expect(code).toBe(1);
      for (const path of ["INTENT.md", "AGENTS.md"]) expect(out).toContain(`\n  ${path}\n`);
      expect(out).toMatch(new RegExp(`add engine --mission ${MISSION} --adopt --target ${repo}\\n$`));
      expect(tree(repo)).toEqual(before);
      expect(command(...args, "--adopt").code).toBe(0);
      expect(read(repo, "INTENT.md")).toBe(mission(MISSION));
      expect(command("check").code).toBe(0);
    },
  );

  it("replaces an INTENT.md that the pin shows as laid, and stops when the person changed it since", () => {
    expect(command("add", "engine").code).toBe(0);
    for (const name of [MISSION, OTHER]) {
      expect(command("init", "--mission", name).code).toBe(0);
      expect(read(repo, "INTENT.md")).toBe(mission(name));
      expect(command("check").code).toBe(0);
    }
    write(repo, mine(["INTENT.md"]));
    expect(command("add", "engine", "--mission", MISSION).out).toContain("\n  INTENT.md\n");
    expect(command("update").out).toContain(" 0 writes");
    expect(command("remove", "engine").code).toBe(0);
    expect(read(repo, "INTENT.md")).toBe(MINE);
  });

  it("resets a repository that has nothing of the person, and stops for package.json when it has", () => {
    expect(command("reset").code).toBe(0);
    expect(command("check").code).toBe(0);
    const doc = readJson(repo, "package.json");
    write(repo, { "package.json": { ...doc, name: "mine" } });
    expectResetStop("package.json");
  });

  function expectResetStop(path) {
    const before = tree(repo);
    const { code, out } = command("reset");
    expect([code, out]).toEqual([1, expect.stringContaining(`\n  ${path}\n`)]);
    expect(tree(repo)).toEqual(before);
  }
});

describe("a name of a mission that does not exist", () => {
  const typo = ["--mission", "typo"];

  it.each([[["init", ...typo]], [["init", "--purge", ...typo]], [["reset", ...typo]], [["add", "engine", ...typo]]])(
    "stops %j before the first write, with and without a pin",
    (args) => {
      for (const prepare of [() => {}, () => command("init")]) {
        prepare();
        const before = tree(repo);
        const { code, out } = command(...args);
        expect([code, out]).toEqual([1, expect.stringMatching(/^There is no mission "typo"\. The missions are: /)]);
        expect(tree(repo)).toEqual(before);
      }
    },
  );
});

describe("the other commands keep what the person wrote", () => {
  beforeEach(() => expect(command("init").code).toBe(0));

  it("init and add name the one command that goes on", () => {
    write(repo, mine(["smoke/run.js"]));
    expectStop(["add", "smoke"], ["smoke/run.js"]);
    rmSync(join(repo, PIN));
    write(repo, mine(["lib/a.mjs"]));
    expectStop(["init"], ["lib/a.mjs"]);
  });

  it("init and add say which file was here first, and update does not say it again", () => {
    repo = newRepository();
    write(repo, mine(["NEXT.md", "smoke/example.js"]));
    expect(command("init").out).toContain("keep NEXT.md: it was here first");
    expect(command("init", "--dry-run").code).toBe(1);
    const added = command("add", "smoke").out;
    expect(added).toContain("keep smoke/example.js: it was here first");
    expect(added).not.toContain("keep NEXT.md");
    expect(command("update").out).not.toContain("keep ");
    expect([read(repo, "NEXT.md"), read(repo, "smoke/example.js")]).toEqual([MINE, MINE]);
  });

  it.each([[["update"]], [["update", "--here"]], [["update", "--here", "--folder"]]])(
    "%j stops at a file of the person where a new version has one",
    (args) => {
      spawnSync("git", ["-C", repo, "remote", "add", "origin", "https://github.com/some/other.git"]);
      const next = newPackage({ version: "9.1.0", kit: { "lib/new.mjs": "export {};\n" } });
      write(repo, { ...mine(["lib/new.mjs"]) });
      const before = tree(repo);
      const { code, out } = run(next, ...args, "--target", repo);
      expect(code).toBe(1);
      expect(out).toContain("\n  lib/new.mjs\n");
      expect(out).toMatch(new RegExp(`@9\\.1\\.0 ${args.join(" ")} --adopt --target ${repo}\\n$`));
      expect(tree(repo)).toEqual(before);
    },
  );

  it("remove keeps a once file that changed, and stops at a laid file that changed", () => {
    command("add", "smoke");
    write(repo, mine(["smoke/example.js"]));
    expect(command("remove", "smoke").code).toBe(0);
    expect(read(repo, "smoke/example.js")).toBe(MINE);
    command("add", "smoke");
    write(repo, mine(["smoke/run.js"]));
    const before = tree(repo);
    expect(command("remove", "smoke").code).toBe(1);
    expect(tree(repo)).toEqual(before);
  });

  it("remove-examples keeps an example that changed, and one that the person had before the part", () => {
    command("add", "smoke");
    write(repo, mine(["smoke/example.js"]));
    expect(command("remove-examples").out).toContain("smoke/example.js: you changed it, so it stays");
    command("remove", "smoke");
    command("add", "smoke");
    expect(command("remove-examples").out).toContain("0 removed");
    expect(read(repo, "smoke/example.js")).toBe(MINE);
  });
});

describe("what the machine or the folder lacks", () => {
  const LAYS = [["init"], ["init", "--mission", MISSION], ["reset"], ["add", "engine"], ["update"]];

  it.each(LAYS.map((args) => [args]))("%j stops in a folder that is no git repository", (args) => {
    const folder = newFolder();
    const { code, out } = run(lib, ...args, "--target", folder);
    expect([code, out]).toEqual([
      1,
      expect.stringMatching(/is not the root of a git repository\. Run git init there.*\n$/),
    ]);
    expect(tree(folder)).toEqual({});
  });

  it.each(LAYS.map((args) => [args]))("%j stops where there is no git", (args) => {
    const env = { ...process.env, PATH: newFolder() };
    const all = [join(lib, "bin/agentic-lib.js"), ...args, "--target", repo];
    const { status, stderr } = spawnSync(process.execPath, all, { encoding: "utf8", env });
    expect([status, stderr]).toEqual([1, expect.stringMatching(/^git is not installed.*\n$/)]);
    expect(tree(repo)).toEqual({});
  });

  it("an older Node.js gets one line with the version of package.json, and nothing is laid", () => {
    const old = `Object.defineProperty(process, "versions", { value: { ...process.versions, node: "22.24.0" } });`;
    const all = [
      "--import",
      `data:text/javascript,${encodeURIComponent(old)}`,
      join(lib, "bin/agentic-lib.js"),
      "init",
    ];
    const { status, stdout, stderr } = spawnSync(process.execPath, [...all, "--target", repo], { encoding: "utf8" });
    expect([status, stdout]).toEqual([1, ""]);
    const version = readJson(ROOT, "package.json").engines.node.replace(">=", "");
    expect(stderr).toBe(
      `agentic-lib needs Node.js ${version} or later, and this is 22.24.0. Install it, then run the command again.\n`,
    );
    expect(tree(repo)).toEqual({});
  });

  it("update --here with no origin says how to add one", () => {
    command("init");
    expect(command("update", "--here").out).toContain("git remote add origin <address>");
  });
});

// The command as somebody with no right to everything: root passes each right, so a run of root gives it to another account.
describe("a file or a folder that the person may not change", () => {
  const isRoot = process.getuid?.() === 0;
  const asSomebody = (...args) => {
    const who = isRoot ? { uid: 65534, gid: 65534 } : {};
    if (isRoot) {
      spawnSync("chown", ["-R", "65534:65534", repo]);
      spawnSync("chmod", ["-R", "a+rX", lib]);
    }
    const words = [join(lib, "bin/agentic-lib.js"), ...args, "--target", repo];
    const env = { ...process.env, HOME: repo, GIT_CONFIG_NOSYSTEM: "1" };
    const { status, stdout, stderr } = spawnSync(process.execPath, words, { encoding: "utf8", env, ...who });
    return { code: status, out: stdout + stderr };
  };
  const mode = (path, bits) => chmodSync(join(repo, path), bits);

  it.each([
    ["a folder", "bin", 0o555, "its folder is read-only for you"],
    ["a file", "package.json", 0o444, "it is read-only for you"],
    ["a file with no right to read", "package.json", 0o000, "it cannot be read (EACCES)"],
  ])("stops init before its first write: %s", (_what, path, bits, why) => {
    write(repo, { "bin/mine": MINE, "package.json": { name: "mine" } });
    mode(path, bits);
    const { code, out } = asSomebody("init");
    expect(code, out).toBe(1);
    expect(out).toContain(why);
    mode(path, 0o755);
    expect(Object.keys(tree(repo))).toEqual(["bin/mine", "package.json"]);
    expect(readJson(repo, "package.json")).toEqual({ name: "mine" });
  });

  it("stops add engine before its first write", () => {
    write(repo, { ".github/mine": MINE });
    mode(".github", 0o555);
    const { code, out } = asSomebody("add", "engine");
    expect(code, out).toBe(1);
    mode(".github", 0o755);
    expect(tree(repo)).toMatchObject({ ".github/mine": { text: MINE } });
    expect(Object.keys(tree(repo))).toHaveLength(1);
  });
});

describe("applyWrites", () => {
  const all = (...writes) => applyWrites(repo, writes);
  const add = (path, text) => ({ path, action: "add", bytes: Buffer.from(text) });

  it("takes each write back when a later one fails", () => {
    write(repo, { "a.txt": "old\n", "gone/b.txt": "b\n", "folder/c": MINE });
    chmodSync(join(repo, "a.txt"), 0o755);
    const before = tree(repo);
    // A file cannot take the place of a folder.
    const writes = [add("a.txt", "new\n"), { path: "gone/b.txt", action: "delete" }, add("new/d.txt", "d\n")];
    expect(() => all(...writes, add("folder", "x\n"))).toThrow(/Nothing is written/);
    expect(tree(repo)).toEqual(before);
    expect(existsSync(join(repo, "new"))).toBe(false);
  });

  it("leaves a link to a folder when the folder is empty after a deletion", () => {
    write(repo, { "real/one.txt": "1\n" });
    symlinkSync("real", join(repo, "link"));
    all({ path: "link/one.txt", action: "delete" });
    expect(lstatSync(join(repo, "link")).isSymbolicLink()).toBe(true);
  });
});

describe("a package.json of the person", () => {
  const own = '{\r\n\t"name": "mine",\r\n\t"version": "1.0.0"\r\n}';
  it.each([["init"], ["add engine"]])("keeps its indent, its line ends and its last line with %s", (words) => {
    write(repo, { "package.json": own });
    expect(command(...words.split(" ")).code).toBe(0);
    const text = read(repo, "package.json");
    expect(JSON.parse(text)).toMatchObject({ name: "mine", version: "1.0.0", engines: { node: ">=24.0.0" } });
    expect(text.startsWith('{\r\n\t"name": "mine",\r\n')).toBe(true);
    expect(text.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
    expect(text.endsWith("}")).toBe(true);
  });

  it.each(["null", "[1]", '"x"', '{"scripts":"x"}', '{"engines":["a"]}', ""])("that is %j stops add engine", (text) => {
    write(repo, { "package.json": text });
    const before = tree(repo);
    const { code, out } = command("add", "engine");
    expect(code, out).toBe(1);
    expect(out).toMatch(/^package\.json/);
    expect(tree(repo)).toEqual(before);
  });
});

describe("a file of the person that has the text of the part", () => {
  const mineToo = { "smoke/run.js": "2;\n" };
  it("stays when the part goes, also after an update", () => {
    write(repo, mineToo);
    for (const words of [["init"], ["add", "smoke"], ["update"], ["remove", "smoke"]])
      expect(command(...words).code, words.join(" ")).toBe(0);
    expect(tree(repo)["smoke/run.js"]?.text).toBe("2;\n");
    expect(existsSync(join(repo, "smoke/example.js"))).toBe(false);
    expect(command("check").code).toBe(0);
  });
});

describe("--adopt", () => {
  const git = (...args) =>
    spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args]);
  const yours = (out) => out.split("\n").filter((line) => line.startsWith("yours: "));
  // The repository has a space and a quote in its path, and each printed path must work as a word of a shell.
  const sh = (line) => spawnSync("sh", ["-c", line], { encoding: "utf8" }).stdout;
  beforeEach(() => {
    const place = join(repo, "the person's place");
    spawnSync("git", ["init", "-q", "-b", "main", place]);
    repo = place;
  });
  const COMMANDS = [
    ["init", "bin/tool"],
    ["add engine", "AGENTS.md"],
    ["reset", "src/lib/main.js"],
    ["reset", "tests/unit/fizzbuzz.test.js"],
    [`init --mission ${MISSION}`, "INTENT.md"],
  ];

  it.each(COMMANDS)("%s keeps a copy of %s when git does not have its text", (words, path) => {
    write(repo, { ".gitignore": `${path}\n`, [path]: "first\n" });
    git("add", "-A");
    git("commit", "-q", "-m", "mine");
    write(repo, { [path]: MINE });
    const { code, out } = command(...words.split(" "), "--adopt");
    expect(code, out).toBe(0);
    const line = yours(out).find((one) => one.startsWith(`yours: ${path} is in `));
    expect(sh(`cat ${line.replace(/^.* is in /, "")}`)).toBe(MINE);
    expect(git("status", "--porcelain", "--ignored").stdout.toString()).not.toContain("replaced");
  });

  it.each(COMMANDS)("%s says how git gives %s back", (words, path) => {
    write(repo, { [path]: MINE });
    git("add", "-A");
    git("commit", "-q", "-m", "mine");
    const { code, out } = command(...words.split(" "), "--adopt");
    expect(code, out).toBe(0);
    expect(tree(repo)[path]?.text).not.toBe(MINE);
    sh(
      yours(out)
        .find((one) => one.startsWith(`yours: to get ${path} back: `))
        .replace(/^.* back: /, ""),
    );
    expect(read(repo, path)).toBe(MINE);
  });

  it("names each value of a merged file that it replaces, and keeps the file", () => {
    const own = '{ "scripts": { "kit": "mine" } }\n';
    write(repo, { "package.json": own });
    const { out } = command("init", "--adopt");
    expect(yours(out)).toEqual([
      'yours: package.json: scripts.kit is "mine", and the kit has "bin/tool"',
      expect.stringMatching(/^yours: package\.json is in /),
    ]);
    expect(sh(`cat ${yours(out)[1].replace(/^.* is in /, "")}`)).toBe(own);
  });

  it("does not replace an earlier copy, and a dry run makes none", () => {
    const copies = () => Object.values(tree(join(repo, ".git/agentic-lib"))).map(({ text }) => text);
    write(repo, { "AGENTS.md": "one\n" });
    expect(yours(command("add", "engine", "--adopt", "--dry-run").out)[0]).toContain("AGENTS.md would go in ");
    expect(existsSync(join(repo, ".git/agentic-lib"))).toBe(false);
    command("add", "engine", "--adopt");
    write(repo, { "AGENTS.md": "two\n" });
    command("add", "engine", "--adopt");
    expect(copies()).toEqual(["one\n", "two\n"]);
  });

  it("keeps the copies when the worktree goes", () => {
    git("commit", "-q", "--allow-empty", "-m", "first");
    const main = repo;
    git("worktree", "add", "-q", join(main, "../tree"));
    repo = join(main, "../tree");
    write(repo, { "AGENTS.md": MINE });
    const { out } = command("add", "engine", "--adopt");
    repo = main;
    expect(git("worktree", "remove", "--force", join(main, "../tree")).status).toBe(0);
    expect(sh(`cat ${yours(out)[0].replace(/^.* is in /, "")}`)).toBe(MINE);
  });

  it("names nothing when nothing is of the person", () => {
    expect(yours(command("init", "--adopt").out)).toEqual([]);
  });
});

// A purge deletes branches and runs, and closes issues. So it must be sure of the repository.
describe("init --purge on GitHub", () => {
  const purge = (origin, branches = []) => {
    spawnSync("git", ["-C", repo, "remote", "add", "origin", origin]);
    const { PATH, calls } = fakeGh(branches);
    const args = [join(lib, "bin/agentic-lib.js"), "init", "--purge", "--target", repo];
    const { status, stdout, stderr } = spawnSync(process.execPath, args, {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, PATH },
    });
    return { code: status, out: stdout + stderr, calls };
  };

  it.each([
    "https://github.com/owner/site.example.git",
    "https://github.com/owner/site.example",
    "https://user:word@github.com/owner/site.example.git",
    "git@github.com:owner/site.example.git",
    "ssh://git@github.com:22/owner/site.example.git/",
  ])("changes the repository of origin, and none whose name is a part of it: %s", (origin) => {
    const { code, out, calls } = purge(origin);
    expect(code, out).toBe(0);
    const words = calls().flat();
    expect(words).toContain("repos/owner/site.example/issues?state=open&per_page=100");
    expect(words.filter((word) => /owner\/site/.test(word) && !/owner\/site\.example(?:\/|$)/.test(word))).toEqual([]);
  });

  it.each(["https://gitlab.com/owner/app.git", "https://example.com/github.com/owner/app"])(
    "changes nothing when origin is another host: %s",
    (origin) => {
      const { out } = purge(origin);
      expect(out).toContain("SKIP: no GitHub origin remote detected");
    },
  );

  it("takes the name of a branch as a name, and never as a line of a shell", () => {
    const { calls } = purge("https://github.com/owner/app", [
      { name: "x;touch${IFS}PWNED" },
      { name: "feature/one" },
      { name: "main" },
    ]);
    expect(existsSync(join(repo, "PWNED"))).toBe(false);
    const deleted = calls().filter((words) => words.includes("DELETE"));
    expect(deleted.map((words) => words[1])).toEqual([
      "repos/owner/app/git/refs/heads/x%3Btouch%24%7BIFS%7DPWNED",
      "repos/owner/app/git/refs/heads/feature/one",
    ]);
  });
});

describe("the npm packages of a part", () => {
  const real = (...args) => run(ROOT, ...args, "--target", repo).out;

  it("are in the answer of add as one npm install, also for a part that came with another", () => {
    real("init");
    const line = (text) => text.split("\n").filter((one) => one.startsWith("Before the first push, run: "));
    expect(line(real("add", "secrets"))).toEqual([]);
    for (const part of ["behaviour", "relay"])
      expect(line(real("add", part)), part).toEqual(["Before the first push, run: npm install"]);
  });

  // tests/part-packages.test.js holds that the package.json of a part has each package that its files import.
  it.each(partNames())("%s says npm install in its tools when its package.json brings one", (name) => {
    const { needs, files } = readPart(name);
    const own = files.get("package.json");
    const { dependencies, devDependencies } = own ? readJson(dirname(own.source), "package.json") : {};
    const brings = Object.keys({ ...dependencies, ...devDependencies }).length > 0;
    expect((needs.tools ?? []).some((tool) => tool.includes("npm install"))).toBe(brings);
  });
});

describe("isOlder", () => {
  it.each([
    ["9.0.0", "9.1.0", true],
    ["9.9.0", "9.10.0", true],
    ["9.1.0-rc.1", "9.1.0", true],
    ["9.1.0", "9.1.0", false],
    ["10.0.0", "9.9.9", false],
    ["9.1.0", "9.1.0-rc.1", false],
  ])("%s before %s is %s", (a, b, expected) => expect(isOlder(a, b)).toBe(expected));
});
