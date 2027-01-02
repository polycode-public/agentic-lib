// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The two lists that this repository owns: who and what a command of the board page can name, and the names of the
// wave sets. The programs read their form.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { HERE } from "../../lib/repositories.mjs";
import { ALLOWED } from "../../lib/state/commands.mjs";

const NAMES = join(HERE, ".claude/skills/do-next/code-names.txt");

test("the people and the skills of the page have the form that the reader of the commands takes", () => {
  const { people, skills } = JSON.parse(readFileSync(join(HERE, ALLOWED), "utf8"));
  assert.ok(Array.isArray(people) && people.every((login) => /^[A-Za-z0-9-]+$/.test(login)));
  for (const skill of [...skills.run, ...Object.keys(skills.ask)]) assert.match(skill, /^[a-z][a-z-]{1,39}$/);
  assert.ok(Object.values(skills.ask).every((reason) => reason.length > 0));
  assert.deepEqual(skills.run.filter((skill) => Object.hasOwn(skills.ask, skill)), []);
});

test("the names of the wave sets are single small words, each once, in alphabetical order", { skip: !existsSync(NAMES) && "there is no list of names" }, () => {
  const names = readFileSync(NAMES, "utf8").split("\n").filter((line) => line && !line.startsWith("#"));
  assert.ok(names.length > 0);
  assert.deepEqual(names.filter((name) => !/^[a-z]+$/.test(name)), []);
  assert.deepEqual(names, [...new Set(names)].sort());
});

const SKILL = join(HERE, ".claude/skills/do-next/SKILL.md");
test("the command of /do-next gives the next name, in a repository that stands alone and in one with others beside it", { skip: !(existsSync(SKILL) && existsSync(NAMES)) && "there is no skill do-next" }, () => {
  const command = [...readFileSync(SKILL, "utf8").matchAll(/^```bash\n([\s\S]*?)^```$/gm)].map(([, text]) => text).find((text) => text.includes("code-names.txt"));
  const work = mkdtempSync(join(tmpdir(), "names-"));
  after(() => rmSync(work, { recursive: true, force: true }));
  const git = (folder, ...args) => execFileSync("git", ["-C", folder, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { stdio: "pipe" });
  const table = (name) => `[${name}]\nfolder = "${name}"\ngithub = "org/${name}"\n`;
  for (const [folder, toml] of [["clone", table("supervisor")], ["app", null], ["factory", table("supervisor") + table("app")]]) {
    const path = join(work, folder);
    mkdirSync(join(path, ".claude/skills/do-next"), { recursive: true });
    git(path, "init", "-q", "-b", "main");
    git(path, "commit", "-q", "--allow-empty", "-m", "first");
    git(path, "update-ref", "refs/remotes/origin/main", "HEAD");
    if (toml) writeFileSync(join(path, "repositories.toml"), toml);
    cpSync(NAMES, join(path, ".claude/skills/do-next/code-names.txt"));
  }
  const next = (folder) => execFileSync("bash", ["-c", command], { cwd: join(work, folder), encoding: "utf8" }).trim();
  const [first, second, third] = readFileSync(NAMES, "utf8").split("\n").filter((line) => line && !line.startsWith("#"));
  assert.deepEqual([next("clone"), next("factory")], [first, first]);
  git(join(work, "clone"), "branch", `claude/${first}-docs`);
  git(join(work, "app"), "branch", `claude/${second}-w01`);
  assert.deepEqual([next("clone"), next("factory")], [second, third]);
});
