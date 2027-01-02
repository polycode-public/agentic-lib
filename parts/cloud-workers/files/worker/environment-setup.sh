#!/bin/bash
# SPDX-License-Identifier: MIT
# Copyright (C) 2026 Polycode Limited
#
# The setup script of the claude.ai/code cloud environment that holds the work repositories of every product. Paste the whole
# file into the environment's "Setup script" box; this copy is the record, and the worker's kit carries it. It runs as root in
# the folder above the checkout, or in the checkout when a worker runs it again. Each step checks first, so a second run
# changes nothing.
#
# It installs what the files of each checkout need: Node for package.json, Java for pom.xml and uv for pyproject.toml.
# claude.ai keeps the disk of the environment's first session for later ones and does not run the script again for them. A
# worker of another kind of product then finds at its start that a tool is missing, and runs this script from its checkout.
# The disk is kept only when the script ends within about five minutes.
#
# The environment also sets:
#   BASH_DEFAULT_TIMEOUT_MS=3600000
#   BASH_MAX_TIMEOUT_MS=3600000
# and, when a product has a pom.xml:
#   JAVA_HOME=/opt/jdk25
#   MAVEN_ARGS=-Dmaven.resolver.transport=wagon   (Maven's native transport does not trust the VM's proxy certificate)
# and, when a product has a pyproject.toml:
#   UV_SYSTEM_CERTS=1   (uv then trusts the certificates of the VM, and so its proxy. It is the name from uv 0.11 on, in place of
#                       UV_NATIVE_TLS: https://docs.astral.sh/uv/reference/environment/#uv_system_certs, read on 2027-01-02)
# Network access: Full.
set -euo pipefail
# Node 24; /opt/node22/bin precedes /usr/local/bin on PATH
# Node 24.24.0; the sha256 is the one in the release's own signed SHASUMS256.txt
install_node() {
if ! /usr/local/bin/node --version 2>/dev/null | grep -q '^v24'; then
curl -fsSL -o /tmp/node24.tar.xz https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.xz
echo "e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17  /tmp/node24.tar.xz" | sha256sum -c -
tar -xJf /tmp/node24.tar.xz -C /usr/local --strip-components=1
rm -f /tmp/node24.tar.xz
fi
if [ -d /opt/node22/bin ]; then ln -sf /usr/local/bin/node /usr/local/bin/npm /usr/local/bin/npx /opt/node22/bin/; fi
node --version
}
# JDK 25; JAVA_HOME=/opt/jdk25 is set in the environment variables
# Temurin 25.0.5.1+2; the link and the sha256 are the ones Adoptium's API gives for the release
# (https://api.adoptium.net/v3/assets/latest/25/hotspot)
install_java() {
if [ ! -x /opt/jdk25/bin/java ]; then
curl -fsSL -o /tmp/jdk25.tar.gz "https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.5.1%2B2/OpenJDK25U-jdk_x64_linux_hotspot_25.0.5.1_2.tar.gz"
echo "760f91b22c3efc9bd1b64ff950598231be82928cc807e30691a0e7a2995a62c0  /tmp/jdk25.tar.gz" | sha256sum -c -
mkdir -p /opt/jdk25
tar -xzf /tmp/jdk25.tar.gz -C /opt/jdk25 --strip-components=1
rm -f /tmp/jdk25.tar.gz
ln -sf /opt/jdk25/bin/* /usr/local/bin/
fi
java -version
}
install_uv() {
command -v uv >/dev/null 2>&1 || pip install --quiet uv || pip install --quiet --break-system-packages uv
uv --version
}
# Whether a checkout holds a file of this name, at its root or in one of the two levels below it.
has() { [ -n "$(find . -maxdepth 3 -name node_modules -prune -o -name "$1" -print -quit)" ]; }
# The tools and the dependencies of the checkout in the current folder, by the files that it has.
setup_checkout() {
if has package.json; then install_node; fi
if has pom.xml; then install_java; fi
if has pyproject.toml; then install_uv; fi
if [ -f package-lock.json ]; then npm ci; fi
if [ -d node_modules/@playwright/test ]; then npx playwright install --with-deps chromium; fi
if [ -f pyproject.toml ]; then
# A lock that git has is what the product tested. Without --frozen uv writes it anew when pyproject.toml moved.
if git -c safe.directory='*' ls-files --error-unmatch uv.lock >/dev/null 2>&1; then uv sync --frozen; else uv sync; fi
fi
}
# The files that git does not know and does not ignore, one a line, a folder with a slash at its end.
untracked() { git -c safe.directory='*' status --porcelain --untracked-files=normal 2>/dev/null | sed -n 's/^?? //p' | sort || true; }
# What the setup leaves, such as the uv.lock of a product that has none in git, is no work of the worker. The stop hook of claude.ai would ask for a
# commit of it, and the next `uv run` would write it again. So this clone alone ignores it. `git add -f` adds one that a task asks for.
setup_clean() {
local before after exclude
before=$(untracked)
setup_checkout
after=$(untracked)
exclude=$(git -c safe.directory='*' rev-parse --git-path info/exclude)
comm -13 <(printf '%s\n' "$before") <(printf '%s\n' "$after") | while IFS= read -r path; do
case $path in '' | '"'*) continue ;; esac
mkdir -p "$(dirname "$exclude")"
printf '/%s\n' "$path" >>"$exclude"
echo "setup: this clone ignores /$path, which the setup made"
done
}
# age v1.3.2 (the relay messages and the AWS credentials handoff); the sha256 is the
# one GitHub records for the release asset, and the workflow of the AWS credentials pins the same release
if ! /usr/local/bin/age --version 2>/dev/null | grep -qx 'v1.3.2'; then
curl -fsSL -o /tmp/age.tar.gz https://github.com/FiloSottile/age/releases/download/v1.3.2/age-v1.3.2-linux-amd64.tar.gz
echo "cbe24006683f8eb669266162894b9a522a1af52f2665fbc63a4bb032ed26ac10  /tmp/age.tar.gz" | sha256sum -c -
tar -xzf /tmp/age.tar.gz -C /tmp
install -m 0755 /tmp/age/age /tmp/age/age-keygen /usr/local/bin/
rm -rf /tmp/age /tmp/age.tar.gz
fi
# AWS CLI v2, and ssh-keygen for the worker's key; the VM image has neither. AWS signs the CLI and publishes no hash: the sha256 is of the 2.44.8 archive
# whose signature is good for the AWS CLI Team key on
# https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html
if ! command -v aws >/dev/null 2>&1; then
curl -fsSL -o /tmp/awscliv2.zip https://awscli.amazonaws.com/awscli-exe-linux-x86_64-2.44.8.zip
echo "26bcf80dd4a42ea441b4d0e6a993bc517814e4aa2af56d9b943996148cbeae32  /tmp/awscliv2.zip" | sha256sum -c -
(cd /tmp && unzip -q -o awscliv2.zip && ./aws/install --update)
rm -rf /tmp/aws /tmp/awscliv2.zip
fi
if ! command -v ssh-keygen >/dev/null 2>&1 || ! command -v jq >/dev/null 2>&1; then
apt-get update -qq && apt-get install -y -qq openssh-client jq
fi
age --version
aws --version
jq --version
# The hook that denies each question and permission prompt of a worker, because no person watches it. It is a copy of
# worker/never-wait.mjs, and a test compares them. It installs in ~/.claude of this VM, before the session starts, and only
# beside a work repository. A worker that runs this script again from its checkout does not install it.
cat >/tmp/never-wait.mjs <<'NEVER_WAIT'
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
NEVER_WAIT
if [ -d .git ]; then setup_clean; else
for d in */; do
if [ -d "$d/.git" ]; then
(cd "$d" && setup_clean)
(cd "$d" && NEVER_WAIT_SETUP=1 node /tmp/never-wait.mjs install) || echo "the never-wait hook is not installed"
fi
done
fi
