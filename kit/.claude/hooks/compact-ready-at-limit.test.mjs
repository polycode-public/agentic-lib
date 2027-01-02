// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Run: node --test .claude/hooks/compact-ready-at-limit.test.mjs

import "../../test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

test("fails with a limit that is no number of tokens", () => {
  assert.equal(runHook([answer(LIMIT)], { args: ["soon"] }).status, 1);
});

// The hook as the kit switches it on: with no limit, in a repository of its own, and with the person's settings in another folder.
const root = join(folder, "repository");
const person = join(folder, "person");
for (const path of [".claude/hooks/compact-ready-at-limit.mjs", "lib/repositories.mjs"]) cpSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), join(root, path));
mkdirSync(person);
const put = (path, text) => writeFileSync(path, typeof text === "string" ? text : JSON.stringify(text));
beforeEach(() => {
  for (const path of [join(root, ".claude/settings.local.json"), join(root, ".claude/settings.json"), join(root, "repositories.toml"), join(person, "settings.json")]) rmSync(path, { force: true });
});
function asks(tokens, { input = {}, env = {} } = {}) {
  session += 1;
  const transcript = join(folder, `${session}.jsonl`);
  writeFileSync(transcript, `${JSON.stringify(answer(tokens))}\n`);
  const local = { ...process.env, TMPDIR: folder, CLAUDE_CONFIG_DIR: person };
  for (const name of ["CLAUDE_CODE_REMOTE", "CLAUDE_CODE_AUTO_COMPACT_WINDOW", "CLAUDE_AUTOCOMPACT_PCT_OVERRIDE"]) delete local[name];
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(root, ".claude/hooks/compact-ready-at-limit.mjs")], { input: JSON.stringify({ session_id: `test-${process.pid}-${session}`, transcript_path: transcript, ...input }), encoding: "utf8", env: { ...local, ...env } });
  assert.deepEqual([status, stderr], [0, ""]);
  return stdout !== "";
}
const window = (context_window_size, model = "claude-opus-5-6") => ({ input: { model, context_window: { context_window_size } } });
// The first size at which the hook asks.
const limitIs = (limit, options) => assert.deepEqual([asks(limit - 1, options), asks(limit, options)], [false, true], String(limit));

test("with no limit it asks when 100,000 tokens remain of the auto-compact window, or a third of a small one", () => {
  limitIs(300_000, window(1_000_000));
  limitIs(133_333, window(200_000, "claude-haiku-4-5"));
  // A Claude Code that gives the hook no window: the name of the model, or what the context holds already, says more than nothing.
  limitIs(300_000, { input: { model: "claude-opus-4-6[1m]" } });
  limitIs(133_333, {});
});

test("a window that the person set counts: by the variable, for a model, for each model, in each form of a size", () => {
  const million = window(1_000_000);
  for (const [value, limit] of [["1M", 900_000], [1_000_000, 900_000], ["500k", 400_000], [600, 500_000], ["auto", 300_000]]) {
    put(join(person, "settings.json"), { autoCompactWindow: value });
    limitIs(limit, million);
  }
  put(join(person, "settings.json"), { autoCompactWindow: 500_000, modelSettings: { "claude-opus-5-6": { autoCompactWindow: "1M" } } });
  limitIs(900_000, million);
  put(join(root, ".claude/settings.json"), { autoCompactWindow: 700_000 });
  limitIs(600_000, million);
  limitIs(200_000, { ...million, env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "300000" } });
  limitIs(133_333, { ...window(200_000), env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "1000000" } });
  rmSync(join(root, ".claude/settings.json"));
  rmSync(join(person, "settings.json"));
  limitIs(400_000, { ...million, env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "50" } });
});

test("a session that went past the tuned window is asked before the end of the whole one", () => {
  assert.deepEqual([asks(400_001, window(1_000_000)), asks(899_999, window(1_000_000)), asks(900_000, window(1_000_000))], [false, false, true]);
});

test("a person changes the number, or switches the hook off, in repositories.toml", () => {
  const key = (value) => put(join(root, "repositories.toml"), `[supervisor]\nfolder = "x"\ngithub = "org/x"\ncompact_ready_remaining = "${value}"\n`);
  key("150,000");
  limitIs(250_000, window(1_000_000));
  key("off");
  assert.equal(asks(399_999, window(1_000_000)), false);
  for (const wrong of ["soon", "0", "900000"]) {
    key(wrong);
    limitIs(300_000, window(1_000_000));
  }
  put(join(root, "repositories.toml"), "no toml\n");
  limitIs(300_000, window(1_000_000));
});

test("a person who registered the hook with a limit of their own is asked one time, by that one", () => {
  for (const command of ['"$CLAUDE_PROJECT_DIR"/.claude/hooks/compact-ready-at-limit.mjs 900000', "$CLAUDE_PROJECT_DIR/.claude/hooks/compact-ready-at-limit.mjs 900000"]) {
    for (const path of [join(root, ".claude/settings.local.json"), join(root, ".claude/settings.json"), join(person, "settings.json")]) {
      put(path, { hooks: { Stop: [{ hooks: [{ type: "command", command }] }] } });
      assert.equal(asks(399_999, window(1_000_000)), false, path);
      rmSync(path);
    }
  }
});

test("does nothing in a cloud session, with no limit too", () => {
  assert.equal(asks(399_999, { ...window(1_000_000), env: { CLAUDE_CODE_REMOTE: "true" } }), false);
});

test("the kit switches the hook on, at the end of a turn and with no limit", () => {
  const { hooks } = JSON.parse(readFileSync(fileURLToPath(new URL("../settings.json", import.meta.url)), "utf8"));
  const commands = hooks.Stop.flatMap((group) => group.hooks).map(({ command }) => command);
  assert.deepEqual(commands.filter((command) => command.includes("compact-ready-at-limit")), ['"$CLAUDE_PROJECT_DIR"/.claude/hooks/compact-ready-at-limit.mjs']);
});
