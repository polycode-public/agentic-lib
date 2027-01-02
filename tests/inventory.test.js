// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import "../kit/test/kit/own-env.mjs";
import { spawnSync } from "child_process";
import { chmodSync, existsSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { describe as describeFile } from "../src/headers.mjs";
import { newFolder, newPackage, newRepository, read, removeFolders, ROOT, run, tree, write } from "./kit-world.js";

const INDEX = ".agentic-lib/INDEX.md";

afterAll(removeFolders);

describe("what a file says of itself", () => {
  const LICENCE = "SPDX-License-Identifier: MIT";
  it.each([
    [
      "a program",
      "bin/a",
      `#!/usr/bin/env node\n// ${LICENCE}\n// Copyright (C) 2026 X\n\n// Lays the kit in one\n// folder of the disk, and stops there. More.\n`,
    ],
    ["a block comment", "a.js", "/**\n * Lays the kit in one\n * folder of the disk, and stops there.\n */\ncode();\n"],
    ["a one-line block", "a.js", '"use strict";\n/* Lays the kit in one folder of the disk, and stops there. */\n'],
    [
      "a docstring",
      "a.py",
      `#!/usr/bin/env python3\n# ${LICENCE}\n"""Lays the kit in one folder of the disk, and stops there."""\n`,
    ],
    [
      "its own name first",
      "scripts/a.sh",
      "# a.sh — Lays the kit in one folder of the disk, and stops there.\nset -e\n",
    ],
    [
      "its path on a line",
      ".github/workflows/a.yml",
      "# .github/workflows/a.yml\n#\n# Lays the kit in one folder of the disk, and stops there.\nname: a\n",
    ],
    [
      "a comment after the name",
      ".github/workflows/a.yml",
      "name: a\n# Lays the kit in one folder of the disk, and stops there.\non: push\n",
    ],
    [
      "a folded key",
      "SKILL.md",
      "---\nname: a\ndescription: >-\n  Lays the kit in one folder\n  of the disk, and stops there. Invoke it.\n---\n",
    ],
    ["a quoted key", "SKILL.md", '---\ndescription: "Lays the kit in one folder of the disk, and stops there."\n---\n'],
    ["an action", "x/action.yml", "name: a\ndescription: Lays the kit in one folder of the disk, and stops there.\n"],
  ])("is read from %s", (_name, path, text) => {
    expect(describeFile(path, text)).toBe("Lays the kit in one folder of the disk, and stops there.");
  });

  it.each([
    ["code before the comment", "a.mjs", "import x from 'y';\n// Lays the kit.\n"],
    ["a licence alone", "a.mjs", `// ${LICENCE}\n\ncode();\n`],
    ["a skill with no description", "SKILL.md", "---\nname: a\n---\ndescription: no\n"],
    ["a file that is not a program", "a.txt", "// Lays the kit.\n"],
  ])("is nothing with %s", (_name, path, text) => expect(describeFile(path, text)).toBe(""));

  it("has the next sentence when the first is short, and ends at 240 characters", () => {
    expect(describeFile("a.sh", "# Stop hook. It asks for a save. Then more, which is not needed. And more.\n")).toBe(
      "Stop hook. It asks for a save. Then more, which is not needed.",
    );
    expect(describeFile("a.sh", `# ${"long ".repeat(100)}\n`)).toHaveLength(240);
  });
});

describe("index", () => {
  let lib;
  let repo;
  const index = (...args) => run(lib, "index", "--target", repo, ...args);
  beforeAll(() => {
    lib = newPackage();
  });
  beforeEach(() => {
    repo = newRepository();
    spawnSync("git", ["init", "-q", repo]);
    write(repo, {
      ".gitignore": "ignored/\n",
      "ignored/bin.sh": "# Ignored.\n",
      "bin/deploy": "#!/bin/sh\n# Sends the site to its bucket, and prints the address of the page.\n",
      "tools/run.py": "# Measures the size of every page of the site, once a day.\n",
      "scripts/notes.md": "not a program\n",
      "scripts/deploy.test.mjs": "// A test.\n",
      "src/a.js": "// A module, which is not in the index.\n",
      ".claude/skills/test/SKILL.md":
        "---\ndescription: Runs the tests of the site, and says what failed in one line.\n---\n",
      "package.json": { scripts: { build: "make" } },
    });
    chmodSync(join(repo, "tools/run.py"), 0o755);
  });
  const bare = { "scripts/bare.mjs": "code();\n" };

  it("writes what the repository has, and lists what says nothing of itself", () => {
    write(repo, bare);
    const { code, lines } = index();
    expect(code).toBe(0);
    expect(lines[0]).toContain("scripts/bare.mjs: it does not say what it does");
    expect(lines.at(-1)).toBe(`${INDEX}: 5 things, 1 with no description.`);
    const text = read(repo, INDEX);
    expect(text.slice(text.indexOf("## "))).toBe(
      [
        "## Skills\n\n- `/test`: Runs the tests of the site, and says what failed in one line.",
        "## Programs\n\n- `bin/deploy`: Sends the site to its bucket, and prints the address of the page.\n- `tools/run.py`: Measures the size of every page of the site, once a day.",
        "## npm scripts\n\n- `npm run build`: `make`",
        "## With no description\n\n- `scripts/bare.mjs`\n",
      ].join("\n\n"),
    );
    expect(index("--check").code).toBe(1);
  });

  it("names the set that laid a file, and `check` does not read the index", () => {
    run(lib, "init", "--target", repo);
    run(lib, "add", "engine", "--target", repo);
    index();
    expect(read(repo, INDEX)).toMatch(/on-review\.yml`: .* \(part engine\)/);
    write(repo, { [INDEX]: "changed\n" });
    expect(run(lib, "check", "--target", repo).code).toBe(0);
  });

  it("passes on --check when it is not there, ends with 1 when it is behind, and writes nothing", () => {
    expect(index("--check").code).toBe(0);
    expect(existsSync(join(repo, INDEX))).toBe(false);
    index();
    expect(index("--check").code).toBe(0);
    write(repo, { "bin/new": "#!/bin/sh\n# Says how long the last deploy took, in minutes.\n" });
    const before = tree(repo);
    const { code, out } = index("--check");
    expect(code).toBe(1);
    expect(out).toContain("it is behind");
    expect(index("--dry-run").out).toContain("would write");
    expect(tree(repo)).toEqual(before);
  });

  it("never conflicts in a merge: each checkout writes its own, and git holds none", () => {
    const clone = newFolder();
    const git = (...args) => {
      const own = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"];
      return spawnSync("git", ["-C", clone, ...own, "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8" });
    };
    const program = (name) => {
      write(clone, { [`bin/${name}`]: `#!/bin/sh\n# Says what the program ${name} is for, in one line of text.\n` });
      expect(run(ROOT, "index", "--target", clone).code).toBe(0);
      git("add", "-A");
      git("commit", "-q", "-m", name);
    };
    git("init", "-q", "-b", "main");
    run(ROOT, "init", "--target", clone);
    program("first");
    git("switch", "-q", "-c", "other");
    program("z-one");
    git("switch", "-q", "main");
    program("z-two");
    expect(git("merge", "-q", "--no-edit", "other").status).toBe(0);
    expect(run(ROOT, "index", "--target", clone).out).not.toContain("git holds it");
    expect(read(clone, INDEX)).toMatch(/bin\/z-one[^]*bin\/z-two/);
  });

  it("says how to take it out of a git that holds it", () => {
    index();
    expect(index().out).not.toContain("git holds it");
    spawnSync("git", ["-C", repo, "add", INDEX]);
    expect(index().out).toContain(`Run git rm --cached ${INDEX}`);
  });

  it("stops in a folder that is not the root of a repository", () => {
    const { code, out } = run(lib, "index", "--target", join(repo, "bin"));
    expect(code).toBe(1);
    expect(out).toContain("not the root of a git repository");
  });
});
