// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The program bin/lane, which describes its use.

import { existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { HERE, readRepositories } from "../repositories.mjs";
import { ALLOWED, show } from "../state/commands.mjs";
import { proveGuard } from "../state/guard.mjs";
import { approvalOf, claimLane, fetchAll, isPosted, landLanes, landingRefusal, nextSteps, readCloudSets, readLanes, startLane, tipOfBranch } from "../state/lanes.mjs";
import { answerOf, linesOf, mergePull, pullOf } from "../state/merge.mjs";
import { makeRun } from "../state/run.mjs";
import { openPull, readSetGates } from "../state/set-gates.mjs";
import { fetchTickAndMain, gitAt, holdsLock } from "../state/tick.mjs";

const USAGE = "usage: bin/lane state | start <set> <task> --model <id> | claim --model <id> | land <set> <repository> --why '<task>: <words>' ... --model <id> | open <set> <repository> | wait <set> <repository> [--minutes <1 to 9>] | merge <set> <repository>  [--holder <name>]";
const end = (code, message) => {
  (code === 0 ? console.log : console.error)(code === 0 ? message : `bin/lane: ${message}`);
  process.exit(code);
};

let options;
try {
  options = parseArgs({ allowPositionals: true, options: { why: { type: "string", multiple: true, default: [] }, model: { type: "string" }, holder: { type: "string" }, minutes: { type: "string", default: "8" } } });
} catch (error) {
  end(2, error.message);
}
const { values, positionals } = options;
const [verb, set, what, ...rest] = positionals;
const alone = ["state", "claim"].includes(verb);
if (rest.length || (!alone && !["start", "land", "open", "wait", "merge"].includes(verb)) || (alone ? set : !set || !what)) end(2, USAGE);
if (["start", "claim", "land"].includes(verb) && !/^claude-[a-z0-9.-]+(\[1m\])?$/.test(values.model ?? "")) end(2, "--model <the exact model id of this session> is missing");
const minutes = Number(values.minutes);
if (!Number.isInteger(minutes) || minutes < 1 || minutes > 9) end(2, USAGE);
const reasons = {};
for (const text of values.why) {
  const [, task, words] = text.match(/^([A-Z]+[0-9]+[a-z]?): *(\S[\s\S]*)$/) ?? end(2, `--why has another form than "<task>: <words>": ${text}`);
  reasons[task] = words;
}

const { CLAUDE_CODE_REMOTE_SESSION_ID: cloud, CLAUDE_CODE_SESSION_ID: local } = process.env;
const holder = values.holder ?? (cloud || local ? `${cloud ? "cloud" : "laptop"}:${cloud || local}` : null);
const by = { model: values.model, session: cloud?.replace(/^cse_/, "session_") };

const run = makeRun();
const repositories = readRepositories();
const supervisor = gitAt(run, HERE);

const needLock = async () => {
  if (!(await holdsLock(supervisor, { holder, now: new Date() }))) end(3, `${holder} does not have the lock: run bin/tick lock first`);
};
async function approved(cloudSet) {
  const { people } = JSON.parse(await show(supervisor, ALLOWED));
  return approvalOf(supervisor, run, { github: repositories.supervisor.github, people, cloudSet });
}
async function needApproval(cloudSet) {
  const approval = await approved(cloudSet);
  if (approval.reason) end(3, `${cloudSet.set} is not approved: ${approval.reason}`);
  return approval;
}
async function findSet() {
  await fetchTickAndMain(supervisor);
  return (await readCloudSets(supervisor)).find((one) => one.set === set) ?? end(3, `no document of a wave set ${set} has a task message under "## Briefs"`);
}
const hasClone = (name) => Object.hasOwn(repositories, name) && existsSync(repositories[name].path);
async function readProduct(cloudSet, name) {
  if (!hasClone(name)) end(3, `this session has no clone of ${name}${repositories[name] ? `: the cloud task needs ${repositories[name].github} as a source` : ""}`);
  const repository = repositories[name];
  const git = gitAt(run, repository.path);
  await fetchAll(git);
  return { repository, git, ...(await readLanes(supervisor, git, cloudSet, name, new Date())) };
}
async function readPull() {
  const cloudSet = await findSet();
  const { repository, git, lanes, strange } = await readProduct(cloudSet, what);
  const pull = (await pullOf(run, repository.github, cloudSet.branch)) ?? end(3, `stop: ${set} has no pull request in ${what}`);
  if (pull.state === "merged") end(0, `pull request ${pull.number} was merged before: ${pull.url}`);
  const head = (await tipOfBranch(git, cloudSet.branch)) ?? end(3, `stop: ${what} has no branch ${cloudSet.branch}`);
  const gates = await readSetGates(run, { cloudSet, repository, number: pull.number, head, lanes, strange, approval: await approved(cloudSet) });
  return { gates, answer: answerOf(gates), pull, head, repository };
}

const VERBS = {
  async state() {
    await fetchTickAndMain(supervisor);
    const next = [];
    for (const cloudSet of await readCloudSets(supervisor)) {
      const approval = await approved(cloudSet);
      const { reason, id } = approval;
      console.log(`${cloudSet.set}: ${reason ? `not approved, ${reason}` : `approved by ${id}`}`);
      for (const name of new Set(cloudSet.briefs.map(({ repository }) => repository))) {
        if (!hasClone(name)) {
          console.log(`  ${name}: not read, this session has no clone of it`);
          continue;
        }
        const product = await readProduct(cloudSet, name);
        const pull = await pullOf(run, product.repository.github, cloudSet.branch);
        for (const { task, state, branch, tip } of product.lanes) console.log(`  ${name} ${task}: ${state}${tip ? ` (${branch} at ${tip.slice(0, 9)})` : ""}`);
        if (pull) console.log(`  ${name} pull request ${pull.number}: ${pull.state}, ${pull.url}`);
        if (!reason) next.push(...nextSteps(cloudSet, name, product, pull, approval));
      }
    }
    end(0, next.length ? `next:\n${next.map((line) => `  ${line}`).join("\n")}` : "no lane to move");
  },
  async start() {
    await needLock();
    for (let attempt = 1; ; attempt++) {
      const cloudSet = await findSet();
      const { id, changed } = await needApproval(cloudSet);
      if (changed.includes(what)) end(3, `the task message of ${what} is not the one that ${id} approved: the set needs a new start-set`);
      const brief = cloudSet.briefs.find(({ task }) => task === what) ?? end(3, `${set} has no task message for ${what}`);
      const { lanes } = await readProduct(cloudSet, brief.repository);
      // A lane that started has its file on main, its branch, or both behind it. A second file would start a second worker.
      const { state } = lanes.find(({ task }) => task === what);
      if (state !== "new" && !(await isPosted(supervisor, set, brief))) end(3, `${what} is ${state}, so no second worker starts`);
      const before = lanes.find(({ branch }) => branch === brief.base);
      if (before && !["done", "landed"].includes(before.state)) end(3, `${what} is built on ${before.task}, and that is ${before.state}`);
      try {
        const { started, file } = await startLane(run, supervisor, { path: HERE, set, brief, by });
        end(0, started ? `${file} is on main, and its push starts a worker` : `${file} was on main before, so no second worker starts`);
      } catch (error) {
        // Another push can move main between the read and the push.
        if (attempt === 3) throw error;
      }
    }
  },
  async claim() {
    await fetchTickAndMain(supervisor);
    const sets = await readCloudSets(supervisor);
    const refusalOfTask = async (name, { task, text }) => {
      const cloudSet = sets.find((one) => one.set === name);
      if (!cloudSet?.briefs.some((brief) => brief.text === text)) return `no document of a wave set ${name} has this message`;
      const { reason, changed, id } = await approved(cloudSet);
      return reason ?? (changed.includes(task) ? `its message is not the one that ${id} approved` : null);
    };
    const { path, branch, text } = (await claimLane(run, supervisor, repositories, { here: HERE, now: new Date(), by, refusalOfTask })) ?? end(3, "no task file waits for a worker");
    end(0, `folder: ${path}\nbranch: ${branch}\n\n${text}`);
  },
  async land() {
    await needLock();
    const cloudSet = await findSet();
    const { person } = await needApproval(cloudSet);
    const { repository, git, lanes, strange } = await readProduct(cloudSet, what);
    const refusal = landingRefusal(cloudSet, what, { lanes, strange });
    if (refusal) end(3, refusal);
    const { head, commits } = await landLanes(run, git, { path: repository.path, cloudSet, lanes, reasons, by, person });
    end(0, `${cloudSet.branch} is at ${head}, with ${commits.length} new commits. Each file of each lane is the same there`);
  },
  async open() {
    await needLock();
    const cloudSet = await findSet();
    await needApproval(cloudSet);
    const { repository, lanes, strange } = await readProduct(cloudSet, what);
    const refusal = landingRefusal(cloudSet, what, { lanes, strange }) ?? (lanes.every(({ state }) => state === "landed") ? null : "a lane has not landed");
    if (refusal) end(3, refusal);
    const { number, url, state, opened } = await openPull(run, repository.github, { set, branch: cloudSet.branch, lanes, by });
    end(0, `pull request ${number} is ${opened ? "open now" : `${state} already`}: ${url}`);
  },
  async wait() {
    const until = Date.now() + minutes * 60000;
    for (;;) {
      const { gates, answer } = await readPull();
      if (answer !== "wait" || Date.now() > until) end(answer === "pass" ? 0 : 3, `${answer}\n${linesOf(gates)}`);
      await sleep(20000);
    }
  },
  async merge() {
    await needLock();
    await proveGuard(run);
    const { gates, answer, pull, head, repository } = await readPull();
    if (answer !== "pass") end(3, `${answer}\n${linesOf(gates)}`);
    const sha = await mergePull(run, repository.github, { number: pull.number, head });
    end(0, `merged pull request ${pull.number} as ${sha}\n${linesOf(gates)}`);
  },
};

try {
  await VERBS[verb]();
} catch (error) {
  end(1, `${verb}: ${error.message}`);
}
