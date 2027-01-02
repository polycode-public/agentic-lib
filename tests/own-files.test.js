// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// No command replaces or deletes a file that a person wrote, unless the person gives --adopt. Each command that writes runs
// here on a repository that has files of its own. Then the answers to a machine that lacks something.

import { spawnSync } from "child_process";
import { existsSync, readdirSync, rmSync, symlinkSync } from "fs";
import { dirname, join } from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
