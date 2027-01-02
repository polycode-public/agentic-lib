#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Stop hook. When little of the context is left, it continues the turn once, so that the session runs /compact-ready and the
// handover file is fresh before the automatic compaction. It asks again only after a compaction has brought the context back under
// the limit. A cloud session has no handover file, so the hook does nothing there.
//
// The limit. Claude Code compacts shortly before the end of its auto-compact window, which can be much smaller than the window of the model:
// a model with 1,000,000 tokens has a window of 400,000 by default, and compacts at about 367,000. So the hook counts from the end of that
// window, and asks when 100,000 tokens remain, or a third of a window under 300,000. A model with 200,000 is then asked at about 133,000:
// with 100,000 remaining it would be asked in the middle of its work.
// https://code.claude.com/docs/en/model-config and https://code.claude.com/docs/en/hooks, read on 2027-01-02
//
// Another number: the key compact_ready_remaining in the table [supervisor] of repositories.toml, in tokens, or "off". An update of the kit does
// not change that file.
//
// A person can have registered the hook with a limit of their own, such as in .claude/settings.local.json. That one then asks, and this one does not:
//
//   .claude/hooks/compact-ready-at-limit.mjs <limit in tokens>

import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REMAINING = 100_000;
const MILLION = 1_000_000;
// What Claude Code takes as the auto-compact window of a model with a million tokens, when nobody sets one.
const TUNED = 400_000;
const SMALL = 200_000;
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SETTINGS = [join(ROOT, ".claude/settings.local.json"), join(ROOT, ".claude/settings.json"), join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "settings.json")];
const TAIL_BYTES = 4 * 1024 * 1024;

function readTail(path, bytes) {
  const file = openSync(path, "r");
  try {
    const { size } = fstatSync(file);
    const length = Math.min(size, bytes);
    const buffer = Buffer.alloc(length);
    readSync(file, buffer, 0, length, size - length);
    return { text: buffer.toString("utf8"), whole: length === size };
  } finally {
    closeSync(file);
  }
}

// The size of the last request of the main conversation, or null when none has been made since the last
// compaction. A line that the cut splits does not parse, and is passed over.
function contextTokens(text) {
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"usage"') && !lines[i].includes('"compact_boundary"')) continue;
    let entry;
    try {
      entry = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (entry.isSidechain) continue;
    if (entry.type === "system" && entry.subtype === "compact_boundary") return { tokens: null };
    const usage = entry.type === "assistant" ? entry.message?.usage : undefined;
    if (!usage) continue;
    const counts = [usage.input_tokens, usage.cache_creation_input_tokens, usage.cache_read_input_tokens, usage.output_tokens];
    return { tokens: counts.reduce((sum, count) => sum + (count ?? 0), 0) };
  }
  return undefined;
}

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
};

// A size as Claude Code takes it: 200000, "500k" or "1M", and a bare number from 100 to 1000 is in thousands. Anything else, such as "auto", is none.
function sizeOf(value, { thousands = true } = {}) {
  const [, number, unit] = /^(\d+(?:\.\d+)?)\s*([kM]?)$/i.exec(String(value ?? "").trim()) ?? [];
  if (!number) return undefined;
  const size = Number(number) * { "": thousands && number >= 100 && number <= 1000 ? 1000 : 1, "k": 1000, "m": MILLION }[unit.toLowerCase()];
  return size >= 1 ? Math.round(size) : undefined;
}

// Where the automatic compaction comes, as far as a hook can read it: the variable, then the settings of the clone, of the repository and of the
// person. A window that the flag --autocompact gave is in none of them.
function windowEnd({ model = "", context_window: { context_window_size: size } = {} }, tokens) {
  const { CLAUDE_CODE_AUTO_COMPACT_WINDOW: variable, CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: percent } = process.env;
  const full = size ?? (/\[1m\]$/i.test(model) || tokens > SMALL ? MILLION : SMALL);
  const files = SETTINGS.map(readJson);
  const names = [model, model.replace(/\[1m\]$/i, "")];
  const set = sizeOf(variable, { thousands: false }) ?? files.flatMap((file) => [...names.map((name) => file.modelSettings?.[name]?.autoCompactWindow), file.autoCompactWindow]).map((value) => sizeOf(value)).find(Boolean);
  const share = percent >= 1 && percent <= 100 ? percent / 100 : 1;
  // With the variable of the percentage, Claude Code takes the whole window in place of the tuned one.
  const window = Math.min(set ?? (full >= MILLION && share === 1 ? TUNED : full), full);
  // A session can go on past the tuned window, such as one with very long instructions, or with an older Claude Code. The whole one then counts.
  return tokens > window ? full : Math.round(window * share);
}

// The tokens that remain when the hook asks. Undefined when the person switched it off.
async function remainingOf(end) {
  const rule = Math.min(REMAINING, Math.round(end / 3));
  try {
    const { readRepositories } = await import("../../lib/repositories.mjs");
    const wanted = readRepositories().supervisor.compact_ready_remaining;
    if (wanted === "off") return undefined;
    const own = Number(wanted?.replaceAll(",", ""));
    return own > 0 && own < end ? own : rule;
  } catch {
    return rule;
  }
}

const given = process.argv[2];
if (given !== undefined && !(Number.isInteger(Number(given)) && Number(given) > 0)) {
  console.error("compact-ready-at-limit.mjs takes a limit in tokens, or nothing");
  process.exit(1);
}
if (process.env.CLAUDE_CODE_REMOTE === "true") process.exit(0);
const withLimit = (path) => /compact-ready-at-limit\.mjs(?:\\"|')?\s+\d/.test(JSON.stringify(readJson(path).hooks ?? {}));
if (given === undefined && SETTINGS.some(withLimit)) process.exit(0);

const input = JSON.parse(readFileSync(0, "utf8"));
if (!input.transcript_path || !existsSync(input.transcript_path)) process.exit(0);

const tail = readTail(input.transcript_path, TAIL_BYTES);
const last = contextTokens(tail.text) ?? (tail.whole ? undefined : contextTokens(readFileSync(input.transcript_path, "utf8")));
const tokens = last?.tokens ?? 0;
const end = windowEnd(input, tokens);
const remaining = given === undefined ? await remainingOf(end) : undefined;
if (given === undefined && remaining === undefined) process.exit(0);
const limit = given === undefined ? end - remaining : Number(given);
const asked = join(tmpdir(), `compact-ready-at-limit-${input.session_id}`);

if (tokens < limit) {
  rmSync(asked, { force: true });
} else if (!existsSync(asked)) {
  writeFileSync(asked, String(tokens));
  const reason =
    `The context holds ${tokens.toLocaleString("en-GB")} tokens, over the limit of ${limit.toLocaleString("en-GB")}. ` +
    "Run the compact-ready skill now, so that the handover file is fresh when the automatic compaction comes. Then carry on with the work.";
  console.log(JSON.stringify({ decision: "block", reason }));
}
