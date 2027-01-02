// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The hook that keeps a cloud worker from waiting on a person: its answer for each event, and its installation in a folder
// that stands in the place of the VM's ~/.claude.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { HERE } from "../../lib/repositories.mjs";

const PROGRAM = join(HERE, "worker/never-wait.mjs");
const folders = [];
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

// What the hook prints for one event, or null when it prints nothing.
function answer(event, program = PROGRAM) {
  const run = spawnSync(process.execPath, [program], { input: JSON.stringify(event), encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout ? JSON.parse(run.stdout) : null;
}
const tool = (name, input = {}) => answer({ hook_event_name: "PreToolUse", tool_name: name, tool_input: input })?.hookSpecificOutput;

// A VM with a checkout of a work repository. The settings are the text of ~/.claude/settings.json, when it exists.
function vm({ settings, origin = "http://proxy/git/example/garden-cloud-anvil", setup = "1" } = {}) {
  const home = mkdtempSync(join(tmpdir(), "never-wait-"));
  folders.push(home);
  const checkout = join(home, "checkout");
  const config = join(home, ".claude");
  const file = join(config, "settings.json");
  execFileSync("git", ["init", "-q", checkout]);
  execFileSync("git", ["-C", checkout, "remote", "add", "origin", origin]);
  if (settings !== undefined) {
    mkdirSync(config);
    writeFileSync(file, settings);
  }
  const { CLAUDE_CONFIG_DIR, ...rest } = process.env;
  const env = { ...rest, HOME: home, NEVER_WAIT_SETUP: setup };
  return {
    home,
    file,
    config,
    text: () => readFileSync(file, "utf8"),
    install: () => spawnSync(process.execPath, [PROGRAM, "install"], { cwd: checkout, env, encoding: "utf8" }),
  };
}

test("each tool that waits on a person is denied, and the reason says what to do", () => {
  for (const [name, input] of [["AskUserQuestion", { questions: [] }], ["EnterPlanMode"], ["ExitPlanMode"], ["WrapUp", { ask: "Which one?" }]]) {
    const { hookEventName, permissionDecision, permissionDecisionReason } = tool(name, input);
    assert.deepEqual([hookEventName, permissionDecision], ["PreToolUse", "deny"], name);
    for (const words of ["Collab-Status: not-done", "Question:", "Push", "relay line", "next task"]) assert.ok(permissionDecisionReason.includes(words), `${name}: ${words}`);
  }
});

test("a permission request of any tool is denied", () => {
  for (const name of ["Bash", "Edit", "mcp__garden__water"]) {
    const { hookEventName, decision } = answer({ hook_event_name: "PermissionRequest", tool_name: name, tool_input: { command: "x" } }).hookSpecificOutput;
    assert.deepEqual([hookEventName, decision.behavior], ["PermissionRequest", "deny"], name);
    assert.match(decision.message, /Do not repeat this call.*Collab-Status: not-done/);
  }
});

test("the probe of the start check is denied, and every other call gets no answer", () => {
  assert.match(tool("Bash", { command: "echo never-wait-probe" }).permissionDecisionReason, /in place/);
  for (const [name, input] of [["Bash", { command: "npm test" }], ["Bash", {}], ["Read", {}], ["WrapUp", {}]]) assert.equal(tool(name, input), undefined, name);
});

test("a turn that ends on a question continues one time", () => {
  const stop = (last, again = false) => answer({ hook_event_name: "Stop", last_assistant_message: last, stop_hook_active: again });
  assert.equal(stop("Which one do you want?\n").decision, "block");
  assert.equal(stop("Which one do you want?", true), null);
  assert.equal(stop("claude/anvil-ab1 1234567 done"), null);
  assert.equal(stop(undefined), null);
});

test("the installation keeps the settings of the VM, and a second one changes nothing", () => {
  const present = { model: "some-model", permissions: { allow: ["Skill"] }, hooks: { Stop: [{ hooks: [{ type: "command", command: "~/.claude/stop.sh" }] }] } };
  const { install, text, config } = vm({ settings: JSON.stringify(present) });
  assert.match(install().stdout, /^never-wait: installed/);
  const first = text();
  const settings = JSON.parse(first);
  assert.equal(settings.model, "some-model");
  assert.deepEqual(settings.permissions, { allow: ["Skill"], denyInsteadOfPrompting: true });
  assert.deepEqual(settings.hooks.Stop[0], present.hooks.Stop[0]);
  assert.deepEqual(Object.entries(settings.hooks).map(([event, groups]) => [event, groups.length]), [["Stop", 2], ["PreToolUse", 2], ["PermissionRequest", 1]]);

  const second = install();
  assert.deepEqual([second.status, text()], [0, first]);
  assert.match(second.stdout, /^never-wait: current/);

  // Each command of the settings runs the copy, which answers as the program of the kit does.
  const [{ command, args }] = settings.hooks.PermissionRequest[0].hooks;
  assert.deepEqual([command, args], [process.execPath, [join(config, "hooks/never-wait.mjs")]]);
  assert.equal(answer({ hook_event_name: "PermissionRequest", tool_name: "Bash" }, args[0]).hookSpecificOutput.decision.behavior, "deny");
});

test("the installation makes the settings when the VM has none", () => {
  const { install, text } = vm();
  assert.equal(install().status, 0);
  assert.deepEqual(Object.keys(JSON.parse(text()).hooks), ["PreToolUse", "PermissionRequest", "Stop"]);
});

test("the installation writes nothing on a laptop, in another repository, or over settings that it cannot read", () => {
  for (const [options, reason] of [
    [{ setup: "" }, /only environment-setup\.sh/],
    [{ origin: "git@github.com:example/garden.git" }, /not a work repository/],
    [{ settings: "{ not json" }, /JSON/],
  ]) {
    const { install, text, file, config } = vm(options);
    const { status, stderr } = install();
    assert.equal(status, 1);
    assert.match(stderr, reason);
    assert.equal(existsSync(join(config, "hooks")), false);
    if (options.settings) assert.equal(text(), options.settings);
    else assert.equal(existsSync(file), false);
  }
});

test("the setup script holds the program and installs it beside a work repository", () => {
  const script = readFileSync(join(HERE, "worker/environment-setup.sh"), "utf8");
  assert.equal(script.match(/<<'NEVER_WAIT'\n([^]*?)^NEVER_WAIT$/m)[1], readFileSync(PROGRAM, "utf8"));
  assert.equal(spawnSync("bash", ["-n"], { input: script }).status, 0);

  // The last part of the script, in a folder with one checkout, as the environment runs it.
  const { config, home } = vm();
  const end = script.slice(script.indexOf("cat >/tmp/never-wait.mjs")).replaceAll("/tmp/never-wait.mjs", `"${join(home, "never-wait.mjs")}"`);
  const run = () => spawnSync("bash", ["-euo", "pipefail", "-c", `setup_checkout() { :; }\n${end}`], { cwd: home, env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: "" }, encoding: "utf8" });
  assert.match(run().stdout, /^never-wait: installed/);
  assert.match(run().stdout, /^never-wait: current/);
  assert.ok(existsSync(join(config, "hooks/never-wait.mjs")));
});

test("the worker checks the hook by the probe that it answers, and installs nothing", () => {
  const instructions = readFileSync(join(HERE, "worker/WORKER.md"), "utf8");
  const [probe] = instructions.match(/^echo never-wait.*$/m);
  assert.match(tool("Bash", { command: probe }).permissionDecisionReason, /in place/);
  assert.doesNotMatch(instructions, /never-wait\.mjs install/);
});

test("the setup script installs the tools that the files of a checkout need, and no other", () => {
  const script = readFileSync(join(HERE, "worker/environment-setup.sh"), "utf8");
  const [body] = script.match(/^has\(\) [^]*?^setup_checkout\(\) \{\n[^]*?^\}$/m);
  const said = ["install_node", "install_java", "install_uv", "npm", "npx", "uv"].map((name) => `${name}() { echo ${name} "$@"; }`).join("\n");
  for (const [files, expected] of [
    [["README.md"], ""],
    [["package.json", "package-lock.json"], "install_node\nnpm ci\n"],
    [["pom.xml"], "install_java\n"],
    [["infra/pom.xml", "package.json"], "install_node\ninstall_java\n"],
    [["node_modules/x/pom.xml", "pyproject.toml"], "install_uv\nuv sync\n"],
  ]) {
    const folder = mkdtempSync(join(tmpdir(), "setup-"));
    folders.push(folder);
    for (const file of files) {
      mkdirSync(dirname(join(folder, file)), { recursive: true });
      writeFileSync(join(folder, file), "");
    }
    const { status, stdout, stderr } = spawnSync("bash", ["-euo", "pipefail", "-c", `${said}\n${body}\nsetup_checkout`], { cwd: folder, encoding: "utf8" });
    assert.deepEqual([status, stdout], [0, expected], `${files}: ${stderr}`);
  }
});
