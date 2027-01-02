// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The set-up of the supervisor in the cloud: the calls for a product beside the supervisor and for a repository that is its
// own supervisor, the calls of a second set-up, and the address of the form that starts a set.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { accessSteps, MADE, setUpCalls, settingsOf, startForm, stopCalls, withoutProof } from "../../.claude/skills/cloud-supervisor/calls.mjs";
import { HERE } from "../../lib/repositories.mjs";
import { parseCommand } from "../../lib/state/command-list.mjs";

const SUPERVISOR = { name: "supervisor", folder: "factory", github: "org/factory" };
const two = { supervisor: SUPERVISOR, shop: { name: "shop", folder: "shop", github: "org/shop" }, barn: { name: "barn", folder: "barn", github: "org/barn" } };
const alone = { supervisor: SUPERVISOR };
const settings = settingsOf({ cloud_environment: "env_test" });
const now = new Date("2026-12-29T12:00:00Z");
const nothing = () => ({ tick: { id: null, events: [] }, worker: { id: null, events: [] } });
const TICK = "<the id that the create call of the tick answers>";
const WORKER = "<the id that the create call of the worker answers>";

const setUp = (product, repositories, made = nothing(), more = {}) => setUpCalls(product, { made, repositories, settings: { ...settings, ...more }, now });
const jobOf = ({ body }) => body.job_config.ccr;
const sourcesOf = (call) => jobOf(call).session_context.sources.map(({ git_repository: { url } }) => url);
const promptOf = (call) => jobOf(call).events[0].data.message.content;
const shapeOf = ({ action, makes, records, trigger_id, body }) => [action, makes ?? records?.join(" ") ?? trigger_id, body.enabled];

// What made.json holds after every call of a set-up went through.
function recorded(calls, made = nothing()) {
  for (const { makes, records } of calls) {
    if (makes) made[makes].id = `trig_${makes}`;
    if (records) made[records[0]].events.push(records[1]);
  }
  return made;
}

test("the first set-up makes both tasks and their events, asks for the access to the product early, and puts the tick on last", () => {
  const calls = setUp("shop", two);
  assert.deepEqual(calls.map(shapeOf), [
    ["create", "tick", false],
    ["create_webhook_trigger", "tick branches:shop=org/shop", undefined],
    ["create", "worker", true],
    ["create_webhook_trigger", "worker tasks=org/factory", undefined],
    ["create_webhook_trigger", "tick commands=org/factory", undefined],
    ["update", TICK, true],
  ]);
  const [tick, branches, worker, tasks, commands, on] = calls;
  for (const call of [tick, worker, on]) {
    assert.deepEqual(sourcesOf(call), ["https://github.com/org/factory", "https://github.com/org/shop"]);
    assert.equal(jobOf(call).environment_id, "env_test");
  }
  for (const call of [tick, worker]) assert.equal(call.body.clear_mcp_connections, true);
  assert.deepEqual([tick.body.cron_expression, on.body.cron_expression, worker.body.run_once_at], ["17 * * * *", "17 * * * *", "2027-06-27T12:00:00Z"]);
  assert.deepEqual([branches, tasks, commands].map(({ body }) => [body.scope_id, body.routine_trigger_id]), [["github.com/org/shop", TICK], ["github.com/org/factory", WORKER], ["github.com/org/factory", TICK]]);
  assert.deepEqual(branches.body.filter.clauses, [{ field: "push.branch", op: "FILTER_OP_GLOB", values: ["claude/*"] }]);
  assert.deepEqual([tasks, commands].map(({ body }) => body.filter.clauses.map(({ values }) => values[0])), [["main", "tasks/**"], ["main", "commands/**"]]);
});

test("a repository that is its own supervisor is the one source, and its prompts fit the hooks that run there", () => {
  const calls = setUp("supervisor", alone);
  assert.deepEqual(calls.map(shapeOf).map(([, what]) => what), ["tick", "tick branches:supervisor=org/factory", "worker", "worker tasks=org/factory", "tick commands=org/factory", TICK]);
  const jobs = calls.filter(({ body }) => body.job_config);
  assert.equal(jobs.length, 3);
  for (const call of jobs) {
    assert.deepEqual(sourcesOf(call), ["https://github.com/org/factory"]);
    assert.match(promptOf(call), /its own supervisor.*Its hooks run in this session/);
    assert.doesNotMatch(promptOf(call), /The product is|cd \/home/);
  }
  assert.match(promptOf(jobs[1]), /never main.*makes a worktree/);
  for (const { body } of calls.filter(({ records }) => records)) assert.equal(body.scope_id, "github.com/org/factory");
  for (const call of setUp("shop", two).filter(({ body }) => body.job_config)) assert.match(promptOf(call), /its clone is \/home\/user\/factory\. The product is shop, and its clone is \/home\/user\/shop\. No hook runs in this session\. Start each call of Bash with `cd \/home\/user\/factory && `\./);
});

test("the guard refuses a push to main after a cd, which is why the prompt of one repository has none", () => {
  const ask = (command) => spawnSync(process.execPath, [join(HERE, ".claude/hooks/guard-push.mjs")], { encoding: "utf8", input: JSON.stringify({ cwd: HERE, tool_input: { command } }) }).stdout;
  assert.match(ask(`cd "${HERE}" && git push origin main`), /a command of its own/);
  assert.doesNotMatch(ask("git push origin main"), /a command of its own/);
});

test("a second set-up makes no task and no event again, and another product gets its one event", () => {
  for (const [product, repositories] of [["shop", two], ["supervisor", alone]]) {
    const made = recorded(setUp(product, repositories));
    assert.deepEqual(setUp(product, repositories, made).map(shapeOf), [["update", "trig_worker", true], ["update", "trig_tick", true]], product);
  }
  const made = recorded(setUp("shop", two));
  const calls = setUp("barn", two, made);
  assert.deepEqual(calls.map(shapeOf), [["create_webhook_trigger", "tick branches:barn=org/barn", undefined], ["update", "trig_worker", true], ["update", "trig_tick", true]]);
  assert.equal(calls[0].body.routine_trigger_id, "trig_tick");
});

test("no call that switches a task on leaves it a connector", () => {
  for (const made of [nothing(), recorded(setUp("shop", two))]) {
    const on = setUp("shop", two, made).filter(({ body }) => body.enabled);
    assert.equal(on.length, 2);
    for (const { body } of on) assert.equal(body.clear_mcp_connections, true);
  }
});

test("each set-up moves the one date of the worker, which switches it off", () => {
  const worker = setUp("shop", two, recorded(setUp("shop", two))).find(({ trigger_id: id }) => id === "trig_worker");
  assert.equal(worker.body.run_once_at, "2027-06-27T12:00:00Z");
});

test("a set-up that stopped part-way goes on with what is not made", () => {
  const calls = setUp("shop", two);
  const made = recorded(calls.slice(0, 1));
  assert.deepEqual(setUp("shop", two, made).map(shapeOf), [...calls.slice(1, 5).map(shapeOf), ["update", "trig_tick", true]]);
});

test("before the first call a person gives the app this repository and the product in one visit, and a recorded event is the proof", () => {
  const namesOf = (product, repositories, made) => withoutProof(product, { made, repositories }).map(({ github }) => github);
  assert.deepEqual(namesOf("shop", two, nothing()), ["org/factory", "org/shop"]);
  assert.deepEqual(namesOf("supervisor", alone, nothing()), ["org/factory"]);
  const made = recorded(setUp("shop", two));
  assert.deepEqual([namesOf("shop", two, made), namesOf("barn", two, made)], [[], ["org/barn"]]);
  // The app takes a public repository that it lacks as a source, so a task that is made proves nothing.
  assert.deepEqual(namesOf("shop", two, recorded(setUp("shop", two).slice(0, 1))), ["org/factory", "org/shop"]);

  const steps = (repositories, from = nothing()) => accessSteps("shop", { made: from, repositories });
  assert.equal(steps(two).match(/^\d\. Open /gm).length, 1, "one owner is one visit");
  assert.match(steps(two), /needs org\/factory and org\/shop before the first call[^]*add factory and shop\./);
  assert.match(steps({ ...two, supervisor: { ...SUPERVISOR, claude_app: "https://example.com/app" } }), /Open https:\/\/example\.com\/app and choose org/);
  assert.equal(steps({ ...two, shop: { ...two.shop, github: "other/shop" } }).match(/^\d\. Open /gm).length, 2);
  // The key names the page of one owner. The repositories of another owner are not on it.
  const own = steps({ supervisor: { ...SUPERVISOR, claude_app: "https://example.com/app" }, shop: { ...two.shop, github: "other/shop" } });
  assert.match(own, /Open https:\/\/example\.com\/app and choose org\.[^]*Open https:\/\/github\.com\/apps\/claude\/\S+ and choose other\./);
  assert.match(steps(two, made), /has each repository/);
});

test("no visit is asked for when GitHub says that the app has both, and a repository that it took away again is named with its day", () => {
  const has = (github) => [github, { answer: "has", why: "given to the app on 2026-12-01 10:00, by the audit log" }];
  const steps = (...found) => accessSteps("shop", { made: nothing(), repositories: two, found: Object.fromEntries(found) });
  assert.match(steps(has("org/factory"), has("org/shop")), /so no visit is needed\.\nhas org\/factory: given[^]*has org\/shop: given/);
  const one = steps(has("org/factory"), ["org/shop", { answer: "lacks", why: "taken from the app on 2026-12-02 10:00, by the audit log" }]);
  assert.match(one, /needs org\/shop before the first call[^]*add shop\.[^]*What GitHub says:\nlacks org\/shop: taken/);
  assert.doesNotMatch(one, /org\/factory/);
  assert.match(steps(...["org/factory", "org/shop"].map((github) => [github, { answer: "unknown", why: "x" }])), /needs org\/factory and org\/shop/);
});

test("an event counts for the repository that it was made for, and an old record for the one that the table has", () => {
  const made = recorded(setUp("shop", two));
  const moved = { ...two, shop: { ...two.shop, github: "other/shop" } };
  assert.deepEqual(withoutProof("shop", { made, repositories: moved }).map(({ github }) => github), ["other/shop"]);
  const [event] = setUp("shop", moved, made).filter(({ records }) => records);
  assert.deepEqual([event.records, event.body.scope_id], [["tick", "branches:shop=other/shop"], "github.com/other/shop"]);
  assert.deepEqual(withoutProof("shop", { made, repositories: { ...two, shop: { ...two.shop, github: "Org/shop" } } }), [], "GitHub reads both as one name");
  // A copy of a template has its made.json, and the events there are of the template.
  const copy = { ...two, supervisor: { ...SUPERVISOR, github: "person/factory" } };
  assert.deepEqual(withoutProof("shop", { made, repositories: copy }).map(({ github }) => github), ["person/factory"]);
  assert.deepEqual(setUp("shop", copy, made).filter(({ records }) => records).map(({ records, body }) => [records.join(" "), body.scope_id]), [["worker tasks=person/factory", "github.com/person/factory"], ["tick commands=person/factory", "github.com/person/factory"]]);
  const old = { worker: { id: "trig_worker", events: ["tasks"] }, tick: { id: "trig_tick", events: ["branches:shop", "commands"] } };
  assert.deepEqual(withoutProof("shop", { made: old, repositories: two }), []);
  assert.deepEqual(setUp("shop", two, old).filter(({ records }) => records), []);
});

test("the skill asks for the visit in step 1, before the first call", () => {
  const [before, after] = readFileSync(join(HERE, ".claude/skills/cloud-supervisor/SKILL.md"), "utf8").split("## Step 2 of 5");
  assert.match(before, /calls\.mjs access <product>/);
  assert.match(before, /are both repositories saved there/);
  for (const answer of ["repo_access_denied", "github_app_not_installed"]) assert.ok(after.includes(answer), answer);
});

test("stop switches off the tasks that there are", () => {
  assert.deepEqual(stopCalls(nothing()), []);
  const made = recorded(setUp("shop", two));
  assert.deepEqual(stopCalls(made).map(({ action, trigger_id, body }) => [action, trigger_id, body]), [["update", "trig_tick", { enabled: false }], ["update", "trig_worker", { enabled: false }]]);
});

test("it refuses an unknown name, the supervisor of other products, a merge gate of its own, and a folder that the cloud names another way", () => {
  const with_ = (more) => ({ ...two, shop: { ...two.shop, ...more } });
  assert.throws(() => setUp("nowhere", two), /no repository of repositories\.toml/);
  assert.throws(() => setUp("toString", two), /no repository of repositories\.toml/);
  assert.throws(() => setUp("supervisor", two), /name one of the others/);
  assert.throws(() => setUp("shop", with_({ own_merge_gate: "yes" })), /a merge gate that a cloud session cannot run/);
  assert.throws(() => setUp("shop", with_({ folder: "our-shop" })), /clones it as shop/);
});

test("an option wins over its key, a key over the default, and a wrong or missing value is named", () => {
  const keys = { cloud_environment: "env_a", cloud_tick_model: "claude-a", cloud_minute: "5" };
  assert.deepEqual(settingsOf(keys, { "minute": "47", "worker-model": "claude-b" }), { environment: "env_a", tickModel: "claude-a", workerModel: "claude-b", minute: "47" });
  const [tick, , worker] = setUp("shop", two, nothing(), settingsOf(keys, { "worker-model": "claude-b" }));
  assert.deepEqual([tick, worker].map((call) => jobOf(call).session_context.model), ["claude-a", "claude-b"]);
  assert.match(promptOf(tick), /Your model id is claude-a\./);
  assert.match(promptOf(worker), /Your model id is claude-b\./);
  assert.equal(tick.body.cron_expression, "5 * * * *");
  assert.throws(() => settingsOf({}), /write cloud_environment in the table \[supervisor\].*--environment/);
  for (const wrong of [{ cloud_minute: "60" }, { cloud_minute: "*" }, { cloud_tick_model: "a model" }, { cloud_environment: "prod" }]) assert.throws(() => settingsOf({ ...keys, ...wrong }), /is not/);
});

test("the form of GitHub holds a command that the tick reads as the start of the set", () => {
  const address = new URL(startForm("heron", { github: "org/factory", now }));
  assert.equal(address.origin + address.pathname, "https://github.com/org/factory/new/main");
  assert.match(address.searchParams.get("filename"), /^commands\/20261229T120000Z-[a-z0-9]{10}\.json$/);
  assert.deepEqual(parseCommand(address.searchParams.get("value")), { command: "start-set", fields: { set: "heron" } });
  assert.throws(() => startForm("../heron", { github: "org/factory" }), /set is not/);
});

test("each prompt names files that exist", () => {
  for (const call of [...setUp("shop", two), ...setUp("supervisor", alone)].filter(({ body }) => body.job_config)) {
    const paths = promptOf(call).match(/(\.claude\/[\w./-]+\.\w+|bin\/[a-z-]+)/g) ?? [];
    assert.ok(paths.length);
    for (const path of paths) assert.ok(existsSync(join(HERE, path)), path);
  }
});

test("the stop and the check look for the tasks on claude.ai, and not in made.json alone", () => {
  const text = readFileSync(join(HERE, ".claude/skills/cloud-supervisor/SKILL.md"), "utf8");
  const names = setUp("shop", two).filter(({ action }) => action === "create").map(({ body }) => body.name);
  for (const part of [text.split("## Step 1 of 5")[1].split("## Step 2 of 5")[0], text.split("## `/cloud-supervisor stop`")[1]]) for (const name of ["`list`", ...names]) assert.ok(part.includes(name), name);
});

test("made.json has a record for each task", () => {
  const made = JSON.parse(readFileSync(MADE, "utf8"));
  assert.deepEqual(Object.keys(made).sort(), ["tick", "worker"]);
  for (const { id, events } of Object.values(made)) {
    assert.ok(id === null || /^trig_/.test(id));
    assert.ok(Array.isArray(events));
    assert.ok(id !== null || events.length === 0, "a task that is not there has no event");
  }
});

test("the program prints the calls, the stop and the form, and says what is wrong", () => {
  const folder = mkdtempSync(join(tmpdir(), "cloud-supervisor-"));
  try {
    for (const path of ["lib", ".claude/skills/cloud-supervisor"]) cpSync(join(HERE, path), join(folder, path), { recursive: true });
    writeFileSync(join(folder, ".claude/skills/cloud-supervisor/made.json"), JSON.stringify(nothing()));
    writeFileSync(join(folder, "repositories.toml"), '[supervisor]\nfolder = "factory"\ngithub = "org/factory"\ncloud_minute = "9"\n');
    writeFileSync(join(folder, "WAVE_SET_HERON.md"), "# WAVE SET: heron\n");
    // GitHub refuses each read of the app, as for a person's own account, until the file `all` is there.
    mkdirSync(join(folder, "programs"));
    writeFileSync(join(folder, "programs/gh"), `#!/bin/sh\n[ -e "${folder}/all" ] || { echo "gh: Not Found (HTTP 404)" >&2; exit 1; }\necho '{"repository_selection":"all","suspended_at":null,"created_at":"2026-10-01T00:00:00Z"}'\n`, { mode: 0o755 });
    const run = (...args) => spawnSync(process.execPath, [join(folder, ".claude/skills/cloud-supervisor/calls.mjs"), ...args], { encoding: "utf8", env: { ...process.env, PATH: `${join(folder, "programs")}${delimiter}${process.env.PATH}` } });
    const early = run("supervisor", "--environment", "env_test");
    assert.deepEqual([early.status, early.stdout], [1, ""]);
    assert.match(early.stderr, /The Claude GitHub App needs org\/factory[^]*give --app-has-them/);
    assert.match(run("access", "supervisor").stdout, /^The Claude GitHub App needs org\/factory before/);
    const calls = JSON.parse(run("supervisor", "--app-has-them", "--environment", "env_test").stdout);
    assert.equal(calls.length, 6);
    assert.equal(calls[0].body.cron_expression, "9 * * * *");
    writeFileSync(join(folder, "all"), "");
    assert.match(run("access", "supervisor").stdout, /so no visit is needed\.\nhas org\/factory: org gave the app all its repositories/);
    assert.equal(JSON.parse(run("supervisor", "--environment", "env_test").stdout).length, 6, "GitHub's word is enough");
    rmSync(join(folder, "all"));
    assert.deepEqual(JSON.parse(run("stop").stdout), []);
    assert.match(run("form", "heron").stdout, /^https:\/\/github\.com\/org\/factory\/new\/main\?filename=commands%2F\S+\n$/);
    for (const [args, wrong] of [[["supervisor", "--app-has-them"], /cloud_environment/], [["access"], /give one product/], [["form", "wren"], /there is no WAVE_SET_WREN\.md/], [["form"], /give one product/], [[], /give one product/], [["stop", "now"], /give one product/]]) {
      const { status, stderr } = run(...args);
      assert.equal(status, 1);
      assert.match(stderr, wrong);
    }

    // The path of a person can have a symbolic link, such as /var on macOS.
    symlinkSync(folder, `${folder}-link`);
    const linked = spawnSync(process.execPath, [join(`${folder}-link`, ".claude/skills/cloud-supervisor/calls.mjs"), "stop"], { encoding: "utf8" });
    assert.deepEqual([linked.status, linked.stdout], [0, "[]\n"]);

    // The id that the part cloud-workers keeps is enough, and the key wins over it.
    mkdirSync(join(folder, ".claude/skills/new-cloud-session"));
    writeFileSync(join(folder, ".claude/skills/new-cloud-session/environment.txt"), "# The id\nenv_kept\n");
    const environment = () => jobOf(JSON.parse(run("supervisor", "--app-has-them").stdout)[0]).environment_id;
    assert.equal(environment(), "env_kept");
    writeFileSync(join(folder, "repositories.toml"), '[supervisor]\nfolder = "factory"\ngithub = "org/factory"\ncloud_environment = "env_key"\n');
    assert.equal(environment(), "env_key");
  } finally {
    rmSync(`${folder}-link`, { force: true });
    rmSync(folder, { recursive: true, force: true });
  }
});
