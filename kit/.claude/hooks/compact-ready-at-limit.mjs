#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Stop hook. When the context reaches the limit, it continues the turn once, so that the session runs
// /compact-ready and the handover file is fresh before the automatic compaction. It asks again only after
// a compaction has brought the context back under the limit. A cloud session has no handover file, so the
// hook does nothing there.
//
//   .claude/hooks/compact-ready-at-limit.mjs <limit in tokens>
//
// It is registered in .claude/settings.local.json, which is not committed.

import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

const limit = Number(process.argv[2]);
if (!Number.isInteger(limit) || limit <= 0) {
  console.error("compact-ready-at-limit.mjs needs the limit in tokens as its argument");
  process.exit(1);
}
if (process.env.CLAUDE_CODE_REMOTE === "true") process.exit(0);

const input = JSON.parse(readFileSync(0, "utf8"));
if (!input.transcript_path || !existsSync(input.transcript_path)) process.exit(0);

const tail = readTail(input.transcript_path, TAIL_BYTES);
const last = contextTokens(tail.text) ?? (tail.whole ? undefined : contextTokens(readFileSync(input.transcript_path, "utf8")));
const tokens = last?.tokens ?? 0;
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
