// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// A wave set in the cloud, from its approval to its merge, by the commands that a tick and a worker run.

import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseCloudSet, readBrief } from "../../lib/state/lanes.mjs";
import { START, brief, documentOf, makeWorld, sh } from "./lane-world.mjs";

test("a set goes from its approval to its merge, and each command can run twice", () => {
  const world = makeWorld(documentOf([brief("AB1"), brief("AB2")], { table: "| Lane | Tasks in order |\n|---|---|\n| one | AB1, AB2 |\n" }));
  assert.match(world.lane("state").text, /heron: not approved, no command start-set names it[\s\S]*no lane to move/);
  assert.match(world.lane("start", "heron", "AB1").text, /does not have the lock/);
  assert.equal(world.run("tick", "lock").status, 0);
  assert.match(world.lane("start", "heron", "AB1").text, /not approved/);
  world.command(START);
  assert.match(world.lane("state").text, /next:\n {2}bin\/lane start heron AB1\n {2}bin\/lane start heron AB2/);

  assert.match(world.lane("claim").text, /no task file waits/);
  for (const task of ["AB1", "AB2"]) assert.equal(world.lane("start", "heron", task).status, 0);
  assert.match(world.lane("start", "heron", "AB1").text, /was on main before/);
  assert.equal(sh(world.origins.factory, "show", "main:tasks/heron-ab1.md"), brief("AB1").trim());
  assert.match(sh(world.origins.factory, "log", "-1", "--format=%B", "main"), /^\[skip ci\]$/m, "a task file starts a worker and no workflow");

  const first = world.lane("claim").text;
  assert.match(first, /^folder: .*\/shop\nbranch: claude\/heron-ab1\n\ntask: AB1\n/);
  assert.match(sh(world.origins.shop, "log", "-1", "--format=%B", "claude/heron-ab1"), /\[skip ci\][\s\S]*Collab-Status: wip/);
  world.answer("ab1", { "a.txt": "A\n" });
  assert.match(world.lane("claim").text, /branch: claude\/heron-ab2/);
  world.answer("ab2", { "b.txt": "B\n", "c.txt": "C\n" }, "wip");
  assert.match(world.lane("claim").text, /no task file waits/);

  const land = ["land", "heron", "shop", "--why", "AB1: the a is a capital, because titles are", "--why", "AB2: the b and a new c"];
  assert.match(world.lane(...land).text, /AB2 is wip/, "nothing lands before every lane is done");
  world.answer("ab2", { "c.txt": "CC\n" });
  assert.match(world.lane("state").text, /next:\n {2}bin\/lane land heron shop/);
  assert.match(world.lane("land", "heron", "shop").text, /--why "AB1/);
  assert.equal(world.lane(...land).status, 0);
  assert.match(world.lane(...land).text, /with 0 new commits/);
  const log = sh(world.origins.shop, "log", "--format=%s|%(trailers:key=Claude-Model,valueonly,separator=%x2C)|%(trailers:key=Claude-Session,valueonly,separator=%x2C)", "main..claude/heron-set");
  assert.deepEqual(log.split("\n"), ["AB2: the b and a new c|claude-haiku-5-5|https://claude.ai/code/session_tick", "AB1: the a is a capital, because titles are|claude-haiku-5-5|https://claude.ai/code/session_tick"]);
  assert.equal(sh(world.origins.shop, "log", "--format=%an %ae", "main..claude/heron-set"), "Writer w@example.com\nWriter w@example.com", "the person who approved the set is the author");
  assert.equal(sh(world.origins.shop, "log", "-1", "--format=%an", "claude/heron-ab1~1"), "Claude", "and the session is the author of a claim");
  assert.doesNotMatch(sh(world.origins.shop, "log", "--format=%B", "main..claude/heron-set"), /skip ci/);
  assert.equal(sh(world.origins.shop, "show", "claude/heron-set:c.txt"), "CC");

  assert.match(world.lane("merge", "heron", "shop").text, /stop: heron has no pull request/);
  assert.match(world.lane("open", "heron", "shop").text, /pull request 7 is open now/);
  assert.match(world.lane("open", "heron", "shop").text, /pull request 7 is open already/);
  assert.equal(world.hub().opened, 1);
  assert.match(world.lane("state").text, /next:\n {2}bin\/lane merge heron shop/);
  assert.equal(world.lane("wait", "heron", "shop").status, 0);
  assert.equal(world.run("tick", "unlock").status, 0);
  assert.match(world.lane("merge", "heron", "shop").text, /does not have the lock/);
  assert.equal(world.run("tick", "lock").status, 0);
  assert.match(world.lane("merge", "heron", "shop").text, /^merged pull request 7/);
  assert.equal(sh(world.origins.shop, "show", "main:a.txt"), "A");
  assert.match(world.lane("merge", "heron", "shop").text, /was merged before/);
  assert.match(world.lane("state").text, /no lane to move/);
});

test("a worker passes over an older task whose product has no clone here", () => {
  const world = makeWorld(documentOf([brief("AB2")]));
  world.run("tick", "lock");
  world.command(START);
  const list = readFileSync(join(world.factory, "repositories.toml"), "utf8");
  world.push(world.factory, "A task of another product", {
    "repositories.toml": `${list}\n[barn]\nfolder = "barn"\ngithub = "org/barn"\ndirect_to_main = "docs"\n`,
    "tasks/heron-ab1.md": brief("AB1", { repository: "barn" }),
  });
  assert.match(world.lane("claim").text, /no task file waits/);
  assert.equal(world.lane("start", "heron", "AB2").status, 0);
  assert.match(world.lane("claim").text, /branch: claude\/heron-ab2/);
});

test("the guard as a command refuses what the hook refuses, and a cloud tick does not start without it", () => {
  const world = makeWorld(documentOf([brief("AB1")]));
  writeFileSync(join(world.shop, "code.js"), "x");
  sh(world.shop, "add", "-A");
  sh(world.shop, "commit", "-q", "-m", "Code");
  const refused = ["npm test && git -C ../shop push origin main", "cd ../shop && git push origin main", "git -C ../shop push origin main", "git -C ../shop push --force origin claude/x", "git push --force origin main"];
  for (const line of refused) assert.equal(world.run("guard", line).status, 3, line);
  for (const line of ["git push origin HEAD:main", "git -C ../shop push origin claude/x"]) assert.equal(world.run("guard", line).status, 0, line);
  const hook = join(world.factory, ".claude/hooks/guard-push.mjs");
  writeFileSync(hook, "process.exit(0);\n");
  assert.equal(world.run("guard", "git push origin HEAD:main").status, 1, "a guard that passes everything is no guard");
  assert.equal(world.run("tick", "lock").status, 1);
  rmSync(hook);
  assert.equal(world.run("tick", "lock").status, 1);
  assert.equal(sh(world.origins.factory, "branch", "--list", "tick"), "");
});

test("a task message says what it lacks, and a document with none is no set of the cloud", () => {
  assert.equal(readBrief(brief("AB1")).wrong, undefined);
  assert.equal(readBrief(brief("AB1").replace(/^gates.*\n/m, "")).wrong, "it has no line gates");
  assert.equal(readBrief(brief("AB1", { base: "../main" })).wrong, "its base is no name of a branch");
  assert.equal(readBrief(brief("one")).wrong, "its task is no label");
  const read = (text) => parseCloudSet("heron", "WAVE_SET_HERON.md", text);
  assert.deepEqual(read("## Briefs\n\n**ab1**: words\n").briefs, []);
  assert.deepEqual(read("Do not merge in the cloud: shop\n").merges, []);
  assert.deepEqual(read("Merge in the cloud: shop\n").merges, ["shop"]);
});
