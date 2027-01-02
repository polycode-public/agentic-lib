// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The folder that the security skills write their findings to is one that git ignores.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { HERE } from "../../lib/repositories.mjs";

for (const skill of ["code-security-review", "security-alerts", "security-overview"]) {
  test(`${skill}: git ignores the folder of the findings`, () => {
    const text = readFileSync(join(HERE, ".claude/skills", skill, "SKILL.md"), "utf8");
    const folders = new Set([...text.matchAll(/[\w./-]+\/security\/(?=[A-Zs`])/g)].map(([folder]) => folder));
    assert.equal(folders.size, 1, [...folders].join(", "));
    const { status } = spawnSync("git", ["-C", HERE, "check-ignore", "-q", "--no-index", `${[...folders][0]}FINDINGS.md`]);
    assert.equal(status, 0, `git does not ignore ${[...folders][0]}`);
  });
}
