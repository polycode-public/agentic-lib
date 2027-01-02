// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The gates of a merge, for each pull request, by GitHub's REST API, because a cloud session gets a 403 from GraphQL. This is
// their one master: bin/merge reads them for the skills auto-merge and watch, and a part can add gates of its own. Each
// gate answers pass, wait (a later read can pass), stop (something must change) or question (this place cannot read it, so a
// person decides). A gate that was not read is a question, and never a pass.

import { getAll, graphql, repositoryField } from "./github.mjs";

const PAGE = 100;
// The states of a run that has not ended: https://docs.github.com/en/rest/actions/workflow-runs
const GOING = ["requested", "queued", "pending", "waiting", "in_progress"];
const NEW_SECONDS = 120;

const get = async (run, path) => JSON.parse(await run("gh", ["api", path], { seconds: 40 }));
const send = async (run, method, path, body) => JSON.parse(await run("gh", ["api", "-X", method, path, "--input", "-"], { seconds: 60, input: JSON.stringify(body) }));

// A list of one page. A full page can hide a next one, so it counts as not read.
function whole(list, what) {
  if (list.length >= PAGE) throw new Error(`GitHub has more ${what} than one read gives`);
  return list;
}

export async function pullOf(run, github, branch) {
  const [owner] = github.split("/");
  const pulls = whole(await get(run, `repos/${github}/pulls?state=all&per_page=${PAGE}&head=${owner}:${branch}`), "pull requests");
  const newest = pulls.sort((a, b) => b.number - a.number)[0];
  return newest ? { number: newest.number, state: newest.merged_at ? "merged" : newest.state, url: newest.html_url } : null;
}

// A pull request that a person closed stays closed: only a branch with none gets one.
export async function openOnce(run, github, { branch, title, body, draft = false }) {
  const found = await pullOf(run, github, branch);
  if (found) return { ...found, opened: false };
  const { number, html_url: url } = await send(run, "POST", `repos/${github}/pulls`, { title, head: branch, base: "main", body, draft });
  return { number, state: "open", url, opened: true };
}

export const pass = (text) => ({ state: "pass", text });
export const wait = (text) => ({ state: "wait", text });
export const stop = (text) => ({ state: "stop", text });
export const question = (text) => ({ state: "question", text });

// The latest verdict of each reviewer. A comment changes no earlier verdict. Nobody can say whether two reviews of deleted
// accounts are of one person, so each of them stands for itself.
export function reviewGate(reviews) {
  const latest = {};
  for (const { id, user, state } of reviews) if (state !== "COMMENTED" && state !== "PENDING") latest[user?.login ?? `a deleted account (review ${id})`] = state;
  const against = Object.keys(latest).filter((login) => latest[login] === "CHANGES_REQUESTED");
  return against.length ? stop(`${against.join(", ")} asked for changes`) : pass("nobody asks for changes");
}

// The threads of the comments on lines, as { resolved, path, comment_ids }. GitHub's REST has no field for a resolved thread.
// The proxy of a cloud session answers them by a route of its own, which GitHub itself does not have. Every other place has
// GraphQL, which that proxy refuses. So each place has one way, and where none answers, the gate is a question.
async function readThreads(run, github, number) {
  let first;
  try {
    const answer = await get(run, `repos/${github}/pulls/${number}/ccr/review_threads`);
    return Array.isArray(answer) ? answer : answer.threads;
  } catch (error) {
    first = error.message;
  }
  try {
    const { data } = await graphql(run, [`${repositoryField("r", github)} { pullRequest(number: ${Number(number)}) { reviewThreads(first: ${PAGE}) { nodes { isResolved path comments(first: ${PAGE}) { nodes { databaseId } } } } } }`]);
    return data.r.pullRequest.reviewThreads.nodes.map(({ isResolved, path, comments }) => ({ resolved: isResolved, path, comment_ids: comments.nodes.map(({ databaseId }) => databaseId) }));
  } catch (error) {
    throw new Error(`no way to read the threads answered (${first}; ${error.message})`);
  }
}

// A comment that is in no thread means that the threads were not all read.
export function threadGate(comments, threads) {
  if (comments.length === 0) return pass("no review thread");
  const read = new Set(threads.flatMap((thread) => thread.comment_ids));
  if (comments.some(({ id }) => !read.has(id))) return question("a review comment is in no thread that was read");
  const open = threads.filter(({ resolved }) => resolved !== true);
  return open.length ? stop(`${open.length} review threads are not resolved: ${open.map(({ path }) => path).join(", ")}`) : pass(`${threads.length} review threads, all resolved`);
}

export function mergeableGate({ draft, mergeable, mergeable_state: state }) {
  if (draft) return stop("it is a draft");
  if (mergeable === false || state === "dirty") return stop("it conflicts with main");
  if (state === "behind") return stop("it is behind main, and a rule of main asks for a branch that is up to date");
  if (mergeable === null || state === "unknown") return wait("GitHub is working out whether it merges");
  return state === "clean" ? pass("it merges cleanly") : wait(`GitHub calls it ${state}`);
}

// The newest run of each workflow and event that a push or a pull request started on this head, for this branch. Another branch
// at the same commit has runs of its own, and a green one there says nothing of a red or an absent one here.
export function runGate(runs, branch) {
  const newest = new Map();
  for (const run of runs.filter(({ event, head_branch: from }) => (event === "push" || event === "pull_request") && from === branch)) {
    const key = `${run.workflow_id} ${run.event}`;
    if (!newest.has(key) || run.id > newest.get(key).id) newest.set(key, run);
  }
  const all = [...newest.values()];
  if (all.length === 0) return wait("the head has no run yet");
  const going = all.filter(({ status }) => status !== "completed");
  if (going.length) return wait(`still running: ${going.map(({ name }) => name).join(", ")}`);
  const bad = all.filter(({ conclusion }) => conclusion !== "success");
  return bad.length ? stop(bad.map(({ name, conclusion }) => `${name} ended with ${conclusion}`).join(", ")) : pass(`${all.map(({ name, event }) => `${name} (${event})`).join(", ")} passed`);
}

// Two open pull requests can hold the same commits, when one branch was made from the other. A merge of the upper one brings the
// lower one to main with none of its gates read, and GitHub then calls the lower one merged. So the one whose head the other
// holds goes first. When each has more than the other, the older one goes first. `mine` and each of `others` is { number, head, commits }.
export function orderGate(mine, others) {
  const goesFirst = (other) => {
    if (!other.commits.some((sha) => mine.commits.includes(sha))) return false;
    const [holds, isHeld] = [mine.commits.includes(other.head), other.commits.includes(mine.head)];
    return holds === isHeld ? other.number < mine.number : holds;
  };
  const before = others.filter(goesFirst).map(({ number }) => `#${number}`);
  return before.length ? stop(`it holds commits of ${before.join(", ")}, which is open. That one merges first, or a person closes it`) : pass(others.length ? "no other open pull request goes first" : "no other pull request is open");
}

// GitHub gives the first 250 commits of a pull request and no more: https://docs.github.com/en/rest/pulls/pulls
const MOST_COMMITS = 250;
async function commitsOf(run, github, { number, head }) {
  const commits = (await getAll(run, `repos/${github}/pulls/${number}/commits`)).map(({ sha }) => sha);
  if (commits.length >= MOST_COMMITS) throw new Error(`GitHub does not give each commit of #${number}`);
  return { number, head, commits };
}

// The checks that main needs, as { context, app }: those of its rulesets, and those of a branch protection, which GitHub lists in
// another place. `app` is the one app that may report the check, or null for any.
export function neededOf(rules, branch) {
  const { contexts = [], checks = [] } = branch.protection?.required_status_checks ?? {};
  const named = [
    ...rules.filter(({ type }) => type === "required_status_checks").flatMap(({ parameters }) => parameters.required_status_checks.map(({ context, integration_id: app }) => ({ context, app: app ?? null }))),
    ...checks.map(({ context, app_id: app }) => ({ context, app: app > 0 ? app : null })),
    ...contexts.filter((context) => !checks.some((check) => check.context === context)).map((context) => ({ context, app: null })),
  ];
  return [...new Map(named.map((one) => [`${one.app} ${one.context}`, one])).values()];
}

// A tool can report by a check or by the older commit status. GitHub needs both to pass when both have the name:
// https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/collaborating-on-repositories-with-code-quality-features/troubleshooting-required-status-checks
const asCheck = ({ state }) => (state === "pending" ? { status: "in_progress" } : { status: "completed", conclusion: state });

export function requiredGate(needed, checks, statuses = []) {
  const newest = [...checks].sort((a, b) => b.id - a.id);
  const answers = needed.flatMap(({ context, app }) => {
    const check = newest.find((one) => one.name === context && (app === null || one.app?.id === app));
    // A status does not say which app wrote it, so it cannot stand for a check that main wants from one app.
    const status = statuses.find((one) => one.context === context);
    return [...(check || !status || app !== null ? [{ context, check }] : []), ...(status ? [{ context, check: asCheck(status) }] : [])];
  });
  const missing = answers.filter(({ check }) => check?.status !== "completed");
  if (missing.length) return wait(`main needs ${missing.map(({ context }) => context).join(", ")}`);
  const bad = answers.filter(({ check }) => !["success", "skipped", "neutral"].includes(check.conclusion));
  return bad.length ? stop(`${bad.map(({ context }) => context).join(", ")} did not pass, and main needs it`) : pass(needed.length ? `main's checks passed: ${needed.map(({ context }) => context).join(", ")}` : "main names no check");
}

// The gates that each pull request has, as { <gate>: read }. `head` is the commit that is to merge.
export function pullGates(run, github, { number, head, branch }) {
  const at = `repos/${github}`;
  return {
    async "head and merge"() {
      const pull = await get(run, `${at}/pulls/${number}`);
      if (pull.state !== "open") return stop(`it is ${pull.merged ? "merged" : "closed"}`);
      if (pull.base.ref !== "main") return stop(`it goes to ${pull.base.ref}, and these gates are for main`);
      return pull.head.sha === head ? mergeableGate(pull) : wait(`its head is ${pull.head.sha.slice(0, 9)}, and the branch is at ${head.slice(0, 9)}`);
    },
    "reviews": async () => reviewGate(whole(await get(run, `${at}/pulls/${number}/reviews?per_page=${PAGE}`), "reviews")),
    async "threads"() {
      const comments = whole(await get(run, `${at}/pulls/${number}/comments?per_page=${PAGE}`), "review comments");
      return threadGate(comments, comments.length === 0 ? [] : await readThreads(run, github, number));
    },
    "runs": async () => runGate(whole((await get(run, `${at}/actions/runs?head_sha=${head}&per_page=${PAGE}`)).workflow_runs, "runs"), branch),
    async "required checks"() {
      const rules = whole(await get(run, `${at}/rules/branches/main?per_page=${PAGE}`), "rules");
      const needed = neededOf(rules, await get(run, `${at}/branches/main`));
      if (needed.length === 0) return requiredGate([], []);
      const [{ check_runs: checks }, { statuses }] = await Promise.all([get(run, `${at}/commits/${head}/check-runs?per_page=${PAGE}`), get(run, `${at}/commits/${head}/status?per_page=${PAGE}`)]);
      return requiredGate(needed, whole(checks, "checks"), whole(statuses, "statuses"));
    },
    async "other pull requests"() {
      const others = (await getAll(run, `${at}/pulls?state=open`)).filter((pull) => pull.number !== Number(number)).map((pull) => ({ number: pull.number, head: pull.head.sha }));
      if (others.length === 0) return orderGate({}, []);
      const [mine, ...rest] = await Promise.all([{ number: Number(number), head }, ...others].map((pull) => commitsOf(run, github, pull)));
      return orderGate(mine, rest);
    },
    async "main is quiet"() {
      // Each state has a read of its own: a long deploy can be older than a page of runs that have ended.
      const read = await Promise.all(GOING.map((status) => get(run, `${at}/actions/runs?branch=main&status=${status}&per_page=30`)));
      const going = read.flatMap((answer) => answer.workflow_runs).filter(({ status }) => status !== "completed");
      if (going.length) return wait(`on main: ${[...new Set(going.map((one) => one.name))].join(", ")}`);
      // GitHub needs some time to make the runs of a new commit. A commit that starts none is quiet after that time.
      const { sha, commit } = await get(run, `${at}/commits/main`);
      const age = Math.round((Date.now() - Date.parse(commit.committer.date)) / 1000);
      if (age >= NEW_SECONDS) return pass("nothing runs on main");
      const { workflow_runs: own } = await get(run, `${at}/actions/runs?branch=main&head_sha=${sha}&per_page=1`);
      return own.length ? pass("nothing runs on main") : wait(`main moved ${age} seconds ago, and its runs are not there yet`);
    },
  };
}

// Whether the branch of a pull request is where its head is. A commit that GitHub did not take into the pull request yet
// would be left behind.
export async function tipGate(run, github, { branch, from, head }) {
  if (from !== github) return question(`its branch is in ${from ?? "a repository that is gone"}, and not in ${github}`);
  const { object } = await get(run, `repos/${github}/git/ref/heads/${branch.split("/").map(encodeURIComponent).join("/")}`);
  return object.sha === head ? pass(`${branch} is at ${head.slice(0, 9)}`) : wait(`${branch} is at ${object.sha.slice(0, 9)}, and the head of the pull request is ${head.slice(0, 9)}`);
}

export const ownGate = ({ name, own_merge_gate: own }) => (own === "yes" ? question(`the merge gate of ${name} does not run here`) : pass("none"));

// Reads each gate of { <gate>: read }: [{ gate, state, text }].
export const readAll = (readers) =>
  Promise.all(
    Object.entries(readers).map(async ([gate, read]) => {
      try {
        return { gate, ...(await read()) };
      } catch (error) {
        return { gate, ...question(`it was not read: ${error.message}`) };
      }
    }),
  );

export const linesOf = (gates) => gates.map(({ gate, state, text }) => `  ${state.padEnd(8)} ${gate}: ${text}`).join("\n");

// The answer of all gates: the worst of them decides.
export const answerOf = (gates) => ["stop", "question", "wait"].find((state) => gates.some((gate) => gate.state === state)) ?? "pass";

// Merges the head that the gates read, and no other: GitHub refuses the call when the head moved. The proof names the
// commit, because a repository can delete the branch of a merged pull request.
export async function mergePull(run, github, { number, head }) {
  const { sha } = await send(run, "PUT", `repos/${github}/pulls/${number}/merge`, { merge_method: "merge", sha: head });
  const { merged } = await get(run, `repos/${github}/pulls/${number}`);
  const { ahead_by: left } = await get(run, `repos/${github}/compare/main...${head}`);
  if (!merged || left !== 0) throw new Error(`GitHub answered the merge with ${sha}, and then: merged ${merged}, ${left} commits left behind`);
  return sha;
}
