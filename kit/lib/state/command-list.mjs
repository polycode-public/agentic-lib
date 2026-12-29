// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The closed list of commands: the form of a command file, and what the tracking documents say against a command.
// The page that writes a command and the tick that reads it both run this file, so the two never differ. The build
// puts it in the page, so it imports nothing.

export const MOST_BYTES = 4096;
export const ID = "\\d{8}T\\d{6}Z-[a-z0-9]{4,16}";
export const fileOf = (id) => `commands/${id}.json`;
export const ASKABLE = ["Machine-ask", "Human-driven", "Blocked"];

const LABEL = /^[A-Z]{1,6}[0-9]+[a-z]?$/;
const WORD = /^[a-z]{2,20}$/;
const ROW = /^[a-z0-9][a-z0-9-]{0,59}$/;
export const LINE_LENGTH = 300;
export const NOTE_LENGTH = 1000;
const isLine = (value) => value.length >= 1 && value.length <= LINE_LENGTH && !/\p{C}/u.test(value);
const isNote = (value) => value.length >= 1 && value.length <= NOTE_LENGTH && !/\p{C}/u.test(value.replaceAll("\n", ""));

// Each form: [test, what it is].
const FORMS = {
  label: [(value) => LABEL.test(value), "the label of a task, as TRK9"],
  set: [(value) => WORD.test(value), "the name of a wave set in small letters"],
  wave: [(value) => /^W[0-9]{1,2}$/.test(value), "a wave, as W2"],
  repository: [(value) => WORD.test(value), "the short name of a repository"],
  worker: [(value) => WORD.test(value), "the code name of a worker"],
  row: [(value) => ROW.test(value), "the task of a worker, as in its branch"],
  skill: [(value) => /^[a-z][a-z-]{1,39}$/.test(value), "the name of a skill"],
  ask: [(value) => ["push", "status"].includes(value), "push or status"],
  question: [(value) => LABEL.test(value) || new RegExp(`^(${ID}|[a-z]{2,20}/[a-z0-9][a-z0-9-]{0,59})$`).test(value), "the label of a task, <worker>/<task>, or the name of a command"],
  line: [isLine, "one line of 1 to 300 characters"],
};

const inPlaceOf = (documents, { set, wave, repository }) => {
  if (!wave) return repository ? "a repository goes with a wave" : null;
  const homes = documents.sets[set].waves.filter((one) => one.wave === wave && (!repository || one.repository === repository));
  if (homes.length === 0) return `${set} has no wave ${wave}${repository ? ` in ${repository}` : ""}`;
  return homes.length > 1 ? `${set} has a wave ${wave} in ${homes.map((one) => one.repository).join(" and ")}: name the repository` : null;
};
const setIn = (documents, { set }) => (Object.hasOwn(documents.sets, set) ? null : `there is no wave set ${set}`);
const holds = (documents, { set, task }) => documents.sets[set].labels.includes(task);
const workerIn = (documents, worker) => (Object.values(documents.pools).some((pool) => pool.includes(worker)) ? null : `there is no worker ${worker}`);

// What a command is checked against, from the parsed documents. `pools` holds the names of the workers of each
// repository, `skills` the two lists of allowed.json, and `results` the record of each command by its id.
export function gather({ board, plans, waveSets, pools, skills, results }) {
  const sets = waveSets.flatMap((set) => {
    const name = set.file.match(/^WAVE_SET_([A-Z]+)\.md$/)?.[1].toLowerCase();
    return name ? [[name, set]] : [];
  });
  return { board, planTasks: plans.flatMap(({ tasks }) => tasks), sets: Object.fromEntries(sets), pools, skills, results };
}

// The closed list. `where` is "any" for a change of a tracking document, which every tick can make, and "laptop" for a
// command that needs a worker's repository or a product's checkout. `check` answers what the state says against it.
export const KINDS = {
  "answer": {
    where: "any",
    fields: { to: "question", answer: "line" },
    check(documents, { to }) {
      if (LABEL.test(to)) return documents.board.rows.some(({ label, section }) => label === to && ASKABLE.includes(section)) ? null : `${to} asks nothing: it is not under ${ASKABLE.join(", ")} on the board`;
      if (to.includes("/")) return workerIn(documents, to.split("/")[0]);
      return documents.results[to]?.state === "question" ? null : `the command ${to} has no open question`;
    },
  },
  "start-set": { where: "any", fields: { set: "set" }, check: setIn },
  "hold-set": { where: "any", fields: { set: "set" }, check: setIn },
  "move-task": {
    where: "any",
    fields: { task: "label", set: "set", wave: "wave" },
    optional: { repository: "repository" },
    check: (documents, fields) => setIn(documents, fields) ?? (holds(documents, fields) ? inPlaceOf(documents, fields) : `${fields.set} does not hold ${fields.task}`),
  },
  "add-task": {
    where: "any",
    fields: { task: "label", set: "set" },
    optional: { wave: "wave", repository: "repository" },
    check(documents, fields) {
      const wrong = setIn(documents, fields) ?? inPlaceOf(documents, fields);
      if (wrong) return wrong;
      if (![...documents.board.rows, ...documents.planTasks].some(({ label }) => label === fields.task)) return `no plan and no row of the board has ${fields.task} open`;
      return null;
    },
  },
  "drop-task": { where: "any", fields: { task: "label", set: "set" }, check: (documents, fields) => setIn(documents, fields) ?? (holds(documents, fields) ? null : `${fields.set} does not hold ${fields.task}`) },
  "ask-worker": { where: "laptop", fields: { worker: "worker", ask: "ask" }, check: (documents, { worker }) => workerIn(documents, worker) },
  "reassign": {
    where: "laptop",
    fields: { task: "row", from: "worker", to: "worker" },
    check(documents, { from, to }) {
      const wrong = workerIn(documents, from) ?? workerIn(documents, to);
      if (wrong) return wrong;
      if (from === to) return "it names one worker twice";
      return Object.values(documents.pools).some((pool) => pool.includes(from) && pool.includes(to)) ? null : `${from} and ${to} are workers of two repositories`;
    },
  },
  "run-skill": {
    where: "laptop",
    fields: { skill: "skill" },
    check: (documents, { skill }) => (documents.skills.run.includes(skill) || Object.hasOwn(documents.skills.ask, skill) ? null : `${skill} is not on the list of skills`),
    keeps: (documents, { skill }) => documents.skills.ask[skill] ?? null,
  },
};

// Reads the text of a command file: { command, fields, note } or { wrong }.
export function parseCommand(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return { wrong: "it is not JSON" };
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return { wrong: "it is not one object" };
  const { command, note, ...fields } = value;
  if (typeof command !== "string" || !Object.hasOwn(KINDS, command)) return { wrong: `its command is none of ${Object.keys(KINDS).join(", ")}` };
  const { fields: needed, optional = {} } = KINDS[command];
  const forms = { ...needed, ...optional };
  if (Object.keys(fields).some((name) => !Object.hasOwn(forms, name))) return { wrong: `${command} takes ${Object.keys(forms).join(", ")} and note, and it has another field` };
  for (const [name, form] of Object.entries(forms)) {
    if (!Object.hasOwn(fields, name)) {
      if (Object.hasOwn(needed, name)) return { wrong: `${command} needs ${name}` };
      continue;
    }
    const [fits, form_] = FORMS[form];
    if (typeof fields[name] !== "string" || !fits(fields[name])) return { wrong: `${name} is not ${form_}` };
  }
  if (note !== undefined && (typeof note !== "string" || !isNote(note))) return { wrong: "note is not a text of 1 to 1000 characters" };
  return { command, fields, ...(note !== undefined && { note }) };
}
