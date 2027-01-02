// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The one door to other processes: git, GitHub (gh) and AWS (aws). A test gives its own function in its place.

import { execFile } from "node:child_process";

const MOST_AT_ONCE = 16;
const MOST_OUTPUT = 256 * 1024 * 1024;

const shorten = (line) => (line.length > 200 ? `${line.slice(0, 199)}…` : line);

// A text with no user and no token in its addresses. git leaves them out of its own messages, and a command line has them.
export const withoutToken = (text) => text.replace(/(\w+:\/\/)[^/\s@]+@/g, "$1");

// The line of an error output that says what went wrong, short enough for one line of a view.
export function causeOf(stderr) {
  const lines = String(stderr)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const line = lines.find((text) => /^(fatal|error|gh|aws|ERROR|ssh)\b/.test(text)) ?? lines[0] ?? "it gave no reason";
  return shorten(withoutToken(line).replace(/ \(https?:[^)]*\)/, ""));
}

// Returns run(command, args, { seconds, input, env, encoding }), which answers the standard output or throws the cause.
// `run.counts` holds how many times each command started.
export function makeRun({ most = MOST_AT_ONCE } = {}) {
  let busy = 0;
  const waiting = [];
  const counts = {};
  const turn = () => (busy < most ? Promise.resolve(void busy++) : new Promise((resolve) => waiting.push(resolve)));
  const leave = () => (waiting.length ? waiting.shift()() : busy--);

  async function run(command, args, { seconds = 20, input = "", env = {}, encoding = "utf8" } = {}) {
    await turn();
    counts[command] = (counts[command] ?? 0) + 1;
    try {
      return await new Promise((resolve, reject) => {
        const options = { encoding, timeout: seconds * 1000, killSignal: "SIGKILL", maxBuffer: MOST_OUTPUT, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env } };
        const child = execFile(command, args, options, (error, stdout, stderr) => {
          if (!error) return resolve(stdout);
          const cause = error.killed ? `no answer in ${seconds} seconds` : causeOf(stderr || error.message);
          reject(Object.assign(new Error(cause), { stdout, stderr }));
        });
        child.stdin.on("error", () => {});
        child.stdin.end(input);
      });
    } finally {
      leave();
    }
  }
  run.counts = counts;
  return run;
}
