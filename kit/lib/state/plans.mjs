// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The form of a plan, which the skill write-plan gives: its name, its roadmap, and tasks that the board, a wave set and a
// worker can read.

import { parseBoard, parsePlan, parseTask } from "./board.mjs";

const LABEL = /\b[A-Z]{2,6}[0-9]+[a-z]?\b/g;
const FIELDS = ["owner", "model", "size", "repository"];
const WORDS = "[A-Z0-9]+(_[A-Z0-9]+)*";

// What is wrong with the names of some plans. `names` are the short names of repositories.toml. Beside products a plan names
// its repository first. A repository that stands alone has one repository, so its plans do not name it.
export function nameProblems(files, names) {
  const starts = names.map((name) => name.toUpperCase().replaceAll("-", "_"));
  const alone = names.every((name) => name === "supervisor");
  const right = new RegExp(`^PLAN_${alone ? WORDS : `(${starts.join("|")})(_${WORDS})?`}(_v[0-9]+)?\\.md$`);
  const form = alone ? "PLAN_<SUBJECT>.md, in capitals" : `PLAN_<REPOSITORY>_<SUBJECT>.md, and the repository is ${starts.join(" or ")}`;
  return files.filter((file) => !right.test(file)).map((file) => `${file}: the name of a plan is ${form}`);
}

// What is wrong with the tasks of some plans, as { file: text }. `elsewhere` are the labels that the board and the archive
// hold: a task can follow them.
export function taskProblems(plans, elsewhere = []) {
  const problems = [];
  const byLabel = new Map();
  for (const [file, text] of Object.entries(plans)) {
    for (const line of text.split("\n").filter((one) => /^- \[[ x]\] \*\*/.test(one))) {
      const task = parseTask(line);
      if (!task) {
        problems.push(`${file}: a task with no label: ${line.slice(0, 60)}`);
        continue;
      }
      if (byLabel.has(task.label)) problems.push(`${file}: ${task.label} is also in ${byLabel.get(task.label).file}`);
      byLabel.set(task.label, { file, ...task });
      if (!task.done) problems.push(...FIELDS.filter((field) => !task[field]).map((field) => `${file}: ${task.label} has no ${field}`));
    }
  }
  const open = new Map([...byLabel].filter(([, { done }]) => !done));
  const waitsOn = ({ follows }) => follows?.match(LABEL) ?? [];
  for (const task of open.values()) {
    for (const label of waitsOn(task)) if (!byLabel.has(label) && !elsewhere.includes(label)) problems.push(`${task.file}: ${task.label} follows ${label}, which no plan holds`);
  }
  // Takes away each task that waits on nothing, until none is left. What stays waits on itself.
  for (let before = -1; before !== open.size; ) {
    before = open.size;
    for (const [label, task] of open) if (!waitsOn(task).some((other) => open.has(other))) open.delete(label);
  }
  if (open.size) problems.push(`these tasks wait on each other: ${[...open.keys()].join(", ")}`);
  return problems;
}

// Each roadmap that the board or a plan names, and that the list of NEXT.md does not have. A plan with no roadmap is no
// fault: `/board` shows it, and asks for its roadmap.
export function roadmapProblems(board, plans) {
  const { defaultRoadmap, roadmaps, rows } = parseBoard(board);
  const named = [
    ["NEXT.md, the default", defaultRoadmap],
    ...rows.map(({ label, roadmap }) => [`NEXT.md, ${label}`, roadmap]),
    ...Object.entries(plans).map(([file, text]) => [file, parsePlan(file, text, []).roadmap]),
  ];
  return [
    ...(roadmaps.length > 0 && defaultRoadmap === null ? ["NEXT.md has roadmaps, and no line \"**Default roadmap**: <name>.\""] : []),
    ...named.filter(([, roadmap]) => roadmap !== null && !roadmaps.includes(roadmap)).map(([where, roadmap]) => `${where}: "## Roadmaps" of NEXT.md does not list ${roadmap}`),
  ];
}
