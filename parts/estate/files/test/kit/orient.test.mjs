// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// bin/orient makes a skill from the table and the checkout of a repository, in an estate of its own.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { HERE } from "../../lib/repositories.mjs";

const work = mkdtempSync(join(tmpdir(), "orient-"));
after(() => rmSync(work, { recursive: true, force: true }));
const factory = join(work, "factory");
for (const part of ["bin/orient", "lib"]) cpSync(join(HERE, part), join(factory, part), { recursive: true });
writeFileSync(
  join(factory, "repositories.toml"),
  '[supervisor]\nfolder = "factory"\ngithub = "org/factory"\n\n[app]\nfolder = "the-app"\ngithub = "org/the-app"\nvisibility = "public"\ndirect_to_main = "docs"\ncheck = "npm test"\ndeploy = "deploy.yml"\nsite = "app.example.com"\n\n[old]\nfolder = "old"\ngithub = "org/old"\narchived = "yes"\n\n[gone]\nfolder = "gone"\ngithub = "org/gone"\n',
);
for (const folder of ["the-app", "old"]) mkdirSync(join(work, folder));
for (const file of ["README.md", "CLAUDE.md"]) writeFileSync(join(work, "the-app", file), "x\n");

const orient = (...args) => {
  const { status, stdout, stderr } = spawnSync(join(factory, "bin/orient"), args, { encoding: "utf8" });
  return { status, text: `${stdout}${stderr}` };
};
const skill = (name) => join(factory, `.claude/skills/orient-${name}/SKILL.md`);

test("the skill has the facts of the table and the documents that the checkout has", () => {
  assert.equal(orient("app", "--about", 'a shop: its "pages" and its server.').status, 0);
  const text = readFileSync(skill("app"), "utf8");
  const [, description] = text.match(/^---\nname: orient-app\ndescription: (".*")\n---\n/);
  assert.match(JSON.parse(description), /in \.\.\/the-app \(a shop: its "pages" and its server\):/);
  assert.match(text, /1\. `\.\.\/the-app\/CLAUDE\.md`: .*\n2\. `\.\.\/the-app\/README\.md`: .*\n\n/);
  for (const fact of ["`bin/in app npm test` proves", "puts `main` live at app.example.com", "It is public."]) assert.ok(text.includes(fact), fact);
  assert.doesNotMatch(text, /<(name|folder|github|about|description|documents|facts)>|undefined/);
});

test("it replaces no skill, and refuses what has no table, no checkout or no sentence", () => {
  const before = readFileSync(skill("app"));
  assert.match(orient("app", "--about", "another").text, /it is yours/);
  assert.deepEqual(readFileSync(skill("app")), before);
  for (const [args, expected] of [[["nope", "--about", "x"], /not in repositories\.toml/], [["gone", "--about", "x"], /no checkout/], [["supervisor", "--about", "x"], /needs no skill/], [["old"], /usage/]]) {
    const { status, text } = orient(...args);
    assert.ok(status > 0);
    assert.match(text, expected);
  }
  assert.equal(existsSync(skill("old")), false);
});

test("a repository with no document and no check gives a skill that says so", () => {
  assert.equal(orient("old", "--about", "a library").status, 0);
  const text = readFileSync(skill("old"), "utf8");
  assert.match(text, /holds it read-only/);
  assert.match(text, /no document of its own/);
  assert.match(text, /with no pull request: nothing\./);
});
