// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The live work that the skill compact-ready prints, against a gh that refuses GraphQL as a cloud session does.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { HERE } from "../../lib/repositories.mjs";
import { HEAD, makeGhWorld } from "./gh-world.mjs";

const GATHER = ".claude/skills/compact-ready/gather.sh";

test("the open pull requests come by REST, and a read that failed is unknown and never quiet", () => {
  const world = makeGhWorld();
  cpSync(join(HERE, GATHER), join(world.home, GATHER), { recursive: true });
  spawnSync("git", ["-C", world.home, "init", "-q", "-b", "main"]);
  const gather = (rest) => {
    world.set(rest);
    return spawnSync("bash", [join(world.home, GATHER)], { cwd: world.home, env: world.env, encoding: "utf8" }).stdout;
  };
  const two = { pulls: [{ number: 7 }, { number: 8 }], "pulls/8": { number: 8, mergeable_state: null, head: { ref: "claude/b", sha: HEAD } } };
  assert.match(gather(two), /- pull request #7 claude\/a: CLEAN\n- pull request #8 claude\/b: UNKNOWN\n/);
  assert.match(gather({ pulls: { http: 403 } }), /- UNKNOWN: the pull requests were not read/);
  assert.match(gather({ ...two, "pulls/8": { http: 502 } }), /- UNKNOWN: the pull requests were not read/);
  assert.doesNotMatch(gather({ pulls: [] }), /pull request/);
});
