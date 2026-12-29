// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The transcripts that Claude Code keeps on the laptop: what a person typed, and the tokens of the sub-agents.

import { createReadStream, existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { mainCheckout } from "../repositories.mjs";
import { middle } from "./numbers.mjs";

const PROJECTS = join(homedir(), ".claude/projects");
const folderOf = (path) => path.replace(/[^A-Za-z0-9]/g, "-");

// The transcripts of each session that started in the workspace folder or below it, and of their sub-agents. A repository
// that stands alone has unrelated projects beside it, so only its own folder and its worktrees count.
export function transcriptFiles(here, { projects = PROJECTS, alone = false } = {}) {
  const checkout = mainCheckout(here).replace(/\/\.claude\/worktrees\/[^/]+$/, "");
  const workspace = folderOf(dirname(checkout));
  const own = folderOf(checkout);
  const worktrees = [`${own}--claude-worktrees-`, `${workspace}-worktrees-${folderOf(basename(checkout))}-`];
  const isOurs = (name) => (alone ? name === own || worktrees.some((start) => name.startsWith(start)) : name === workspace || name.startsWith(`${workspace}-`));
  const sessions = [];
  const agents = [];
  if (!existsSync(projects)) return { sessions, agents };
  for (const folder of readdirSync(projects).filter(isOurs)) {
    for (const entry of readdirSync(join(projects, folder), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
      const file = join(entry.parentPath, entry.name);
      if (entry.name.startsWith("agent-")) agents.push(file);
      else if (entry.parentPath === join(projects, folder)) sessions.push(file);
    }
  }
  return { sessions, agents };
}

async function* entriesOf(file, wanted = () => true) {
  for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
    if (!wanted(line)) continue;
    try {
      yield JSON.parse(line);
    } catch {
      // A session that runs can have a last line that is part written.
    }
  }
}

const textOf = (content) =>
  typeof content === "string" ? content : Array.isArray(content) ? content.filter(({ type }) => type === "text").map(({ text }) => text).join("\n") : "";

// The text of an entry that a person typed, or null. A tool result, a notification, a system reminder, the
// output of a command and a prompt that a schedule fired are not typed.
export function typedText(entry) {
  if (entry.isSidechain || entry.isMeta || entry.isCompactSummary || entry.toolUseResult !== undefined || entry.scheduledTaskId) return null;
  // A message sent while the session works is an attachment.
  if (entry.type === "attachment") {
    const { type, origin, prompt } = entry.attachment ?? {};
    return type === "queued_command" && origin?.kind === "human" ? textOf(prompt) : null;
  }
  if (entry.type !== "user") return null;
  const text = textOf(entry.message?.content);
  if (entry.origin) return entry.origin.kind === "human" ? text : null;
  // A command of the client and a shell command have no origin.
  return /^<(command-name|command-message|bash-input)>/.test(text) ? text : null;
}

// The messages that a person typed in the files, oldest first. A resumed session copies entries, so each counts once.
export async function typedIn(files, { from = -Infinity, to = Infinity } = {}) {
  const found = new Map();
  // A file that was last written before the window holds nothing of it.
  for (const file of files.filter((file) => from === -Infinity || statSync(file).mtimeMs >= from)) {
    for await (const entry of entriesOf(file, (line) => !line.includes('"toolUseResult":'))) {
      const text = typedText(entry);
      const at = Date.parse(entry.timestamp);
      if (text !== null && at >= from && at < to) found.set(entry.uuid, { at, text });
    }
  }
  return [...found.values()].sort((a, b) => a.at - b.at);
}

// When a sub-agent started, and its tokens: new ones read, cached ones read, and written ones.
export async function agentUse(file) {
  let startedAt = null;
  const messages = new Map();
  // Most of a transcript is tool results, and to parse only the lines that are needed is much faster.
  for await (const { timestamp, message } of entriesOf(file, (line) => startedAt === null || line.includes('"usage"'))) {
    startedAt ??= timestamp ? Date.parse(timestamp) : null;
    // One message has a line for each part of it, and the last line has the whole count.
    if (message?.usage) messages.set(message.id, message.usage);
  }
  const sum = (...fields) => [...messages.values()].reduce((total, usage) => total + fields.reduce((own, field) => own + (usage[field] ?? 0), 0), 0);
  return { agent: basename(file), startedAt, messages: messages.size, newTokens: sum("input_tokens", "cache_creation_input_tokens"), cachedTokens: sum("cache_read_input_tokens"), outputTokens: sum("output_tokens") };
}

export const tokensPerTask = {
  name: "tokensPerTask",
  definition: "Sub-agents of the laptop that started on the day: count, and new, cached and written tokens (the middle one of each). The tasks of cloud workers are not in it.",
  of(agents, from, to) {
    const own = agents.filter(({ startedAt, messages }) => messages && startedAt >= from && startedAt < to);
    if (own.length === 0) throw new Error("the laptop holds no sub-agent transcript of the day");
    const of = (field) => Math.round(middle(own.map((use) => use[field])));
    return { agents: own.length, medianNewTokens: of("newTokens"), medianCachedTokens: of("cachedTokens"), medianOutputTokens: of("outputTokens") };
  },
};

export const operatorMessages = {
  name: "operatorQuestionsAndCorrections",
  definition: "What the operator typed on the day, by kind. The session report sets it with `bin/measure field`.",
};
