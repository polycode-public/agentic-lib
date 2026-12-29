// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The two lists that this repository owns: who and what a command of the board page can name, and the names of the
// wave sets. The programs read their form.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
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
