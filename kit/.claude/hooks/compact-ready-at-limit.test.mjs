// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Run: node --test .claude/hooks/compact-ready-at-limit.test.mjs

import "../../test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const HOOK = fileURLToPath(new URL("./compact-ready-at-limit.mjs", import.meta.url));
const LIMIT = 800000;
const folder = mkdtempSync(join(tmpdir(), "compact-ready-at-limit-"));
after(() => rmSync(folder, { recursive: true, force: true }));

let session = 0;
beforeEach(() => {
  session += 1;
});

const answer = (tokens, extra = {}) => ({
  type: "assistant",
  isSidechain: false,
  message: {
    usage: { input_tokens: 2, cache_creation_input_tokens: 1000, cache_read_input_tokens: tokens - 1102, output_tokens: 100 },
  },
  ...extra,
});
const compaction = { type: "system", subtype: "compact_boundary", isSidechain: false };

function runHook(entries, { args = [String(LIMIT)], env = {} } = {}) {
  const transcript = join(folder, `${session}.jsonl`);
  writeFileSync(transcript, entries.map((entry) => (typeof entry === "string" ? entry : JSON.stringify(entry))).join("\n") + "\n");
  const local = { ...process.env };
  delete local.CLAUDE_CODE_REMOTE;
  const result = spawnSync(process.execPath, [HOOK, ...args], {
    input: JSON.stringify({ hook_event_name: "Stop", session_id: `test-${process.pid}-${session}`, transcript_path: transcript }),
    encoding: "utf8",
    env: { ...local, TMPDIR: folder, ...env },
  });
  return { status: result.status, output: result.stdout ? JSON.parse(result.stdout) : null };
}

test("lets the turn end under the limit", () => {
  assert.equal(runHook([answer(LIMIT - 1)]).output, null);
});

test("asks for compact-ready at the limit, with the size", () => {
  const { output } = runHook([answer(LIMIT)]);
  assert.equal(output.decision, "block");
  assert.match(output.reason, /800,000 tokens/);
  assert.match(output.reason, /compact-ready/);
});

test("asks once, and again only after a compaction", () => {
  assert.equal(runHook([answer(LIMIT + 10)]).output?.decision, "block");
  assert.equal(runHook([answer(LIMIT + 20000)]).output, null);
  assert.equal(runHook([answer(LIMIT + 20000), compaction]).output, null);
  assert.equal(runHook([answer(LIMIT + 20000), compaction, answer(40000)]).output, null);
  assert.equal(runHook([compaction, answer(LIMIT + 5)]).output?.decision, "block");
});

test("reads the main conversation and not a sub-agent", () => {
  assert.equal(runHook([answer(50000), answer(LIMIT + 1, { isSidechain: true })]).output, null);
});

test("finds the size before a tool result that is longer than the tail", () => {
  const long = JSON.stringify({ type: "user", isSidechain: false, message: { content: "x".repeat(5 * 1024 * 1024) } });
  assert.equal(runHook([answer(LIMIT + 1), long]).output?.decision, "block");
});

test("does nothing in a cloud session", () => {
  assert.equal(runHook([answer(LIMIT + 1)], { env: { CLAUDE_CODE_REMOTE: "true" } }).output, null);
});

test("fails with no limit", () => {
  assert.equal(runHook([answer(LIMIT)], { args: [] }).status, 1);
});
