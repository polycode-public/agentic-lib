// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// No command replaces or deletes a file that a person wrote, unless the person gives --adopt. Each command that writes runs
// here on a repository that has files of its own. Then the answers to a machine that lacks something.

import "../kit/test/kit/own-env.mjs";
import { spawnSync } from "child_process";
import { chmodSync, existsSync, lstatSync, readdirSync, rmSync, symlinkSync } from "fs";
import { dirname, join } from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { applyWrites } from "../src/disk.mjs";
import { isHere } from "../src/package.mjs";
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

// A `gh` that writes each call in a file, and answers the reads of a repository from `hub`: issues, pulls, branches, runs, and
// `ahead`, which has the commits that one branch has more than another, as "<sha>...<sha>": <number>.
function fakeGh(hub) {
  const folder = newFolder("gh-");
  const answers = {
    repository: { default_branch: "main" },
    issues: [],
    pulls: [],
    branches: [],
    runs: [],
    ahead: {},
    ...hub,
  };
  write(folder, { hub: answers });
  write(folder, {
    gh: `#!${process.execPath}
const fs = require("fs");
const hub = JSON.parse(fs.readFileSync(${JSON.stringify(join(folder, "hub"))}, "utf8"));
const words = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(join(folder, "calls"))}, JSON.stringify(words) + "\\n");
const path = (words[1] ?? "").split("?")[0].split("/").slice(3);
if (path.length === 0) path.push("repository");
const say = (value) => console.log(JSON.stringify(value));
if (words.includes("-X") || words[0] !== "api") process.exit(0);
if (hub.empty === path[0]) process.exit(0);
if (hub.down === path[0]) { console.error("HTTP 502"); process.exit(1); }
if (path[0] === "compare") say({ ahead_by: hub.ahead[path[1]] ?? 0 });
else if (path[0] === "actions") say({ workflow_runs: hub.runs });
else if (path[0] === "git") {
  const name = decodeURIComponent(path.slice(3).join("/"));
  say({ object: { sha: hub.moved?.[name] ?? hub.branches.find((one) => one.name === name).commit.sha } });
} else say(hub[path[0]]);
`,
  });
  chmodSync(join(folder, "gh"), 0o755);
  const calls = () =>
    read(folder, "calls")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  return { PATH: `${folder}:${process.env.PATH}`, calls };
}

// A path as a shell takes it, in a pattern. The temporary folder of a machine can have a space.
const asWord = (path) => RegExp.escape(/^[\w./-]+$/.test(path) ? path : `'${path}'`);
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
  expect(lines.at(-1)).toMatch(new RegExp(`run: npx .*@9\\.0\\.0 ${args.join(" ")} --adopt --target ${asWord(repo)}$`));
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
      expect(out).toMatch(new RegExp(`init --mission ${MISSION} --adopt --target ${asWord(repo)}\\n$`));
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
    expect(at(newFolder(), "--target", repo).stderr).toMatch(
      new RegExp(` add engine --adopt --target ${asWord(repo)}\\n$`),
    );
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
      expect(lines.at(-1)).toMatch(/ init --purge --adopt --target (\S+|'[^']+')$/);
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
      expect(out).toMatch(new RegExp(`add engine --mission ${MISSION} --adopt --target ${asWord(repo)}\\n$`));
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
      expect(out).toMatch(new RegExp(`@9\\.1\\.0 ${args.join(" ")} --adopt --target ${asWord(repo)}\\n$`));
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
    const version = readJson(ROOT, "package.json").engines.node.replace(">=", "");
    // A machine of claude.ai has the later one beside it. This is the command that the later one got already.
    const env = { ...process.env, AGENTIC_LIB_NODE: `/opt/node${Number.parseInt(version, 10)}/bin` };
    const { status, stdout, stderr } = spawnSync(process.execPath, [...all, "--target", repo], {
      encoding: "utf8",
      env,
    });
    expect([status, stdout]).toEqual([1, ""]);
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

describe("index", () => {
  const INDEX = ".agentic-lib/INDEX.md";
  it("writes over its own file, and not over one of the person", () => {
    command("init");
    for (let count = 1; count <= 2; count++) expect(command("index").code).toBe(0);
    write(repo, { [INDEX]: read(repo, INDEX).replaceAll("\n", "\r\n") });
    expect(command("index").code).toBe(0);
    for (const text of [MINE, "", "# What this repository has\n\nMy own list.\n"]) {
      write(repo, { [INDEX]: text });
      for (const words of [["index"], ["index", "--check"]]) {
        const { code, out } = command(...words);
        expect(code, out).toBe(1);
        expect(out).toContain(`${INDEX} is yours`);
      }
      expect(read(repo, INDEX)).toBe(text);
    }
  });
});

describe("a file of the person that is no module", () => {
  const SAYS = /package\.json has no type, .* they use require\(\) or module\.exports: /;
  const COMMANDS = [
    ["the kit and then the part", [["init"], ["add", "engine"]]],
    ["the engine alone", [["add", "engine"]]],
  ];
  const last = (commands, ...more) => {
    for (const words of commands.slice(0, -1)) expect(command(...words).code).toBe(0);
    return command(...commands.at(-1), ...more);
  };

  it.each(COMMANDS)("stops %s, which would make each .js file a module, and --adopt goes on", (_name, commands) => {
    write(repo, {
      "package.json": { name: "mine" },
      "old/a.js": 'const fs = require("fs");\n',
      "b.js": "module.exports = 1;\n",
    });
    const { code, out } = last(commands);
    expect(code, out).toBe(1);
    expect(out).toMatch(SAYS);
    expect(out).toContain(": b.js, old/a.js. Give them");
    expect(readJson(repo, "package.json").type).toBeUndefined();
    const adopted = command("add", "engine", "--adopt");
    expect(adopted.code, adopted.out).toBe(0);
    expect(adopted.out).toMatch(new RegExp(`^yours: ${SAYS.source}`, "m"));
    expect(readJson(repo, "package.json").type).toBe("module");
    expect(command("add", "engine").code).toBe(0);
  });

  it("stops also where there is no package.json", () => {
    write(repo, { "a.js": 'require("fs");\n' });
    for (const words of [
      ["add", "engine"],
      ["init", "--purge"],
    ])
      expect(command(...words).out).toMatch(SAYS);
    expect(Object.keys(tree(repo))).toEqual(["a.js"]);
    expect(command("add", "engine", "--adopt").code).toBe(0);
  });

  it.each([
    ["has a type", { "package.json": { type: "commonjs" }, "a.js": 'require("fs");\n' }, /type is "commonjs"/],
    ["is a .cjs file", { "a.cjs": 'require("fs");\n' }],
    [
      "makes a require of its own in a module",
      {
        "a.js":
          'import { createRequire } from "module";\nconst require = createRequire(import.meta.url);\nrequire("fs");\n',
      },
    ],
    ["has the word in a comment or a text", { "a.js": '// require("x")\nconsole.log("require(\'x\')");\n' }],
    ["has a package.json nearer", { "lib/package.json": {}, "lib/a.js": 'require("fs");\n' }],
    ["is in a folder that git ignores", { ".gitignore": "out/\n", "out/a.js": 'require("fs");\n' }],
  ])("has no such line when it %s", (_name, files, says) => {
    write(repo, files);
    const { code, out } = command("add", "engine");
    expect(out).not.toMatch(SAYS);
    expect(code, out).toBe(says ? 1 : 0);
    if (says) expect(out).toMatch(says);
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

// A purge deletes branches and runs, and closes issues. So it must be sure of the repository, and the person must know before.
describe("init --purge on GitHub", () => {
  const HUB = {
    issues: [{ number: 1 }, { number: 2 }, { number: 3, pull_request: {} }],
    pulls: [{ number: 3, head: { ref: "feature/one" } }],
    runs: [
      { id: 7, status: "completed" },
      ...["in_progress", "queued", "waiting", "pending", "requested"].map((status, index) => ({
        id: 8 + index,
        status,
      })),
    ],
    branches: ["main", "feature/one", "merged", "safe"].map((name) => ({
      name,
      protected: name === "safe",
      commit: { sha: `sha-${name.replace("/", "-")}` },
    })),
    ahead: { "sha-main...sha-feature-one": 2, "sha-safe...sha-feature-one": 2, "sha-main...sha-merged": 0 },
  };
  const purge = (origin, hub, ...more) => {
    spawnSync("git", ["-C", repo, "remote", "add", "origin", origin]);
    const { PATH, calls } = fakeGh(hub);
    const args = [join(lib, "bin/agentic-lib.js"), "init", "--purge", "--target", repo, ...more];
    const env = { ...process.env, PATH };
    const { status, stdout, stderr } = spawnSync(process.execPath, args, { cwd: repo, encoding: "utf8", env });
    const changes = () => calls().filter((words) => words.some((word) => ["DELETE", "PATCH", "close"].includes(word)));
    return { code: status, out: stdout + stderr, calls, changes };
  };
  const GITHUB = "https://github.com/owner/app";
  const SAYS = [
    "  close 2 issues",
    "  close 1 pull request",
    "  delete 1 workflow run",
    "  delete 2 branches:",
    "    feature/one at sha-feature-one, with commits that no branch that stays has",
    "    merged at sha-merged",
  ];

  it.each([[[]], [["--dry-run"]]])(
    "changes nothing here and there with no --adopt, and says all of it (%j)",
    (more) => {
      write(repo, { "AGENTS.md": MINE });
      const { code, out, changes } = purge(GITHUB, HUB, ...more);
      expect(code, out).toBe(1);
      expect(changes()).toEqual([]);
      expect(tree(repo)).toEqual({ "AGENTS.md": { text: MINE, executable: false } });
      const lines = out.trim().split("\n");
      expect(lines[0]).toBe("Nothing is changed, here and on GitHub: the command would change owner/app on GitHub.");
      expect(lines.slice(1, 7)).toEqual(SAYS);
      expect(lines[7]).toBe("  yours, here: AGENTS.md");
      expect(lines[8]).toMatch(/^ {2}To do all of it, run: .* init --purge --adopt$/);
    },
  );

  it("says the same with --adopt before its first change, and then does that and nothing more", () => {
    const { code, out, calls, changes } = purge(GITHUB, HUB, "--adopt");
    expect(code, out).toBe(0);
    expect(out).toContain(`On GitHub, in owner/app:\n${SAYS.join("\n")}\n`);
    expect(out.indexOf("delete 2 branches")).toBeLessThan(out.indexOf("COPY:"));
    expect(changes().map((words) => words[1].split("/").slice(3).join("/"))).toEqual([
      "issues/1",
      "issues/2",
      "pulls/3",
      "actions/runs/7",
      "git/refs/heads/feature/one",
      "git/refs/heads/merged",
    ]);
    // After its first change it asks for the commit of each branch that goes, and for nothing else.
    const firstChange = calls().findIndex((words) => words.includes("-X"));
    const reads = calls()
      .slice(firstChange)
      .filter((words) => !words.includes("-X"));
    expect(reads.map((words) => words[1])).toEqual(
      ["feature/one", "merged"].map((name) => `repos/owner/app/git/ref/heads/${name}`),
    );
  });

  // init.yml runs on the branch that it starts from, and its draft pull request goes to that one.
  it("keeps the branch that is checked out, also when a pull request comes from it", () => {
    spawnSync("git", ["-C", repo, "symbolic-ref", "HEAD", "refs/heads/feature/one"]);
    const { code, out, calls, changes } = purge(GITHUB, HUB, "--adopt");
    expect(code, out).toBe(0);
    expect(calls().flat()).not.toContain("--delete-branch");
    expect(changes().filter((words) => words[1].includes("feature"))).toEqual([]);
    expect(changes().some((words) => words[1].endsWith("pulls/3"))).toBe(true);
  });

  it("needs no --adopt where there is nothing on GitHub", () => {
    const { code, out } = purge(GITHUB, {});
    expect(code, out).toBe(0);
    expect(out).toContain("Nothing to close or to delete");
  });

  it("leaves what GitHub does not give, and says so", () => {
    const { out, changes } = purge(GITHUB, { ...HUB, down: "branches" }, "--adopt");
    expect(out).toContain("The branches were not read, so they stay: HTTP 502");
    expect(changes().filter((words) => words[1].includes("/git/refs"))).toEqual([]);
    const compared = purge(GITHUB, { ...HUB, down: "compare" });
    expect(compared.out).toContain("    merged at sha-merged. Its commits were not compared: HTTP 502");
  });

  it.each([
    "https://github.com/owner/site.example.git",
    "https://github.com/owner/site.example",
    "https://user:word@github.com/owner/site.example.git",
    "git@github.com:owner/site.example.git",
    "ssh://git@github.com:22/owner/site.example.git/",
    "ssh://git@ssh.github.com:443/owner/site.example.git",
    "github.com:owner/site.example",
  ])("changes the repository of origin, and none whose name is a part of it: %s", (origin) => {
    const { code, out, calls } = purge(origin, HUB, "--adopt");
    expect(code, out).toBe(0);
    const words = calls().flat();
    expect(words).toContain("repos/owner/site.example/issues?state=open&per_page=100");
    // With GH_HOST, or a sign-in at another host alone, gh asks the repository of the same name there.
    for (const call of calls().filter(([first]) => first === "api"))
      expect(call.slice(-2)).toEqual(["--hostname", "github.com"]);
    expect(words.filter((word) => /owner\/site/.test(word) && !/owner\/site\.example(?:\/|$)/.test(word))).toEqual([]);
  });

  it.each([
    "https://gitlab.com/owner/app.git",
    "https://example.com/github.com/owner/app",
    "https://github.com@example.com/owner/app",
    "https://github.com.example.com/owner/app",
    "git@example.com:github.com/owner/app.git",
    "file://github.com/owner/app",
    "github.com/owner/app",
  ])("changes nothing when origin is another host, or a folder: %s", (origin) => {
    const { out } = purge(origin, HUB);
    expect(out).toContain("SKIP: no GitHub origin remote detected");
  });

  it("keeps the default branch of any name, and each branch when GitHub does not name the default one", () => {
    const hub = { ...HUB, repository: { default_branch: "merged" } };
    const { out, changes } = purge(GITHUB, hub, "--adopt");
    expect(out).toContain("\n  delete 1 branch:\n    feature/one at");
    expect(changes().filter((words) => words[1].includes("/git/refs/heads/merged"))).toEqual([]);
    for (const wrong of [{ down: "repository" }, { repository: {} }]) {
      const unread = purge(GITHUB, { ...HUB, ...wrong }, "--adopt");
      expect(unread.out).toMatch(/WARN: The default branch was not read, so the branches stay: \S/);
      expect(unread.changes().filter((words) => words[1].includes("/git/refs"))).toEqual([]);
    }
  });

  // GitHub closes the pull request of a branch that is deleted. So a purge that does not know each one deletes no branch.
  it("keeps the branches when it does not know each open pull request", () => {
    const page = Array.from({ length: 100 }, (_, index) => ({ number: 200 + index, head: { ref: "else" } }));
    for (const [more, cause] of [
      [{ down: "pulls" }, "The pull requests were not read, so they stay: HTTP 502"],
      [{ pulls: page }, "The branches stay, because there can be more than 100 open pull requests"],
    ]) {
      const { out, changes } = purge(GITHUB, { ...HUB, ...more }, "--adopt");
      expect(out).toContain(`WARN: ${cause}`);
      expect(out).toContain("The branches stay, because ");
      expect(out).not.toContain("delete 2 branches");
      expect(changes().filter((words) => words[1].includes("/git/refs"))).toEqual([]);
    }
  });

  it("keeps a branch that got a commit after the list, and one whose commit is not read", () => {
    const moved = purge(GITHUB, { ...HUB, moved: { merged: "sha-new" } }, "--adopt");
    expect(moved.out).toContain("WARN: branch merged stays: it was at sha-merged, and it is at sha-new now");
    const refs = ({ changes }) => changes().flatMap(([, path]) => (path.includes("/git/refs") ? [path] : []));
    expect(refs(moved)).toEqual(["repos/owner/app/git/refs/heads/feature/one"]);
    const unread = purge(GITHUB, { ...HUB, down: "git" }, "--adopt");
    expect(unread.out).toContain("WARN: branch merged stays: HTTP 502");
    expect(refs(unread)).toEqual([]);
  });

  it("takes an answer that is no list as a list that was not read", () => {
    for (const wrong of [
      { empty: "pulls" },
      { pulls: { message: "else" } },
      { branches: null },
      { empty: "actions" },
      { issues: {} },
    ]) {
      const { code, out, changes } = purge(GITHUB, { ...HUB, ...wrong }, "--adopt");
      expect(code, out).toBe(0);
      expect(out).toMatch(/WARN: The .* were not read, so they stay: GitHub gave no list/);
      if (wrong.empty === "pulls" || wrong.pulls)
        expect(changes().filter((words) => words[1].includes("/git/refs"))).toEqual([]);
    }
  });

  it("takes the name of a branch as a name, and never as a line of a shell", () => {
    const branches = ["x;touch${IFS}PWNED", "main"].map((name) => ({ name, commit: { sha: name.slice(0, 1) } }));
    const { changes } = purge(GITHUB, { branches }, "--adopt");
    expect(existsSync(join(repo, "PWNED"))).toBe(false);
    expect(changes().map((words) => words[1])).toEqual(["repos/owner/app/git/refs/heads/x%3Btouch%24%7BIFS%7DPWNED"]);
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

it("the current folder is the same one through a link, and no other folder is", () => {
  const folder = newFolder();
  symlinkSync(process.cwd(), join(folder, "link"));
  const paths = [join(folder, "link"), process.cwd(), folder, join(folder, "none")];
  expect(paths.map((path) => isHere(path))).toEqual([true, true, false, false]);
});
