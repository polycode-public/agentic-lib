// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The whole read, with a function in place of git, GitHub and AWS, and the lines of each view, which skills read.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { HERE } from "../../lib/repositories.mjs";
import { handoverPath } from "../../lib/state/handover.mjs";
import { joinState, readEvents, readFile, readState, writeFile } from "../../lib/state/state.mjs";
import { boardView, handoverView, repositoriesView, roadmapView, workersView } from "../../lib/state/views.mjs";

const NOW = new Date("2027-01-05T12:00:00Z");
const LATER = new Date("2027-01-05T12:14:00Z");
const work = mkdtempSync(join(tmpdir(), "state-"));
after(() => rmSync(work, { recursive: true, force: true }));

const here = join(work, "factory");
mkdirSync(join(here, "sessions"), { recursive: true });
mkdirSync(join(here, "events/2027-01-05"), { recursive: true });
writeFileSync(join(here, "NEXT.md"), "## In flight\n\n- [ ] **AB1. One.** Text. **Owner**: Claude Code.\n\n## Discipline\n");
writeFileSync(join(here, "PLAN_X.md"), "# PLAN: x\n\n- [ ] **AB1. One.** Text.\n- [ ] **AB2. Two.** Text.\n");
writeFileSync(join(here, "WAVE_SET_Y.md"), "# WAVE SET: y\n\n## Status\n\nOpen.\n");
writeFileSync(join(here, "sessions/HANDOVER.md"), "# Handover\n\nWritten today.\n\n## 1. Running\n\n- AB1 and AB9 on `claude/a` and `claude/gone`.\n");
writeFileSync(join(here, "events/2027-01-05/1.json"), '{"from":"anvil"}');

mkdirSync(join(here, ".agentic-lib"), { recursive: true });
mkdirSync(join(here, ".claude/skills/new-cloud-session"), { recursive: true });
writeFileSync(join(here, ".agentic-lib/allowed.json"), '{"people":["olive"],"skills":{"run":["board"],"ask":{}}}');
writeFileSync(join(here, ".claude/skills/new-cloud-session/pool-garden.txt"), "# a\nanvil\nbugle\ncyclone\n");

const repositories = {
  supervisor: { name: "supervisor", folder: "factory", github: "org/factory", visibility: "private", path: here },
  garden: { name: "garden", folder: "garden", github: "org/garden", path: join(work, "garden"), deploy: "deploy.yml", site: "garden.example.com", workers: "garden-cloud", worker_setup: "CLAUDE.md .claude/skills/collaborate" },
};
const pools = { garden: ["anvil", "bugle", "cyclone"] };
const names = pools.garden;

const issues = [{ number: 9, title: "[ALARM] prod-env-x", url: "u", createdAt: "c", updatedAt: "d", labels: { nodes: [{ name: "alarm" }, { name: "ops" }] } }];
const connection = (nodes) => ({ pageInfo: { hasNextPage: false }, nodes });
const pull = { number: 4, title: "t", url: "u", isDraft: false, headRefName: "claude/a", headRefOid: "f00", mergeStateStatus: "CLEAN", createdAt: "c" };
const worker = (task, { setups = [] } = {}) => ({ pushedAt: "p", branches: { totalCount: 3 }, setups: { nodes: setups.map((name) => ({ name, target: { committedDate: "2027-01-04T10:00:00Z", message: `x\n\nClaude-Session: https://claude.ai/code/session_${name.split("-")[0]}` } })) }, tasks: { text: task }, lease: null, collab: { target: { history: { nodes: [{ committedDate: "2027-01-05T11:30:00Z" }] } } } });

function graphqlAnswer(query) {
  if (query.includes("MERGED")) return { r0: { b0: { nodes: [] }, b1: { nodes: [] } }, r1: { b0: { nodes: [] }, b1: { nodes: [{ number: 3 }] } } };
  if (query.includes("mergeStateStatus")) return { r0: { pulls: connection([]), issues: connection([]) }, r1: { pulls: connection([pull]), issues: connection(issues) } };
  if (query.includes("collab:.collab")) return { anvil: worker("task: ab1\nbase: main\n", { setups: ["anvil-setup-aaaaaaa"] }), bugle: worker("task: ab2\n", { setups: ["bugle-setup-bbbbbbb"] }), cyclone: worker("") };
  return { anvil: { t0: { target: { oid: "0123456789", committedDate: "2027-01-05T11:50:00Z", message: "x\n\nCollab-Status: done" } } }, bugle: { t0: null } };
}

const commitText = (time) => {
  const text = `committer A <a@b> ${time} +0000\n\nx`;
  return `0123456 commit ${text.length}\n${text}\n`;
};

// Fourteen commands. The tick has a record of all but the newest one.
const COMMAND_IDS = Array.from({ length: 14 }, (_, index) => `20270105T1100${String(index).padStart(2, "0")}Z-aaaa`);
const recordOf = (id, index) => ({ id, state: index === 0 ? "question" : "done", holder: "laptop:x", at: "2027-01-05T11:30:00Z", text: `text ${index}` });

// The reads of the commands and their records, which need no network.
function commandAnswer(args) {
  const command = args.join(" ");
  if (command.endsWith("refs/remotes/origin/tick")) return "7777777\n";
  if (command.includes("-- commands/")) return COMMAND_IDS.map((id) => `100644 blob 0123 40\tcommands/${id}.json\0`).join("");
  if (command.includes("-- results/")) return "8888888\n";
  if (command === "cat-file --batch") return COMMAND_IDS.slice(0, -1).map((id, index) => `8888 blob 9\n${JSON.stringify(recordOf(id, index))}\n`).join("");
  if (command.startsWith("cat-file blob")) return '{"command":"start-set","set":"yarrow"}';
  return null;
}

function gitAnswer(path, args) {
  const command = args.join(" ");
  const own = path === here && commandAnswer(args);
  if (own) return own;
  if (args[0] === "fetch") return "";
  if (args[0] === "worktree") return `${path}  1234567 [main]\n${path}-two  89abcde [claude/a]\n`;
  if (command.startsWith("log -1")) return "1234567890\t2027-01-05T10:00:00Z\tA change\n";
  if (command.includes("NEXT.md")) return args[0] === "log" ? "-- [ ] **AB9. Nine.** x\n" : "";
  if (args[0] === "for-each-ref") return path === here ? "refs/heads/main\t1234567\t2027-01-05\t0 0\n" : ["refs/heads/claude/a\t89abcde\t2027-01-04\t2 0", "refs/remotes/origin/claude/b\t89abcdf\t2027-01-03\t1 0", "refs/remotes/origin/claude/c\t89abcd0\t2027-01-02\t0 4"].join("\n");
  if (args[0] === "rev-list") return "0\n";
  if (args[0] === "cat-file") return args[1] === "-e" ? "" : Buffer.from(commitText(1700) + commitText(1800));
  if (args[0] === "diff" && args.includes("-z")) return command.includes("...") || command.includes("claude/a") ? "app/a.js\0" : "app/z.js\0";
  if (args[0] === "diff") return args.includes("aaaaaaa") ? "CLAUDE.md\n" : "";
  throw new Error(`no answer for git ${command}`);
}

// Answers as the three commands do. `down` names the commands that fail.
const runWith = (down = []) => async (command, args, { input = "" } = {}) => {
  const what = command === "gh" ? `gh ${args[0]}` : command === "git" ? `git ${args[2]}` : command;
  if (down.includes(what)) throw Object.assign(new Error("no answer in 20 seconds"), { stdout: "" });
  if (what === "gh api") return JSON.stringify({ data: graphqlAnswer(JSON.parse(input).query) });
  if (what === "gh run" && args.includes("--workflow")) return JSON.stringify([{ databaseId: 6, headSha: "1234567890", status: "completed", conclusion: "success", updatedAt: "2027-01-05T09:00:00Z", url: "u" }]);
  if (what === "gh run") return JSON.stringify([{ databaseId: 7, workflowName: "deploy", headBranch: "main", headSha: "abc", event: "push", status: args[3] === "org/garden" ? "queued" : "completed", createdAt: "2027-01-05T11:00:00Z" }]);
  if (command === "git") return gitAnswer(args[1], args.slice(2));
  throw new Error(`no answer for ${command}`);
};

const read = async (options = {}, before = null) => joinState(await readState({ run: runWith(options.down), here, repositories, pools, now: NOW, ...options }), before, { repositories, names });

test("a full read holds each part, with no unknown", async () => {
  const state = await read();
  assert.deepEqual(Object.keys(state), ["repositories", "workers", "board", "plans", "waveSets", "sending", "commands", "deployments", "handover", "events", "alarms", "questions"]);
  assert.ok(!JSON.stringify(state).includes('"unknown"'));
  assert.deepEqual(state.repositories.garden.main, { at: NOW.toISOString(), value: { sha: "1234567890", committedAt: "2027-01-05T10:00:00Z", subject: "A change" } });
  assert.deepEqual(state.repositories.garden.branches.value.map(({ name, state: is }) => [name, is]), [["claude/a", "ahead"], ["origin/claude/b", "content on main"], ["origin/claude/c", "merged"]]);
  assert.deepEqual(state.plans.value[0].tasks.map(({ label, onBoard }) => [label, onBoard]), [["AB1", true], ["AB2", false]]);
  assert.deepEqual(state.alarms.value.map(({ number, family }) => [number, family]), [[9, "env-x"]]);
  assert.equal(state.deployments.garden.value.live, "1234567890");
  assert.deepEqual(state.events.value, [{ day: "2027-01-05", file: "1.json", event: { from: "anvil" } }]);
  assert.deepEqual(state.workers.anvil.value.setup, { state: "needed", sha: "aaaaaaa", changed: ["CLAUDE.md"] });
  assert.deepEqual(names.map((name) => state.workers[name].value.session), ["https://claude.ai/code/session_anvil", "https://claude.ai/code/session_bugle", null], "with no push on its task, the setup branch names the session");
  assert.deepEqual(state.workers.bugle.value.tasks.map(({ status, ageMinutes }) => [status, ageMinutes]), [["busy", 30]]);
});

test("the view of the repositories", async () => {
  assert.deepEqual(repositoriesView(await read(), NOW), [
    "## supervisor: git -C ., gh -R org/factory",
    `- worktree ${here}      1234567 [main]`,
    `- worktree ${here}-two  89abcde [claude/a]`,
    "## garden: git -C ../garden, gh -R org/garden",
    `- worktree ${work}/garden      1234567 [main]`,
    `- worktree ${work}/garden-two  89abcde [claude/a]`,
    "- branch claude/a at 89abcde of 2027-01-04: 2 ahead of main",
    "- branch origin/claude/b at 89abcdf of 2027-01-03: 1 ahead of main, content on main",
    "- branch origin/claude/c at 89abcd0 of 2027-01-02: 0 ahead of main, merged",
    "- pull request #4 claude/a: CLEAN",
    "- run 7 deploy on main: queued since 2027-01-05T11:00:00Z",
    "- issue #9 [ALARM] prod-env-x [alarm, ops]",
  ]);
});

test("the view of the workers, with and without a base", async () => {
  const head = "worker   setup          task                   branch             status    landed";
  const rest = ["bugle    current        ab2                    -                  busy(30m) -", "cyclone  needed         -                      -                  idle      -"];
  assert.deepEqual(workersView(await read(), names, NOW), [head, "anvil    needed         ab1                    012345678          done      -", ...rest]);
  assert.deepEqual(workersView(await read({ bases: { garden: "claude/y-w01" } }), names, NOW), [head, "anvil    needed         ab1                    012345678          done      yes", ...rest]);
});

test("the view of the handover file", async () => {
  const lines = handoverView(await read(), NOW);
  assert.match(lines[3], /^- Last modified: \d{4}-\d{2}-\d{2} \d{2}:\d{2} \(local time\)\. Written today\.$/);
  assert.deepEqual([...lines.slice(0, 3), ...lines.slice(4)], [
    "## Session handover check",
    "",
    `- File: ${here}/sessions/HANDOVER.md`,
    "- Sections with entries:",
    "  - 1. Running: 1",
    "- Cool-down: off (no marker in NEXT.md).",
    "- Branches named in the file:",
    "  - claude/a: garden local only",
    "  - claude/gone: gone; PR merged in garden",
    "- Board labels still open on NEXT.md: AB1",
    "- Board labels named in the file and no longer on NEXT.md: AB9",
  ]);
});

test("the handover file is under private/ unless the repository says that it is private", async () => {
  assert.equal(handoverPath({ visibility: "private" }), "sessions/HANDOVER.md");
  for (const visibility of ["public", "internal", undefined]) assert.equal(handoverPath({ visibility }), "private/sessions/HANDOVER.md");
  const { handover } = await read({ repositories: { ...repositories, supervisor: { ...repositories.supervisor, visibility: "public" } } });
  assert.deepEqual(handover.value, { path: "private/sessions/HANDOVER.md", file: join(here, "private/sessions/HANDOVER.md"), state: "absent" });
});

test("a read that fails is unknown in each view, beside the last good value and its age", async () => {
  const before = await read();
  const state = await read({ down: ["gh api", "gh run", "git fetch", "aws"], now: LATER }, before);
  const lines = repositoriesView(state, LATER);
  const run = lines.indexOf("- UNKNOWN: the runs were not read (no answer in 20 seconds). The last good read is 14 minutes old:", lines.findIndex((line) => line.startsWith("## garden")));
  assert.equal(lines[run + 1], "  - run 7 deploy on main: queued since 2027-01-05T11:00:00Z");
  assert.ok(lines.includes("- UNKNOWN: origin was not fetched, so the branches can be old (no answer in 20 seconds). The last good read is 14 minutes old:"));
  assert.deepEqual(workersView(state, names, LATER).slice(1, 2), ["anvil    unknown        unknown                unknown            unknown   ?"]);
  assert.ok(workersView(state, names, LATER).includes("UNKNOWN: anvil was not read (no answer in 20 seconds). The last good read is 14 minutes old: anvil    needed         ab1                    012345678          done      -"));
  assert.ok(handoverView(state, LATER).includes("- UNKNOWN: not read, so a branch below can be there and read as gone: supervisor garden supervisor(merged) garden(merged)"));
  assert.deepEqual([state.alarms.at, state.alarms.value.length, state.alarms.unknown.cause], [NOW.toISOString(), 1, "supervisor: no answer in 20 seconds; garden: no answer in 20 seconds"]);
  assert.deepEqual([state.deployments.garden.at, state.deployments.garden.value.live], [NOW.toISOString(), "1234567890"]);
});

test("a read that fails with no earlier file is unknown, and never none", async () => {
  const state = await read({ down: ["gh api", "gh run"] });
  assert.deepEqual(repositoriesView(state, NOW).filter((line) => line.includes("issues were")), Array(2).fill("- UNKNOWN: the issues were not read (no answer in 20 seconds). There is no earlier read."));
  assert.ok(workersView(state, names, NOW).includes("UNKNOWN: anvil was not read (no answer in 20 seconds). There is no earlier read."));
  assert.deepEqual([state.alarms.value, state.workers.anvil.value], [null, null]);
});

test("the setup of a worker is unknown when the product was not fetched", async () => {
  const state = await read({ parts: ["workers"], down: ["git fetch"] });
  assert.match(workersView(state, names, NOW)[1], /^anvil {4}unknown {8}ab1 /);
});

test("a read of one part keeps the other parts, and drops a worker that left the pool", async () => {
  const before = await read();
  before.workers.dusk = before.workers.anvil;
  const state = await read({ parts: ["workers"], now: LATER }, before);
  assert.deepEqual(Object.keys(state.workers), names);
  assert.equal(state.workers.anvil.at, LATER.toISOString());
  assert.deepEqual([state.repositories, state.handover, state.deployments], [before.repositories, before.handover, before.deployments]);
});

test("the commands: each open one, the last ten that ended, and what the tick wrote of each", async () => {
  const { strange, list } = (await read()).commands.value;
  assert.equal(strange, 0);
  assert.deepEqual(list.map(({ id, record }) => [id, record.state]), [[COMMAND_IDS[13], "waiting"], ...COMMAND_IDS.slice(3, 13).reverse().map((id) => [id, "done"]), [COMMAND_IDS[0], "question"]]);
  assert.deepEqual(list.at(-1), { id: COMMAND_IDS[0], command: "start-set", fields: { set: "yarrow" }, record: { state: "question", at: "2027-01-05T11:30:00Z", holder: "laptop:x", text: "text 0" } });
});

test("the commands are unknown when origin was not fetched, beside the last ones", async () => {
  const before = await read();
  const { commands } = await read({ down: ["git fetch"], now: LATER }, before);
  assert.equal(commands.unknown.cause, "origin was not fetched: no answer in 20 seconds");
  assert.deepEqual([commands.at, commands.value], [NOW.toISOString(), before.commands.value]);
});

test("what the page needs to send", async () => {
  assert.deepEqual((await read()).sending.value, { github: "org/factory", skills: { run: ["board"], ask: {} }, pools: { garden: names } });
});

test("the messages of the relay are unknown without their folder, and none in a repository with no relay", () => {
  assert.throws(() => readEvents(work, true), /no events folder/);
  assert.deepEqual(readEvents(work, false), []);
});

test("a read of the board alone needs no network, and keeps the other parts with their own times", async () => {
  const before = await read();
  const run = (command, args) => (command === "git" && args[1] === here && commandAnswer(args.slice(2))) || assert.fail(`${command} ${args.join(" ")} ran`);
  const state = await read({ parts: [], run, now: LATER }, before);
  assert.deepEqual([state.board.at, state.plans.at, state.waveSets.at, state.commands.at], Array(4).fill(LATER.toISOString()));
  for (const part of ["repositories", "workers", "deployments", "handover", "alarms"]) assert.deepEqual(state[part], before[part], part);
  assert.deepEqual(boardView(state, LATER), ["- 1 board rows", "- 1 plans", "- 1 wave sets"]);
  assert.deepEqual(roadmapView(state, null), [
    "- Roadmap: all. NEXT.md has none",
    "- Board rows: 1",
    "  - AB1 [no roadmap] In flight: One",
    "- Plans: 1",
    "  - PLAN_X.md [no roadmap] 2 open, 0 done: AB1 AB2",
    "- Wave sets: 1 (WAVE_SET_Y.md)",
    "- Of another roadmap, not shown: rows 0; plans 0; wave sets 0",
    "- Plans with no roadmap: PLAN_X.md",
  ]);
  assert.deepEqual(roadmapView({ ...state, plans: { unknown: { cause: "refused" } } }, null), ["- UNKNOWN: the plans could not be read (refused)."]);
});

test("the file: written whole, read back, and absent before the first read", () => {
  const file = join(work, "out/state.json");
  assert.equal(readFile(file), null);
  writeFile(file, { a: 1 });
  assert.deepEqual(readFile(file), { a: 1 });
  writeFileSync(file, "{");
  assert.throws(() => readFile(file), /was not read/);
});

test("bin/state prints one roadmap, and stops at a name that NEXT.md does not have and at another view", { skip: !existsSync(join(HERE, "NEXT.md")) && "there is no NEXT.md" }, () => {
  const run = (...args) => spawnSync(process.execPath, [join(HERE, "bin/state"), ...args, "--out", join(work, "program.json")], { encoding: "utf8" });
  const all = run("board", "--roadmap", "all");
  assert.deepEqual([all.status, all.stdout.split("\n")[0].slice(0, 15)], [0, "- Roadmap: all."], all.stderr);
  for (const cached of [[], ["--cached"]]) {
    const { status, stderr } = run("board", "--roadmap", "no-such-roadmap", ...cached);
    assert.equal(status, 2);
    assert.match(stderr, /^bin\/state: NEXT\.md has no roadmap "no-such-roadmap"/m);
  }
  assert.match(run("handover", "--roadmap", "all").stderr, /--roadmap is for bin\/state board/);
});
