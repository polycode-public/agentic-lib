// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The text of each view. The skills read these lines, so a line keeps its form.

import { boardElsewhere, scopeOf } from "./board.mjs";
import { ageText } from "./reading.mjs";
import { taskNow } from "./workers.mjs";

// The lines of one reading. After a read that failed they are "UNKNOWN", and then the last good lines with their age.
function linesOf({ at, value, unknown }, missing, print, now) {
  if (!unknown) return print(value);
  const first = `- UNKNOWN: ${missing} (${unknown.cause}).`;
  return at ? [`${first} The last good read is ${ageText(at, now)}:`, ...print(value).map((line) => `  ${line}`)] : [`${first} There is no earlier read.`];
}

// What a repository shows whose board is in its supervisor.
const elsewhereLines = (board) => (board?.elsewhere ? [`- THE BOARD IS IN ${board.elsewhere.file} of ${board.elsewhere.github}. This repository has none: make no board, no row and no plan here. Open the session in that repository, and run the same skill there`] : []);

export function boardView({ board, plans, waveSets }, now) {
  return [
    ...elsewhereLines(board.value),
    ...linesOf(board, "the board was not read", ({ rows }) => [`- ${rows.length} board rows`], now),
    ...linesOf(plans, "the plans were not read", (files) => [`- ${files.length} plans`], now),
    ...linesOf(waveSets, "the wave sets were not read", (files) => [`- ${files.length} wave sets`], now),
  ];
}

// The board of one roadmap: what it shows, what it leaves out, and the plans with no roadmap.
export function roadmapView({ board, plans, waveSets }, name) {
  const unread = Object.entries({ "the board": board, "the plans": plans, "the wave sets": waveSets }).filter(([, { unknown }]) => unknown);
  if (unread.length) return unread.map(([what, { unknown }]) => `- UNKNOWN: ${what} could not be read (${unknown.cause}).`);
  if (board.value.elsewhere) return elsewhereLines(board.value);
  const scope = scopeOf({ board: board.value, plans: plans.value, waveSets: waveSets.value }, name);
  const tag = ({ roadmap }) => `[${roadmap ?? "no roadmap"}]`;
  const named = (list, nameOf) => `${list.length}${list.length ? ` (${list.map(nameOf).join(", ")})` : ""}`;
  const file = (one) => one.file;
  return [
    `- Roadmap: ${scope.roadmap}${scope.isDefault ? ", the default" : ""}. NEXT.md has ${board.value.roadmaps.join(", ") || "none"}`,
    `- Board rows: ${scope.rows.shown.length}`,
    ...scope.rows.shown.map((row) => `  - ${row.label} ${tag(row)} ${row.section}: ${row.title}`),
    `- Plans: ${scope.plans.shown.length}`,
    ...scope.plans.shown.map((plan) => `  - ${plan.file} ${tag(plan)} ${plan.tasks.length} open, ${plan.done} done: ${plan.tasks.map(({ label }) => label).join(" ") || "none"}`),
    `- Wave sets: ${named(scope.waveSets.shown, file)}`,
    `- Of another roadmap, not shown: rows ${named(scope.rows.hidden, ({ label }) => label)}; plans ${named(scope.plans.hidden, file)}; wave sets ${named(scope.waveSets.hidden, file)}`,
    `- Plans with no roadmap: ${scope.untagged.join(", ") || "none"}`,
  ];
}

export function worktreeLines(worktrees) {
  const width = Math.max(...worktrees.map(({ path }) => path.length));
  return worktrees.map(({ path, sha, branch, locked, prunable }) => {
    const head = sha === null ? "(bare)" : `${sha} ${branch === null ? "(detached HEAD)" : `[${branch}]`}`;
    return `- worktree ${path.padEnd(width)}  ${head}${locked ? " locked" : ""}${prunable ? " prunable" : ""}`;
  });
}

const branchLine = ({ name, sha, date, ahead, state }) =>
  state === "unknown" ? `- UNKNOWN: branch ${name} was not compared with origin/main` : `- branch ${name} at ${sha} of ${date}: ${ahead} ahead of main${state === "ahead" ? "" : `, ${state}`}`;

export function repositoriesView({ repositories }, now) {
  return Object.entries(repositories).flatMap(([name, { folder, github, fetch, worktrees, branches, pulls, runs, issues }]) => [
    `## ${name}: git -C ${name === "supervisor" ? "." : `../${folder}`}, gh -R ${github}`,
    ...linesOf(fetch, "origin was not fetched, so the branches can be old", () => [], now),
    ...linesOf(worktrees, "the worktrees were not read", worktreeLines, now),
    ...linesOf(branches, "the branches were not read", (value) => value.map(branchLine), now),
    ...linesOf(pulls, "the pull requests were not read", (value) => value.map(({ number, branch, merge }) => `- pull request #${number} ${branch}: ${merge}`), now),
    ...linesOf(runs, "the runs were not read", (value) => value.map(({ id, workflow, branch, status, createdAt }) => `- run ${id} ${workflow} on ${branch}: ${status} since ${createdAt}`), now),
    ...linesOf(issues, "the issues were not read", (value) => value.map(({ number, title, labels }) => `- issue #${number} ${title} [${labels.join(", ")}]`), now),
  ]);
}

// Each open issue with its days: an alarm issue is one that has the label `alarm`.
export function issuesView({ repositories }, now) {
  return Object.entries(repositories).flatMap(([name, { github, issues }]) => [
    `## ${name}: ${github}`,
    ...linesOf(issues, "the issues were not read", (value) => (value.length ? value.map(({ number, title, labels, createdAt, updatedAt }) => `- issue #${number} ${title} [${labels.join(", ")}] opened ${createdAt.slice(0, 10)}, changed ${updatedAt.slice(0, 10)}`) : ["- no open issue"]), now),
  ]);
}

// Whether a text names an issue: by its address, as <owner>/<name>#18, or by its number after the name of its repository. In a list such as
// "app #17 and #18" each number has that name. A number with no name is of this repository, when there is no other one.
function namesIssue(text, { names, github, isAlone }, number) {
  const own = `#${number}(?!\\d)`;
  const after = `(?<![\\w-])(?:${names.map(RegExp.escape).join("|")})\\b[^\\n#]{0,20}(?:#\\d+(?:,| and|\\s)*)*${own}`;
  const forms = [`${RegExp.escape(github)}/issues/${number}(?!\\d)`, `${RegExp.escape(github)}${own}`, after, ...(isAlone ? [own] : [])];
  return new RegExp(forms.join("|"), "i").test(text);
}

// The open issues that have no place on the board yet: no text of `texts`, which are NEXT.md and the plans, names them. Part 3 of the board has
// the alarms. With none there is no line. A repository whose board is in its supervisor cannot say which issues are new: the rows are there.
export function newIssuesView({ repositories }, texts, now) {
  const elsewhere = boardElsewhere(texts[0]);
  if (elsewhere) return elsewhereLines({ elsewhere });
  const isAlone = Object.keys(repositories).length === 1;
  return Object.entries(repositories).flatMap(([name, { github, folder, issues }]) => {
    const about = { names: [name, folder, github.split("/")[1]].filter(Boolean), github, isAlone };
    const isNew = ({ number, labels }) => !labels.includes("alarm") && !texts.some((text) => namesIssue(text, about, number));
    return linesOf(issues, `the issues of ${name} were not read`, (value) => value.filter(isNew).map(({ number, title }) => `- ${name} #${number} ${title}`), now);
  });
}

const columns = (worker, setup, task, branch, status, landed) => [worker.padEnd(8), setup.padEnd(14), task.padEnd(22), branch.padEnd(18), status.padEnd(9), landed].join(" ");

// A worker's line shows the task that it does now or next, and the last one when each is answered.
export function workerLine(name, value) {
  const { setup } = value;
  const task = taskNow(value);
  if (!task) return columns(name, setup.state, "-", "-", "idle", "-");
  const status = task.tip ? task.status : `${task.status}(${task.ageMinutes}m)`;
  return columns(name, setup.state, task.task, task.tip ?? "-", status, task.landed?.answer ?? "-");
}

export function workersView({ workers }, pool, now) {
  const notes = [];
  const lines = pool.map((name) => {
    const { at, value, unknown } = workers[name] ?? { at: null, unknown: { cause: "the state file does not have it" } };
    if (!unknown) {
      if (value.setup.cause) notes.push(`UNKNOWN: the setup of ${name} (${value.setup.cause})`);
      // `landed` is there when the command named a base.
      for (const { task, tip, status, landed } of value.isOld ? [] : value.tasks) {
        if (status === "done" && ["no", "?"].includes(landed?.answer)) notes.push(`to land: ${name} ${task} at ${tip}${landed.answer === "?" ? ` (not compared: ${landed.cause})` : ""}`);
      }
      return workerLine(name, value);
    }
    notes.push(`UNKNOWN: ${name} was not read (${unknown.cause}). ${at ? `The last good read is ${ageText(at, now)}: ${workerLine(name, value)}` : "There is no earlier read."}`);
    return columns(name, "unknown", "unknown", "unknown", "unknown", "?");
  });
  return [columns("worker", "setup", "task", "branch", "status", "landed"), ...lines, ...notes];
}

const localTime = (iso) => {
  const time = new Date(iso);
  const two = (number) => String(number).padStart(2, "0");
  return `${time.getFullYear()}-${two(time.getMonth() + 1)}-${two(time.getDate())} ${two(time.getHours())}:${two(time.getMinutes())}`;
};

export function handoverView({ handover, board, repositories }, now) {
  const heading = ["## Session handover check", ""];
  const print = (value) => {
    if (value.state === "absent") return [`Nothing to hand over: there is no file at ${value.file}.`];
    if (value.state === "empty") return [`Nothing to hand over: ${value.file} is empty or has headings alone.`];
    const { path, file, modifiedAt, written, newerOnOrigin, sections, branches, notRead, labels } = value;
    const unread = [...notRead.branches, ...notRead.merged.map((name) => `${name}(merged)`)];
    const coolDown = board.value?.coolDown;
    return [
      `- File: ${file}`,
      `- Last modified: ${localTime(modifiedAt)} (local time). ${written ?? "No Written line."}`,
      ...linesOf(repositories.supervisor.fetch, `origin was not fetched, so it can have a newer ${path}`, () => [], now),
      ...(newerOnOrigin ? [`- The origin of this repository has a newer handover file: pull it before reading (git -C ${file.slice(0, -path.length - 1)} pull --ff-only).`] : []),
      "- Sections with entries:",
      ...sections.map(({ name, entries }) => `  - ${name}: ${entries}`),
      `- Cool-down: ${coolDown ?? (board.unknown ? "unknown, because NEXT.md was not read" : "off (no marker in NEXT.md)")}${coolDown ? "" : "."}`,
      ...(branches.length && unread.length ? [`- UNKNOWN: not read, so a branch below can be there and read as gone: ${unread.join(" ")}`] : []),
      ...(branches.length ? ["- Branches named in the file:"] : []),
      ...branches.map(({ name, where, mergedIn }) => {
        const places = where.map(({ repository, onOrigin }) => `${repository} ${onOrigin ? "origin" : "local only"}`).join(", ") || "gone";
        return `  - ${name}: ${places}${mergedIn.map(({ repository }) => `; PR merged in ${repository}`).join("")}`;
      }),
      `- Board labels still open on NEXT.md: ${labels.open.join(" ") || "none"}`,
      `- Board labels named in the file and no longer on NEXT.md: ${labels.closed.join(" ") || "none"}`,
    ];
  };
  return [...heading, ...linesOf(handover, "the handover file was not checked", print, now)];
}
