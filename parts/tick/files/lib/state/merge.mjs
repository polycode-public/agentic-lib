// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The one pull request of a set, and the gates of /auto-merge, by GitHub's REST API. A cloud session gets a 403 from
// GraphQL. Each gate answers pass, wait (a later read can pass), stop (something must change) or question (this place
// cannot read it, so a person decides).

const PAGE = 100;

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
export async function openPull(run, github, { set, branch, lanes, by }) {
  const found = await pullOf(run, github, branch);
  if (found) return { ...found, opened: false };
  const list = lanes.map(({ task, branch: from }) => `- ${task}, from \`${from}\``).join("\n");
  const body = `Wave set ${set}, built and landed in the cloud. One commit for each task:\n\n${list}\n\nGenerated with [Claude Code](https://claude.com/claude-code)${by.session ? `\n\nhttps://claude.ai/code/${by.session}` : ""}\n`;
  const { number, html_url: url } = await send(run, "POST", `repos/${github}/pulls`, { title: `${set}: ${lanes.map(({ task }) => task).join(", ")}`, head: branch, base: "main", body });
  return { number, state: "open", url, opened: true };
}

const pass = (text) => ({ state: "pass", text });
const wait = (text) => ({ state: "wait", text });
const stop = (text) => ({ state: "stop", text });
const question = (text) => ({ state: "question", text });

// The latest verdict of each reviewer. A comment changes no earlier verdict.
export function reviewGate(reviews) {
  const latest = {};
  for (const { user, state } of reviews) if (state !== "COMMENTED" && state !== "PENDING") latest[user?.login ?? "a deleted account"] = state;
  const against = Object.keys(latest).filter((login) => latest[login] === "CHANGES_REQUESTED");
  return against.length ? stop(`${against.join(", ")} asked for changes`) : pass("nobody asks for changes");
}

// The threads of the comments on lines. GitHub's REST has no field for a resolved thread, and the proxy of a cloud session
// answers them by a route of its own. A comment that is in no thread means that the threads were not all read.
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
  if (mergeable === null || state === "unknown") return wait("GitHub is working out whether it merges");
  return state === "clean" ? pass("it merges cleanly") : wait(`GitHub calls it ${state}`);
}

// The newest run of each workflow and event that a push or a pull request started on this head.
export function runGate(runs) {
  const newest = new Map();
  for (const run of runs.filter(({ event }) => event === "push" || event === "pull_request")) {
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

export function requiredGate(rules, checks) {
  const needed = rules.filter(({ type }) => type === "required_status_checks").flatMap(({ parameters }) => parameters.required_status_checks.map(({ context }) => context));
  const latest = Object.fromEntries([...checks].sort((a, b) => a.id - b.id).map((check) => [check.name, check]));
  const missing = needed.filter((name) => latest[name]?.status !== "completed");
  if (missing.length) return wait(`main needs ${missing.join(", ")}`);
  const bad = needed.filter((name) => !["success", "skipped", "neutral"].includes(latest[name].conclusion));
  return bad.length ? stop(`${bad.join(", ")} did not pass, and main needs it`) : pass(needed.length ? `main's checks passed: ${needed.join(", ")}` : "main names no check");
}

// Every gate of one pull request: [{ gate, state, text }]. `approval` is that of approvalOf, `lanes` and `strange` those
// of readLanes, and `head` the tip of the set's branch on origin.
export async function readGates(run, { cloudSet, repository, number, head, lanes, strange, approval }) {
  const { github, name } = repository;
  const at = `repos/${github}`;
  const homes = [...new Set(cloudSet.briefs.map((brief) => brief.repository))];
  const readers = {
    "approval"() {
      if (approval.reason) return question(approval.reason);
      if (!approval.fromForm) return question(`GitHub's own form did not make the command ${approval.id}, so it can be a session's`);
      if (!approval.merges.includes(name)) return question(`the document of ${cloudSet.set} did not say "Merge in the cloud: ${name}" when it was approved, or does not say it now`);
      if (approval.changed.length) return question(`the task message of ${approval.changed.join(", ")} is not the one that ${approval.id} approved`);
      return pass(`${approval.id} approved a document that merges ${name} in the cloud`);
    },
    "one product": () => (homes.length === 1 ? pass(name) : question(`the set is in ${homes.join(" and ")}, and the laptop reads the order of their deploys`)),
    "own merge gate": () => (repository.own_merge_gate === "yes" ? question(`the merge gate of ${name} does not run here`) : pass("none")),
    "landed"() {
      const open = lanes.filter(({ state }) => state !== "landed");
      if (open.length) return stop(open.map(({ task, state }) => `${task} is ${state}`).join(", "));
      return strange ? question(`${strange} commits of the branch are no landing, so somebody else works on it`) : pass("each commit is a landing at the tip of its lane");
    },
    async "head and merge"() {
      const pull = await get(run, `${at}/pulls/${number}`);
      if (pull.state !== "open") return stop(`it is ${pull.merged ? "merged" : "closed"}`);
      return pull.head.sha === head ? mergeableGate(pull) : wait(`its head is ${pull.head.sha.slice(0, 9)}, and the branch is at ${head.slice(0, 9)}`);
    },
    "reviews": async () => reviewGate(whole(await get(run, `${at}/pulls/${number}/reviews?per_page=${PAGE}`), "reviews")),
    async "threads"() {
      const comments = whole(await get(run, `${at}/pulls/${number}/comments?per_page=${PAGE}`), "review comments");
      if (comments.length === 0) return threadGate([], []);
      const answer = await get(run, `${at}/pulls/${number}/ccr/review_threads`);
      return threadGate(comments, Array.isArray(answer) ? answer : answer.threads);
    },
    "runs": async () => runGate(whole((await get(run, `${at}/actions/runs?head_sha=${head}&per_page=${PAGE}`)).workflow_runs, "runs")),
    async "required checks"() {
      const rules = whole(await get(run, `${at}/rules/branches/main?per_page=${PAGE}`), "rules");
      return requiredGate(rules, whole((await get(run, `${at}/commits/${head}/check-runs?per_page=${PAGE}`)).check_runs, "checks"));
    },
    async "main is quiet"() {
      const going = (await get(run, `${at}/actions/runs?branch=main&per_page=30`)).workflow_runs.filter(({ status }) => status !== "completed");
      return going.length ? wait(`on main: ${going.map((one) => one.name).join(", ")}`) : pass("nothing runs on main");
    },
  };
  return Promise.all(
    Object.entries(readers).map(async ([gate, read]) => {
      try {
        return { gate, ...(await read()) };
      } catch (error) {
        return { gate, ...question(`it was not read: ${error.message}`) };
      }
    }),
  );
}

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
