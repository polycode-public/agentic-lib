// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The lanes of a wave set that runs in the cloud. The set's document holds the task message of each task. A tick
// commits one as a file under tasks/, and that push starts a worker. The worker answers with a branch of the product,
// and a tick puts every answer on the set's branch, one commit for each task. In a repository that stands alone the
// product is this repository, so the task files, the lanes and the set's branch are in one place.

import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseWaveSet } from "./board.mjs";
import { sameContent } from "./checkout.mjs";
import { parseCommand } from "./command-list.mjs";
import { commitsOf, listCommandFiles, refusalOf, shapeRefusal, show } from "./commands.mjs";
import { pushCommit } from "./guard.mjs";
import { isFromForm, makePushes } from "./pushes.mjs";
import { MAIN, readResults } from "./tick.mjs";
import { parseReport } from "./workers.mjs";

const REMOTE = "refs/remotes/origin/";
const PARTS = ["task", "repository", "base", "brief", "gates", "report"];
const STALE_MINUTES = 60;
const OLDEST_CLAIM_MINUTES = 24 * 60;
// GitHub starts no push run and no pull request run for a head commit that holds one of these.
const SKIPS = /\[(skip ci|ci skip|no ci|skip actions|actions skip)\]|^skip-checks:/im;

// Nobody rewrites a pushed branch. So when a landing was wrong, the line "Landing number: 2" of the document gives the next
// one a branch and a pull request of its own.
export const setBranch = (set, landing = 1) => `claude/${set}-set${landing > 1 ? `-${landing}` : ""}`;
export const laneBranch = (set, key) => `claude/${set}-${key}`;
export const taskFile = (set, key) => `tasks/${set}-${key}.md`;

// One task message: { task, key, repository, base, text }. `wrong` says what it lacks.
export function readBrief(text) {
  const value = (name) => text.match(new RegExp(`^${name}: *(.*)$`, "m"))?.[1].trim() ?? "";
  const brief = { task: value("task"), key: value("task").toLowerCase(), repository: value("repository"), base: value("base"), text };
  const missing = PARTS.filter((name) => !new RegExp(`^${name}:`, "m").test(text));
  if (missing.length) return { ...brief, wrong: `it has no line ${missing.join(", ")}` };
  if (!/^[A-Z]{1,6}[0-9]+[a-z]?$/.test(brief.task)) return { ...brief, wrong: "its task is no label" };
  if (!/^[\w][\w./-]*$/.test(brief.base) || brief.base.includes("..")) return { ...brief, wrong: "its base is no name of a branch" };
  return brief;
}

// The document of a set: its waves, its task messages (each a fenced block under "## Briefs" that starts with `task:`)
// and the repositories of its line "Merge in the cloud: <repository>".
export function parseCloudSet(set, file, text) {
  const briefs = [...(text.split(/^## Briefs$/m)[1] ?? "").matchAll(/^```\w*\n(task:[\s\S]*?\n)```$/gm)].map(([, block]) => readBrief(block));
  const merges = text.match(/^Merge in the cloud: ([a-z, ]+)\.?$/m)?.[1].split(/[, ]+/).filter(Boolean) ?? [];
  const landing = Number(text.match(/^Landing number: ([1-9])$/m)?.[1] ?? 1);
  return { set, file, ...parseWaveSet(file, text), briefs, merges, branch: setBranch(set, landing) };
}

export async function readCloudSets(git) {
  const names = (await git(["ls-tree", "--name-only", "-z", MAIN])).split("\0").filter((name) => /^WAVE_SET_[A-Z]+\.md$/.test(name));
  const sets = await Promise.all(names.map(async (name) => parseCloudSet(name.slice(9, -3).toLowerCase(), name, await show(git, name))));
  return sets.filter(({ briefs }) => briefs.length);
}

// The approval of a set: the newest of its commands start-set and hold-set. Answers { id, person, fromForm, merges,
// changed }, or { reason } when nothing approves it. `merges` is what the document allowed at that commit and allows now, and
// `changed` the tasks whose message is another one since. The newest command is the one that came last to main, because the
// time in a file's name is the clock of a phone. A session pushes with the account of its person, so a merge rests on a
// command that GitHub's form made.
export async function approvalOf(git, run, { github, people, cloudSet }) {
  const about = [];
  for (const file of (await listCommandFiles(git)).files) {
    if (shapeRefusal(file)) continue;
    const { command, fields } = parseCommand(await show(git, file.path));
    if (!["start-set", "hold-set"].includes(command) || fields.set !== cloudSet.set) continue;
    const commit = (await commitsOf(git, file.path)).at(-1);
    about.push({ ...file, command, commit, place: Number(await git(["rev-list", "--count", commit])) });
  }
  const newest = about.sort((a, b) => b.place - a.place)[0];
  if (!newest) return { reason: "no command start-set names it" };
  if (newest.command === "hold-set") return { reason: `the command ${newest.id} holds it` };
  if (/.*\b(approved|held)\b/is.exec(cloudSet.status ?? "")?.[1].toLowerCase() === "held") return { reason: "its Status says held" };
  const { state } = (await readResults(git))[newest.id] ?? {};
  if (!["started", "done"].includes(state)) return { reason: `the command ${newest.id} is ${state ?? "not read yet"}` };
  const refusal = await refusalOf(git, run, { github, people, pushes: makePushes(run, github) }, newest);
  if (refusal) return { reason: `the command ${newest.id}: ${refusal}` };
  const then = parseCloudSet(cloudSet.set, cloudSet.file, await git(["cat-file", "blob", `${newest.commit}:${cloudSet.file}`]).catch(() => ""));
  const changed = cloudSet.briefs.filter(({ text }) => !then.briefs.some((brief) => brief.text === text)).map(({ task }) => task);
  const [name, email] = (await git(["log", "-1", "--format=%an%x00%ae", newest.commit])).trim().split("\0");
  return { id: newest.id, person: { name, email }, fromForm: await isFromForm(run, github, newest.commit), merges: cloudSet.merges.filter((name) => then.merges.includes(name)), changed };
}

export async function fetchAll(git) {
  const shallow = (await git(["rev-parse", "--is-shallow-repository"])).trim() === "true";
  await git(["fetch", "-q", "--prune", "--no-tags", "--no-write-fetch-head", "--no-auto-maintenance", ...(shallow ? ["--unshallow"] : []), "origin", `+refs/heads/*:${REMOTE}*`], { seconds: 120 });
}

export const tipOfBranch = async (git, branch) => (await git(["for-each-ref", "--format=%(objectname)", `${REMOTE}${branch}`])).trim() || null;

// The tree of a lane at `tip` on `parent`, and the commit where the lane left its base. It throws on a conflict.
async function joinLane(git, { base, tip }, parent) {
  const bases = [MAIN, ...(base === "main" || !(await tipOfBranch(git, base)) ? [] : [`${REMOTE}${base}`])];
  const fork = (await git(["merge-base", tip, ...bases])).trim();
  const tree = (await git(["merge-tree", "--write-tree", "--no-messages", `--merge-base=${fork}`, parent, tip])).trim();
  return { fork, tree };
}

// What is on the set's branch: { <branch of a lane>: <the tip that landed> }, and how many of its commits are no landing. Anyone who can
// push can write the line of a landing, so a commit counts when it holds what its lane gives on its parent, and nothing else.
const FROM = /^From (claude\/\S+) at ([0-9a-f]{40})\.$/m;
export async function landedOn(git, branchOfSet, briefs, set) {
  if (!(await tipOfBranch(git, branchOfSet))) return { landed: {}, strange: 0 };
  const commits = (await git(["log", "-z", "--format=%H%n%T%n%P%n%B", `${MAIN}..${REMOTE}${branchOfSet}`])).split("\0").filter((text) => text.trim());
  const landed = {};
  let strange = 0;
  for (const text of commits) {
    const [, tree, parents, ...body] = text.replace(/^\n/, "").split("\n");
    const [, branch, tip] = body.join("\n").match(FROM) ?? [];
    const brief = briefs.find(({ key }) => laneBranch(set, key) === branch);
    const isLanding = brief && !landed[branch] && !parents.includes(" ") && (await joinLane(git, { ...brief, tip }, parents).catch(() => null))?.tree === tree;
    if (isLanding) landed[branch] = tip;
    else strange++;
  }
  return { landed, strange };
}

const minutesSince = (time, now) => Math.floor((now - new Date(time)) / 60000);

// The state of each task message of one repository: new, busy, stale, wip, not-done, done, landed or moved.
export async function readLanes(supervisor, product, cloudSet, repository, now) {
  const briefs = cloudSet.briefs.filter((one) => one.repository === repository);
  const { landed, strange } = await landedOn(product, cloudSet.branch, briefs, cloudSet.set);
  const lanes = [];
  for (const brief of briefs) {
    const branch = laneBranch(cloudSet.set, brief.key);
    const tip = await tipOfBranch(product, branch);
    // Anyone whose pull request is merged can put other words at this path. So the file counts from the push that brought these ones,
    // also when it is gone again.
    const message = (await supervisor(["hash-object", "-w", "--stdin"], { input: brief.text })).trim();
    const posted = (await supervisor(["log", "-1", "--format=%cI", `--find-object=${message}`, MAIN, "--", taskFile(cloudSet.set, brief.key)])).trim();
    const lane = { ...brief, branch, tip };
    if (landed[branch]) lanes.push({ ...lane, state: landed[branch] === tip ? "landed" : "moved" });
    else if (!tip) lanes.push({ ...lane, state: !posted ? "new" : minutesSince(posted, now) >= STALE_MINUTES ? "stale" : "busy" });
    else {
      const [time, ...body] = (await product(["log", "-1", "--format=%cI%n%B", tip])).split("\n");
      const { status, questions } = parseReport(body.join("\n"));
      lanes.push({ ...lane, questions, state: status === "wip" && minutesSince(time, now) >= STALE_MINUTES ? "stale" : status === "none" ? "busy" : status });
    }
  }
  return { lanes, strange };
}

// `git commit-tree` signs only when it is told to, and reads no commit.gpgsign. `person` is the author, when that is not
// the session.
async function commitTree(git, tree, parent, message, person) {
  const signs = (await git(["config", "--type=bool", "--default=false", "--get", "commit.gpgsign"])).trim() === "true";
  return (await git(["commit-tree", ...(signs ? ["-S"] : []), tree, "-p", parent, "-F", "-"], { input: message, env: person ? { GIT_AUTHOR_NAME: person.name, GIT_AUTHOR_EMAIL: person.email } : {} })).trim();
}

const trailers = ({ model, session }) => ["Co-Authored-By: Claude <noreply@anthropic.com>", `Claude-Model: ${model}`, ...(session ? [`Claude-Session: https://claude.ai/code/${session}`] : [])].join("\n");

// Whether the task file with the words of this message is on main now. Other words at its place are no start, and the next one replaces them.
export async function isPosted(supervisor, set, { key, text }) {
  const message = (await supervisor(["hash-object", "--stdin"], { input: text })).trim();
  return (await supervisor(["ls-tree", "--format=%(objectname)", MAIN, "--", taskFile(set, key)])).trim() === message;
}

// Writes the task file on main, in a push of its own, so that each push starts one worker. No workflow of GitHub reads a
// task file, and main can be the main of a product with a deploy. So the commit skips the workflows. The cloud task reads
// the push itself, and still starts.
export async function startLane(run, supervisor, { path, set, brief, by }) {
  if (brief.wrong) throw new Error(`the task message of ${brief.task}: ${brief.wrong}`);
  const file = taskFile(set, brief.key);
  const main = (await supervisor(["rev-parse", MAIN])).trim();
  if (await isPosted(supervisor, set, brief)) return { started: false, file };
  const folder = mkdtempSync(join(tmpdir(), "lane-"));
  try {
    const env = { GIT_INDEX_FILE: join(folder, "index") };
    await supervisor(["read-tree", main], { env });
    const blob = (await supervisor(["hash-object", "-w", "--stdin"], { input: brief.text })).trim();
    await supervisor(["update-index", "--add", "--cacheinfo", `100644,${blob},${file}`], { env });
    const tree = (await supervisor(["write-tree"], { env })).trim();
    const commit = await commitTree(supervisor, tree, main, `${set}: ${brief.task} starts in the cloud\n\n[skip ci]\n\n${trailers(by)}\n`);
    await pushCommit(run, path, commit, "main");
    return { started: true, commit, file };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// A worker takes the oldest task file that has no branch yet, whose product has a clone here and whose message a person approved:
// `refusalOfTask(set, brief)` says why not, or null. A pull request can bring a file under tasks/ to main too. The first commit of
// the branch is the claim: of two workers that make it, GitHub takes one push and refuses the other. The checkout of this
// repository holds the board and stays on main, so a lane of this repository gets a worktree.
export async function claimLane(run, supervisor, repositories, { here, now, by, refusalOfTask }) {
  const files = (await supervisor(["ls-tree", "--name-only", "-z", MAIN, "--", "tasks/"])).split("\0").flatMap((file) => {
    const [, set, key] = file.match(/^tasks\/([a-z]+)-([a-z]+[0-9]+[a-z]?)\.md$/) ?? [];
    return set ? [{ file, set, key }] : [];
  });
  const posted = await Promise.all(files.map(async (one) => ({ ...one, at: (await supervisor(["log", "-1", "--format=%cI", MAIN, "--", one.file])).trim() })));
  for (const { file, set, key, at } of posted.sort((a, b) => new Date(a.at) - new Date(b.at))) {
    if (minutesSince(at, now) >= OLDEST_CLAIM_MINUTES) continue;
    const brief = readBrief(await show(supervisor, file));
    const repository = Object.hasOwn(repositories, brief.repository) ? repositories[brief.repository] : null;
    const leave = (reason) => console.error(`${file} is left: ${reason}`);
    // One wrong file stops no worker: a stranger can have brought it, and each worker costs money.
    if (brief.wrong || brief.key !== key || !repository) {
      leave(brief.wrong ?? (repository ? "its name is of another task" : "its repository is not in repositories.toml"));
      continue;
    }
    if (!existsSync(repository.path)) continue;
    const product = (args, options) => run("git", ["-C", repository.path, ...args], options);
    await fetchAll(product);
    const branch = laneBranch(set, key);
    if (await tipOfBranch(product, branch)) continue;
    const refusal = await refusalOfTask(set, brief);
    if (refusal) {
      leave(refusal);
      continue;
    }
    const base = await tipOfBranch(product, brief.base);
    if (!base) {
      leave(`${brief.repository} has no branch ${brief.base}`);
      continue;
    }
    const claim = await commitTree(product, `${base}^{tree}`, base, `${brief.task} starts\n\n[skip ci]\n\nCollab-Status: wip\n${trailers(by)}\n`);
    try {
      await pushCommit(run, repository.path, claim, branch);
    } catch (error) {
      await fetchAll(product);
      if (await tipOfBranch(product, branch)) continue;
      throw error;
    }
    if (brief.repository === "supervisor") {
      const path = (await run(join(here, "bin/worktree-add"), ["supervisor", `${set}-${key}`, claim], { seconds: 60 })).trim();
      return { branch, path, text: brief.text };
    }
    await product(["switch", "-q", "-c", branch, claim]);
    return { branch, path: repository.path, text: brief.text };
  }
  return null;
}

const names = (text) => text.split("\0").filter(Boolean);

// The commit of one lane on `parent`. It throws when the lane does not join cleanly, or when a file of the lane is not the
// same in the commit. Its author is the person who approved the set, because a product can take commits of known people
// alone. The trailers name Claude.
async function landOne(git, lane, parent, { why, by, person }) {
  let joined;
  try {
    joined = await joinLane(git, lane, parent);
  } catch (error) {
    throw new Error(`${lane.branch} does not join ${lane.onto}: ${names(error.stdout ?? "").length ? "a conflict" : error.message}`);
  }
  const { fork, tree } = joined;
  const changed = names(await git(["diff", "--name-only", "--no-renames", "-z", fork, lane.tip]));
  if (changed.length === 0) throw new Error(`${lane.branch} changes no file`);
  const message = `${lane.task}: ${why}\n\nFrom ${lane.branch} at ${lane.tip}.\n\n${trailers(by)}\n`;
  const commit = await commitTree(git, tree, parent, message, person);
  if (!sameContent(changed, names(await git(["diff", "--name-only", "--no-renames", "-z", lane.tip, commit])))) throw new Error(`the content proof of ${lane.branch} failed: a file of it is not the same after the landing`);
  return commit;
}

// What stops the landing of a set in one repository, or null.
export function landingRefusal(cloudSet, repository, { lanes, strange }) {
  const planned = cloudSet.waves.filter((wave) => wave.repository === repository).flatMap(({ tasks }) => tasks);
  const without = planned.filter((task) => !lanes.some((lane) => lane.task === task));
  if (without.length) return `no task message for ${without.join(", ")}`;
  if (lanes.length === 0) return `${cloudSet.set} has no lane in ${repository}`;
  const wrong = lanes.find((lane) => lane.wrong);
  if (wrong) return `the task message of ${wrong.task || "a task"}: ${wrong.wrong}`;
  if (strange) return `${cloudSet.branch} has ${strange} commits that no landing made`;
  const open = lanes.filter(({ state }) => !["done", "landed"].includes(state));
  return open.length ? open.map(({ task, state }) => `${task} is ${state}`).join(", ") : null;
}

// What a tick can do next for one repository of an approved set: commands, and what needs a person.
export function nextSteps(cloudSet, repository, product, pull, { id, changed = [] } = {}) {
  const { set } = cloudSet;
  const { lanes } = product;
  if (pull && pull.state !== "open") return pull.state === "merged" ? [] : [`question: a person closed pull request ${pull.number} of ${set}`];
  const isReady = ({ task, wrong, state, base }) => !wrong && !changed.includes(task) && state === "new" && (base === "main" || lanes.some((lane) => lane.branch === base && ["done", "landed"].includes(lane.state)));
  const steps = [
    ...lanes.filter(({ wrong }) => wrong).map(({ task, wrong }) => `question: the task message of ${task || "a task"} in ${set}: ${wrong}`),
    ...lanes.filter(({ task, state }) => state === "new" && changed.includes(task)).map(({ task }) => `question: the task message of ${task} in ${set} is not the one that ${id} approved, so it needs a new start-set`),
    ...lanes.filter(isReady).map(({ task }) => `bin/lane start ${set} ${task}`),
    ...lanes.filter(({ state }) => ["stale", "not-done", "moved"].includes(state)).map(({ task, state }) => `question: ${set} ${task} is ${state}`),
    ...lanes.flatMap(({ task, state, questions = [] }) => (state === "landed" ? [] : questions.map((text) => `question: ${set} ${task} asks: ${text}`))),
  ];
  if (landingRefusal(cloudSet, repository, product)) return steps;
  const verb = lanes.some(({ state }) => state === "done") ? "land" : pull ? "merge" : "open";
  return [...steps, `bin/lane ${verb} ${set} ${repository}`];
}

// Lands each lane in the order of the document, and pushes the set's branch once, so that the set costs one ci deployment.
export async function landLanes(run, git, { path, cloudSet, lanes, reasons, by, person }) {
  const waiting = lanes.filter(({ state }) => state === "done");
  for (const { task } of waiting) {
    if (!reasons[task]) throw new Error(`--why '${task}: <what it does and why>' is missing`);
    if (SKIPS.test(reasons[task])) throw new Error(`the words for ${task} would stop the runs of the pull request`);
  }
  let head = (await tipOfBranch(git, cloudSet.branch)) ?? (await git(["rev-parse", MAIN])).trim();
  if (waiting.length === 0) return { head, commits: [] };
  const commits = [];
  for (const lane of waiting) commits.push((head = await landOne(git, { ...lane, onto: cloudSet.branch }, head, { why: reasons[lane.task], by, person })));
  await pushCommit(run, path, head, cloudSet.branch);
  return { head, commits };
}
