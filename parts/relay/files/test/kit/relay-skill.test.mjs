// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What the skill relay says of a worker, whose text is in the part cloud-workers.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { HERE } from "../../lib/repositories.mjs";

test("a worker is registered when its key is there, and not when it says that it is ready", () => {
  const text = readFileSync(join(HERE, ".claude/skills/relay/SKILL.md"), "utf8").split("## For each worker")[1].split("\n## ")[0];
  assert.match(text, /^\s*When its key `\.collab\/<codename>\.pub` is on its `collab` branch, run `relay\.sh --repo <repository> relay-register <codename>`/);
  assert.doesNotMatch(text, /When it says `ready/);
});
