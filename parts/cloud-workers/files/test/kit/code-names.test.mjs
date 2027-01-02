// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// A code name says what it names: a wave set, or a cloud worker. So no word is in two lists. The list of the wave sets is
// the kit's .claude/skills/do-next/code-names.txt, and the lists of the workers are in the skill new-cloud-session.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { HERE, readRepositories } from "../../lib/repositories.mjs";

const SKILL = join(HERE, ".claude/skills/new-cloud-session");
const SETS = ".claude/skills/do-next/code-names.txt";
const read = (file) => readFileSync(join(file === SETS ? HERE : SKILL, file), "utf8").split("\n").filter(Boolean);
const words = (file) => read(file).filter((line) => !line.startsWith("#"));
const lists = readdirSync(join(SKILL, "names")).map((file) => join("names", file));
const repositories = Object.keys(readRepositories());

test("each list of workers names a repository of repositories.toml, or any", () => {
  for (const file of lists) {
    const [, repository] = file.match(/^names\/worker-([a-z0-9-]+)\.txt$/) ?? assert.fail(file);
    assert.ok(repository === "any" || repositories.includes(repository), file);
  }
});

for (const file of lists) {
  test(`${file}: a theme, then 24 names of one lowercase word each`, () => {
    assert.ok(read(file).some((line) => /^# .+\. Theme: .+\.$/.test(line)), "no theme in the header");
    assert.equal(words(file).length, 24);
    assert.deepEqual(words(file).filter((word) => !/^[a-z]+$/.test(word)), []);
  });
}

test("no word is in two lists or twice in one", () => {
  const all = [SETS, ...lists].flatMap(words);
  assert.deepEqual(all.filter((word, index) => all.indexOf(word) !== index), []);
});
