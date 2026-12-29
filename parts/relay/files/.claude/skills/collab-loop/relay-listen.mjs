// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited
//
// The relay listener for a collab-loop Monitor. It follows the events folder that bin/relay writes, and prints one
// line for each event that no session has read: "relay <from> <id> <text>". The text is the worker's own line,
// cut to TEXT_LIMIT. It starts bin/relay when none runs. It opens no connection itself.
// Usage: node .claude/skills/collab-loop/relay-listen.mjs
import { execFile } from "node:child_process";
import { join } from "node:path";
import { holderOf, listEvents, markRead, pathsOf, readEvent, readJson, readMarks } from "../../../lib/relay/store.mjs";
import { HERE } from "../../../lib/repositories.mjs";

const TEXT_LIMIT = 600;
const LOOK_MS = 500;
const CHECK_MS = 30000;
const paths = pathsOf();

const lineOf = ({ from, id, text }) => {
  const line = [...(text ?? "(the text did not open; read the worker's branch and its session)")].map((char) => (/\p{Cc}/u.test(char) ? " " : char)).join("").trim();
  return `relay ${from} ${id} ${line.length > TEXT_LIMIT ? `${line.slice(0, TEXT_LIMIT)}…` : line}`;
};

const print = (line) => new Promise((resolve, reject) => process.stdout.write(`${line}\n`, (error) => (error ? reject(error) : resolve())));

// The mark comes after the line, so a listener that dies between the two prints the line again.
async function printUnread() {
  for (const name of listEvents(paths)) {
    if (readMarks(paths).has(name)) continue;
    const event = readEvent(paths, name);
    if (!event) continue;
    await print(lineOf(event));
    markRead(paths, name);
  }
}

let said = null;
const say = async (line) => {
  if (line !== said && line) await print(line);
  said = line;
};

const startRelay = () =>
  new Promise((resolve) => {
    execFile(process.execPath, [join(HERE, "bin/relay"), "start"], (error, _stdout, stderr) => resolve(error ? stderr.trim().replaceAll("\n", " ") || error.message : null));
  });

async function checkRelay() {
  if (!holderOf(paths)) {
    const cause = await startRelay();
    if (cause) return say(`relay: none runs, so no message arrives. ${cause}`);
  }
  const state = readJson(paths.status);
  // One failed attempt is followed by another in a second, so only a failure that lasts is printed.
  if (state && !state.connected && state.failures >= 3) return say(`relay: not connected, ${state.cause}`);
  if (state?.connected) return say(null);
}

let checkAt = 0;
for (;;) {
  await printUnread();
  if (Date.now() >= checkAt) {
    checkAt = Date.now() + CHECK_MS;
    await checkRelay();
  }
  await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
}
