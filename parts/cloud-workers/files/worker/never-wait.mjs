// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The hook that keeps a cloud worker from waiting on a person (WORKER.md, "Never wait on a person"). The product holds none
// of it: environment-setup.sh, which the operator puts in the cloud environment, holds a copy of this file and installs it in
// the VM's user settings before a session starts. A session never installs it: that would be a change of its own permissions.
//
//   node never-wait.mjs install   copies this file to ~/.claude/hooks and adds its entries to ~/.claude/settings.json.
//                                 It stops, and writes nothing, outside that script and outside a work repository.
//   node never-wait.mjs           answers one hook event, which Claude Code gives on stdin.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const FILE = "never-wait.mjs";
// The start check runs this command. The hook denies it, so the words come back only when the hook is not in place.
const PROBE = "echo never-wait-probe";

const YIELD =
  "Commit what you have with `Collab-Status: not-done` and a `Question:` line that gives the options and your choice. Push it, send the relay line when the relay is in use, then take the next task of your queue.";
const NO_ANSWER = `No person answers questions in this worker session. ${YIELD}`;

function denyTool(reason) {
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } };
}

function answer({ hook_event_name: event, tool_name: tool, tool_input: input = {}, last_assistant_message: last, stop_hook_active: again }) {
  if (event === "PermissionRequest") {
    const message = `No person answers permission prompts in this worker session. Do not repeat this call, and do not get its result another way. When the task can go on without it, go on, and name the call in the report. When it cannot: ${YIELD}`;
    return { hookSpecificOutput: { hookEventName: event, decision: { behavior: "deny", message } } };
  }
  if (event === "PreToolUse") {
    if (tool === "AskUserQuestion" || (tool === "WrapUp" && input.ask)) return denyTool(NO_ANSWER);
    if (tool === "EnterPlanMode" || tool === "ExitPlanMode") return denyTool(`No person approves a plan in this worker session. Build the task by its brief. When the brief does not decide it: ${YIELD}`);
    if (tool === "Bash" && input.command?.trim() === PROBE) return denyTool("The never-wait hook is in place. This denial is the good result of the start check.");
  }
  // One time only for each turn, so a worker that has nothing to push can still end it.
  if (event === "Stop" && !again && last?.trim().endsWith("?")) return { decision: "block", reason: `The turn ends on a question. ${NO_ANSWER}` };
  return null;
}

function install() {
  if (process.env.NEVER_WAIT_SETUP !== "1") throw new Error("only environment-setup.sh installs the hook, so nothing is installed");
  const origin = execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8" }).trim();
  if (!/-cloud-[a-z]+(\.git)?\/?$/.test(origin)) throw new Error(`${origin} is not a work repository, so nothing is installed`);

  const folder = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
  const settingsFile = join(folder, "settings.json");
  const before = existsSync(settingsFile) ? readFileSync(settingsFile, "utf8") : "";
  const settings = before.trim() ? JSON.parse(before) : {};

  const program = join(folder, "hooks", FILE);
  mkdirSync(join(folder, "hooks"), { recursive: true });
  const source = readFileSync(fileURLToPath(import.meta.url), "utf8");
  if (!existsSync(program) || readFileSync(program, "utf8") !== source) writeFileSync(program, source);

  const handler = { type: "command", command: process.execPath, args: [program], timeout: 15 };
  const entries = {
    PreToolUse: [
      { matcher: "AskUserQuestion|EnterPlanMode|ExitPlanMode|WrapUp", hooks: [handler] },
      { matcher: "Bash", hooks: [{ ...handler, if: `Bash(${PROBE})` }] },
    ],
    PermissionRequest: [{ hooks: [handler] }],
    Stop: [{ hooks: [handler] }],
  };
  const isOurs = (group) => group.hooks?.some((hook) => hook.args?.includes(program));
  settings.hooks ??= {};
  for (const [event, groups] of Object.entries(entries)) {
    settings.hooks[event] = [...(settings.hooks[event] ?? []).filter((group) => !isOurs(group)), ...groups];
  }
  // Claude Code itself then denies a prompt that no hook answers, also when the hook fails.
  settings.permissions = { ...settings.permissions, denyInsteadOfPrompting: true };

  const after = `${JSON.stringify(settings, null, 2)}\n`;
  if (after === before) return `never-wait: current in ${settingsFile}`;
  writeFileSync(settingsFile, after);
  return `never-wait: installed in ${settingsFile}`;
}

if (process.argv[2] === "install") {
  try {
    console.log(install());
  } catch (error) {
    console.error(`never-wait: ${error.message}`);
    process.exitCode = 1;
  }
} else {
  const output = answer(JSON.parse(readFileSync(0, "utf8")));
  if (output) console.log(JSON.stringify(output));
}
