// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The reads of the measures. Every process goes through `run` of lib/state, which limits how many run at once.

import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RUN_FIELDS } from "./ci.mjs";
import { LOG_FORMAT, parseLog } from "./git.mjs";
import { graphql, repositoryField } from "../state/github.mjs";

export function makeSources(run) {
  let rest = 0;
  const git = (repository, ...args) => run("git", ["-C", repository.path, "-c", "core.quotePath=false", ...args], { seconds: 60 });
  const api = async (path, jq) => {
    rest++;
    return JSON.parse(await run("gh", ["api", path, "--jq", jq], { seconds: 40 }));
  };
  const query = async (fields) => {
    const { data, causes } = await graphql(run, fields);
    const [cause] = Object.values(causes);
    if (cause) throw new Error(cause);
    return data;
  };

  // Each page of a connection. `field` builds the query from a cursor, and `of` takes the connection out of the data.
  async function pages(field, of) {
    const nodes = [];
    let after = null;
    do {
      const page = of(await query([field(after ? `, after: ${JSON.stringify(after)}` : "")]));
      if (!page) return nodes;
      nodes.push(...page.nodes);
      after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    } while (after);
    return nodes;
  }

  const inBatches = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, index) => list.slice(index * size, (index + 1) * size));

  return {
    restCalls: () => rest,
    git,

    log: async (repository, since) => parseLog(await git(repository, "log", `--since=${new Date(since).toISOString()}`, `--format=${LOG_FORMAT}`, "--raw", "--no-abbrev", "--no-renames", "refs/remotes/origin/main")),

    async runs(repository, day) {
      const all = [];
      for (let page = 1; ; page++) {
        const { total, runs } = await api(`repos/${repository.github}/actions/runs?created=${day}&per_page=100&page=${page}`, RUN_FIELDS);
        all.push(...runs);
        if (total > 1000) throw new Error(`GitHub lists only 1000 of the ${total} runs of ${day}`);
        if (all.length >= total || runs.length === 0) return all;
      }
    },

    // The jobs of each check suite, with the attempts that a rerun replaced.
    async jobs(suites) {
      const checkRuns = (after) => `checkRuns(first: 100, filterBy: { checkType: ALL }${after}) { pageInfo { hasNextPage endCursor } nodes { name conclusion startedAt completedAt } }`;
      const jobs = new Map();
      await Promise.all(
        inBatches(suites, 20).map(async (ids) => {
          const data = await query([`nodes(ids: ${JSON.stringify(ids)}) { ... on CheckSuite { id ${checkRuns("")} } }`]);
          for (const suite of data.nodes) {
            const list = [...suite.checkRuns.nodes];
            if (suite.checkRuns.pageInfo.hasNextPage) {
              const after = `, after: ${JSON.stringify(suite.checkRuns.pageInfo.endCursor)}`;
              list.push(...(await pages((cursor) => `node(id: ${JSON.stringify(suite.id)}) { ... on CheckSuite { ${checkRuns(cursor || after)} } }`, (answer) => answer.node.checkRuns)));
            }
            jobs.set(suite.id, list);
          }
        }),
      );
      return jobs;
    },

    // The pull requests merged on a day, by repository name.
    async merged(repositories, day) {
      const data = await query(repositories.map(({ github }, index) => `r${index}: search(query: "repo:${github} is:pr is:merged merged:${day}", type: ISSUE, first: 100) { issueCount nodes { ... on PullRequest { createdAt mergedAt } } }`));
      return Object.fromEntries(
        repositories.map(({ name }, index) => {
          if (data[`r${index}`].issueCount > 100) throw new Error("more than 100 pull requests merged on the day");
          return [name, data[`r${index}`].nodes];
        }),
      );
    },

    async setPulls(repository) {
      return api(`repos/${repository.github}/pulls?state=closed&per_page=100`, "[.[] | select(.merged_at) | {headRefName: .head.ref, mergedAt: .merged_at}]");
    },

    // The versions of the file of a wave set on main, the oldest first. The commit that moves it to the archive has none. In a shallow clone its
    // oldest commit looks like the one that wrote each file, so the rest of the history comes first.
    async setVersions(repository, file) {
      if ((await git(repository, "rev-parse", "--is-shallow-repository")).trim() === "true") await git(repository, "fetch", "-q", "--unshallow", "origin", "+refs/heads/main:refs/remotes/origin/main");
      const commits = (await git(repository, "log", "--reverse", "--format=%H %cI", "refs/remotes/origin/main", "--", file)).split("\n").filter(Boolean);
      const versions = await Promise.all(
        commits.map(async (line) => {
          const [sha, time] = line.split(" ");
          const isThere = (await git(repository, "ls-tree", "--name-only", sha, "--", file)).trim();
          return isThere ? { at: Date.parse(time), text: await git(repository, "cat-file", "blob", `${sha}:${file}`) } : null;
        }),
      );
      return versions.filter(Boolean);
    },

    deploysAfter: async (repository, mergedAt) => {
      const range = `${mergedAt.slice(0, 10)}..${new Date(Date.parse(mergedAt) + 3 * 86400000).toISOString().slice(0, 10)}`;
      const { runs } = await api(`repos/${repository.github}/actions/workflows/${repository.deploy ?? "deploy.yml"}/runs?branch=main&status=success&created=${range}&per_page=100`, RUN_FIELDS);
      return runs;
    },

    // One worker: when its repository was made, and the versions of its task file since a time.
    async taskFile(github, name, since) {
      const path = JSON.stringify(`.collab/${name}.md`);
      let createdAt;
      const versions = await pages(
        (after) => `${repositoryField("r", github)} { createdAt ref(qualifiedName: "refs/heads/collab") { target { ... on Commit { history(path: ${path}, since: "${new Date(since).toISOString()}", first: 50${after}) { pageInfo { hasNextPage endCursor } nodes { committedDate file(path: ${path}) { object { ... on Blob { text } } } } } } } } }`,
        (data) => {
          createdAt = Date.parse(data.r.createdAt);
          return data.r.ref?.target.history;
        },
      );
      return { createdAt, versions: versions.map((node) => ({ at: Date.parse(node.committedDate), text: node.file?.object?.text ?? "" })) };
    },

    // The branch of each task: { task: { committedDate, message, commits } }.
    async taskBranches(github, name, tasks) {
      const found = {};
      for (const batch of inBatches(tasks, 30)) {
        const refs = batch.map((task, index) => `t${index}: ref(qualifiedName: ${JSON.stringify(`refs/heads/claude/${name}-${task}`)}) { target { ... on Commit { oid committedDate message history(first: 20) { nodes { oid messageHeadline committedDate } } } } }`);
        const data = await query([`${repositoryField("r", github)} { ${refs.join(" ")} }`]);
        batch.forEach((task, index) => {
          const target = data.r[`t${index}`]?.target;
          if (target) found[task] = { oid: target.oid, committedDate: target.committedDate, message: target.message, commits: target.history.nodes };
        });
      }
      return found;
    },

    // The files that each commit of the work branches writes, by commit. The commits are fetched into a bare
    // repository in `folder`, which borrows the objects of the checkout, so the checkout gets nothing.
    async writesOf(repository, folder, github, name, branches) {
      const tasks = Object.keys(branches);
      if (tasks.length === 0) return new Map();
      if (!existsSync(join(folder, "HEAD"))) {
        await run("git", ["init", "-q", "--bare", folder]);
        const objects = (await git(repository, "rev-parse", "--path-format=absolute", "--git-common-dir")).trim();
        writeFileSync(join(folder, "objects/info/alternates"), `${join(objects, "objects")}\n`);
      }
      const tips = tasks.map((task) => branches[task].oid);
      const answers = await run("git", ["-C", folder, "cat-file", "--batch-check"], { input: `${tips.join("\n")}\n` });
      const lines = answers.split("\n");
      const missing = tasks.filter((_, index) => lines[index].endsWith("missing"));
      if (missing.length) {
        const specs = missing.map((task) => `+refs/heads/claude/${name}-${task}:refs/workers/${name}/${task}`);
        await run("git", ["-C", folder, "fetch", "-q", "--no-tags", "--no-write-fetch-head", "--no-auto-maintenance", `git@github.com:${github}.git`, ...specs], { seconds: 180 });
      }
      const commits = tasks.flatMap((task) => branches[task].commits.map(({ oid }) => oid));
      const log = await run("git", ["-C", folder, "-c", "core.quotePath=false", "log", "--stdin", "--no-walk=unsorted", "--ignore-missing", `--format=${LOG_FORMAT}`, "--raw", "--no-abbrev", "--no-renames"], { seconds: 60, input: `${[...new Set(commits)].join("\n")}\n` });
      return new Map(parseLog(log).map(({ sha, writes }) => [sha, writes]));
    },

    async branches(github) {
      const nodes = await pages(
        (after) => `${repositoryField("r", github)} { refs(refPrefix: "refs/heads/claude/", first: 100${after}) { pageInfo { hasNextPage endCursor } nodes { name target { ... on Commit { history(first: 4) { nodes { oid messageHeadline committedDate } } } } } } }`,
        (data) => data.r.refs,
      );
      return nodes.map(({ name, target }) => ({ name, commits: target.history.nodes }));
    },
  };
}
