// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The buttons that write a command, and what became of each command. It touches no document, so the tests and the page
// run the same code. An offer is one button. Its fields come from the state, and a person types the answer and the
// note alone. An offer that the reader of the commands would refuse is not made.

import { KINDS, LINE_LENGTH, MOST_BYTES, NOTE_LENGTH, fileOf, gather, parseCommand } from "../state/command-list.mjs";
import { commitLink, fileLink, known, repositoryLink, waveSets } from "./screens.mjs";

const MOST_ADDRESS = 8000;
// 32 letters and digits, so that five bits of a random byte pick one with the same chance for each.
const LETTERS = "abcdefghijkmnpqrstuvwxyz23456789";

export const WAIT = "The next tick reads the command. The loop of the laptop wakes at least every 30 minutes while it runs. With the laptop shut, the command waits until a tick in the cloud runs, or until the laptop is open again.";

// ---- The file of a command

export function makeId(now, random = (bytes) => crypto.getRandomValues(bytes)) {
  const time = now.toISOString().replace(/\.\d+Z$/, "Z").replace(/[-:]/g, "");
  return `${time}-${Array.from(random(new Uint8Array(10)), (byte) => LETTERS[byte & 31]).join("")}`;
}

export const textOf = (command) => `${JSON.stringify(command, null, 2)}\n`;
const bytesOf = (text) => new TextEncoder().encode(text);

// Why the reader of the commands would refuse this one, or null.
export function refusalOf(documents, command) {
  const text = textOf(command);
  if (bytesOf(text).length > MOST_BYTES) return `it is longer than ${MOST_BYTES} bytes`;
  const { wrong, command: kind, fields } = parseCommand(text);
  if (wrong) return wrong;
  return KINDS[kind].check(documents, fields) ?? KINDS[kind].keeps?.(documents, fields) ?? null;
}

// ---- The offers

const placeText = ({ wave, repository }) => `${wave.replace(/^W/, "Wave ")} of ${repository}`;

export function makeOffers(state) {
  const { value: sending, unknown } = known(state?.sending);
  const value = (reading) => known(reading).value;
  const documents = gather({
    board: value(state?.board) ?? { rows: [] },
    plans: value(state?.plans) ?? [],
    waveSets: value(state?.waveSets) ?? [],
    pools: sending?.pools ?? {},
    skills: sending?.skills ?? { run: [], ask: {} },
    results: Object.fromEntries((value(state?.commands)?.list ?? []).map(({ id, record }) => [id, record])),
  });
  const github = repositoryLink(sending?.github) ? sending.github : null;
  const sets = state ? waveSets(state).sets : [];

  // `choices` holds the fields that a person picks from a list, and `types` says that one is typed.
  function offer(command, fields, { key = [], button, about, title, text = null, github: of = null, does, choices = [], types = false }) {
    if (!github) return null;
    const base = { command, ...fields, ...(types && { answer: "x" }) };
    // Each way to pick one option of each choice.
    const ways = choices.reduce((found, { options }) => found.flatMap((way) => options.map((option) => [...way, option])), [[]]);
    const good = ways.filter((way) => refusalOf(documents, Object.assign({}, base, ...way.map((option) => option.fields))) === null);
    if (good.length === 0) return null;
    const open = choices.map((choice, index) => ({ ...choice, options: choice.options.filter((option) => good.some((way) => way[index] === option)) }));
    return { id: ["send", command, ...Object.values(fields), ...key].join("-"), command, fields, button, about, title, text, github: of, does, choices: open, types };
  }

  const openPlaces = (set) => set.roads.flatMap(({ repository, waves }) => waves.filter(({ chip }) => chip.tone !== "ok").map(({ wave }) => ({ wave, repository })));
  const holds = (name, label) => documents.sets[name]?.waves.some(({ tasks = [] }) => tasks.includes(label)) || documents.board.rows.some((row) => row.label === label && row.waveSet?.split(" ")[0] === name);
  const openSets = sets.filter(({ phase }) => phase !== "over");
  const setOf = (label) => openSets.find(({ name }) => holds(name, label))?.name ?? null;
  const poolOf = (worker) => Object.values(documents.pools).find((pool) => pool.includes(worker)) ?? [];
  const unfinished = (worker) => (value(state?.workers?.[worker])?.tasks ?? []).filter(({ status }) => status !== "done").map(({ task }) => task);

  return {
    documents,
    github,
    unknown,
    setOf,
    answer: (to, text, of = null, name = to.replace("/", ", ")) =>
      offer("answer", { to }, { button: "Answer", about: `Answer ${name}`, title: `Answer ${name}`, text, github: of, does: "The tick writes your answer beside its question. The answer starts nothing by itself.", types: true }),
    set({ name, phase }) {
      if (phase === "held") return offer("start-set", { set: name }, { button: "Start", about: `Start ${name}`, title: `Start ${name}`, does: "The tick writes in the set that you approved it. The loop of the laptop then gives its lanes to workers." });
      return phase === "running" ? offer("hold-set", { set: name }, { button: "Hold", about: `Hold ${name}`, title: `Hold ${name}`, does: "The tick writes in the set that you hold it. No lane that has not started starts. A lane at work goes on." }) : null;
    },
    task(set, from, { label, title }) {
      const isFrom = ({ wave, repository }) => wave === from.wave && repository === from.repository;
      const open = openPlaces(set);
      if (set.phase === "over" || !open.some(isFrom)) return [];
      const places = open.filter((place) => place.repository === from.repository && !isFrom(place));
      const key = [from.repository, from.wave];
      const late = "The tick refuses it when the lane of the task has started, or when another task sets the order.";
      return [
        offer("move-task", { task: label, set: set.name }, { key, button: "Move", about: `Move ${label} to another wave`, title: `Move ${label}`, text: title, does: late, choices: [{ name: "place", label: `From ${placeText(from).toLowerCase()} to`, options: places.map((place) => ({ text: placeText(place), fields: place })) }] }),
        offer("drop-task", { task: label, set: set.name }, { key, button: "Take out", about: `Take out ${label} from ${set.name}`, title: `Take ${label} out of ${set.name}`, text: title, does: "The task stays open in its plan. The tick refuses it when the lane of the task has started." }),
      ].filter(Boolean);
    },
    add({ label, title }) {
      if (setOf(label)) return null;
      const options = openSets
        .flatMap((set) => [{ text: `${set.name}, in the wave that the tick picks`, fields: { set: set.name } }, ...openPlaces(set).map((place) => ({ text: `${set.name}, ${placeText(place).toLowerCase()}`, fields: { set: set.name, ...place } }))]);
      return offer("add-task", { task: label }, { button: "Add to a set", about: `Add to a set: ${label}`, title: `Add ${label} to a set`, text: title, does: "The tick refuses it when the task would go before one that it follows, or when a lane of that wave owns its files.", choices: [{ name: "place", label: "To", options }] });
    },
    worker(name) {
      const tasks = unfinished(name);
      const others = poolOf(name).filter((other) => other !== name);
      const busy = (other) => unfinished(other).length;
      const known = (other) => Boolean(value(state?.workers?.[other]));
      const options = others.map((other) => ({ busy: busy(other), text: `${other}, ${!known(other) ? "not read" : busy(other) ? `${busy(other)} open` : "free"}`, fields: { to: other } })).sort((a, b) => a.busy - b.busy);
      return [
        tasks.length > 0 && offer("ask-worker", { worker: name, ask: "push" }, { button: "Ask for a push", about: `Ask for a push from ${name}`, title: `Ask ${name} for a push`, does: "The laptop asks the worker to commit and push what it has." }),
        offer("ask-worker", { worker: name, ask: "status" }, { button: "Ask for its state", about: `Ask for its state: ${name}`, title: `Ask ${name} for its state`, does: "The laptop asks the worker to say where it is with its task." }),
        tasks.length > 0 && offer("reassign", { from: name }, { button: "Give its task to another", about: `Give its task to another: ${name}`, title: `Give a task of ${name} to another`, does: `The laptop posts the task to the other worker, and takes it from ${name}.`, choices: [{ name: "task", label: "Task", options: tasks.map((task) => ({ text: task, fields: { task } })) }, { name: "to", label: "To", options }] }),
      ].filter(Boolean);
    },
    skill: () => offer("run-skill", {}, { button: "Run a skill", about: "Run a skill on the laptop", title: "Run a skill", does: "The laptop runs the skill.", choices: [{ name: "skill", label: "Skill", options: documents.skills.run.map((skill) => ({ text: `/${skill}`, fields: { skill } })) }] }),
    kept: Object.entries(documents.skills.ask).map(([skill, reason]) => ({ skill, reason })),
  };
}

// The command of an offer with what a person picked and typed: `picked` holds the number of the option of each choice.
export function fill({ command, fields, choices, types }, { picked = {}, answer = "", note = "" }) {
  return Object.assign({ command, ...fields }, ...choices.map(({ name, options }) => options[picked[name] ?? 0].fields), types && { answer }, note !== "" && { note });
}

// What is wrong with the typed words, in words for the person who typed them: { field, text }, or null.
export function typedWrong({ types }, { answer = "", note = "" }) {
  const hidden = (text) => /\p{C}/u.test(text);
  const wrong = (field, text) => ({ field, text });
  if (types && !answer.trim()) return wrong("answer", "Write an answer.");
  for (const [field, text, most] of [["answer", types ? answer : "", LINE_LENGTH], ["note", note, NOTE_LENGTH]]) {
    if (hidden(field === "note" ? text.replaceAll("\n", "") : text)) return wrong(field, `The ${field} holds a hidden character, such as a tab or the joint inside an emoji. Take it out.`);
    if (text.length > most) return wrong(field, `The ${field} has ${text.length} characters, and the most is ${most}. Make it shorter.`);
  }
  return null;
}

// ---- The two ways to send

// GitHub's own form for a new file, filled in: { address }, or { wrong } when no browser or server takes one that long.
export function formAddress(github, id, text) {
  const address = `${repositoryLink(github)}/new/main?filename=${encodeURIComponent(fileOf(id))}&value=${encodeURIComponent(text)}`;
  return address.length > MOST_ADDRESS ? { wrong: "The words are too long for GitHub's form. Make the answer or the note shorter, or send it with a token." } : { address };
}

export const isToken = (text) => /^github_pat_[A-Za-z0-9_]{20,240}$/.test(text);

// The one call that writes the file with a token. With no `sha` in it, GitHub never writes over a file that is there.
export function tokenCall(github, id, text, token) {
  const { command } = JSON.parse(text);
  return {
    address: `https://api.github.com/repos/${github}/contents/${fileOf(id)}`,
    options: {
      method: "PUT",
      headers: { "Accept": "application/vnd.github+json", "Authorization": `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28" },
      body: JSON.stringify({ message: `Command ${id}: ${command}`, branch: "main", content: btoa(String.fromCharCode(...bytesOf(text))) }),
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    },
  };
}

// What an answer of GitHub means. `status` is 0 when none came. `drop` says that the token is of no use.
export function tokenAnswer(status, github) {
  if (status === 201) return { sent: true, text: "Sent. The command is on main." };
  if (status === 401) return { drop: true, text: "GitHub does not take this token: it is wrong, or it ended. Give another one." };
  if (status === 403 || status === 404) return { text: `This token cannot write to ${github}. It needs the permission "Contents: Read and write" for that repository.` };
  if (status === 409) return { text: "Another change reached main at the same moment. Send it again." };
  if (status === 422) return { text: "GitHub did not take the file. If you sent this command before, it is there already: look at the list of commands." };
  if (status === 0) return { text: "No answer came from GitHub, so it is not known whether the command is there. Send it again: GitHub takes the same file once." };
  return { text: `GitHub answered ${status}, and the command is not there. Send it again.` };
}

// ---- What became of each command

const STATES = {
  waiting: ["Waiting", "idle"],
  started: ["Started", "work"],
  question: ["A question", "ask"],
  done: ["Done", "ok"],
  "not-done": ["Not done", "bad"],
  refused: ["Refused", "bad"],
};
const placeOf = ({ wave, repository }) => `${wave.replace(/^W/, "wave ")}${repository ? ` of ${repository}` : ""}`;
const SAYS = {
  "answer": ({ to, answer }) => `Answer to ${to.replace("/", ", ")}: ${answer}`,
  "start-set": ({ set }) => `Start ${set}`,
  "hold-set": ({ set }) => `Hold ${set}`,
  "move-task": ({ task, set, ...place }) => `Move ${task} to ${placeOf(place)}, in ${set}`,
  "add-task": ({ task, set, ...place }) => `Add ${task} to ${set}${place.wave ? `, in ${placeOf(place)}` : ""}`,
  "drop-task": ({ task, set }) => `Take ${task} out of ${set}`,
  "ask-worker": ({ worker, ask }) => (ask === "push" ? `Ask ${worker} for a push` : `Ask ${worker} for its state`),
  "reassign": ({ task, from, to }) => `Give ${task} of ${from} to ${to}`,
  "run-skill": ({ skill }) => `Run /${skill}`,
};
export const sayOf = ({ command, fields }) => SAYS[command](fields);

const timeOf = (id) => id.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z.*$/, "$1-$2-$3T$4:$5:$6Z");
const NOT_ENDED = ["question", "started", "waiting"];

export function commands(state, offers = makeOffers(state)) {
  const { value, unknown } = known(state?.commands);
  const list = (value?.list ?? []).map(({ id, wrong, record, note = null, ...command }) => {
    const [word, tone] = STATES[record.state];
    const text = wrong ? "A file that is no command" : sayOf(command);
    const says = record.text || (record.state === "waiting" && wrong ? `The tick will refuse it: ${wrong}.` : null);
    return {
      id,
      state: record.state,
      chip: { word, tone },
      text,
      note,
      says,
      sentAt: timeOf(id),
      at: record.at,
      link: fileLink(offers.github, fileOf(id)),
      answer: record.state === "question" ? offers.answer(id, says, null, `the question of: ${text}`) : null,
    };
  });
  const open = NOT_ENDED.flatMap((is) => list.filter((one) => one.state === is));
  const count = (is, words) => {
    const number = open.filter((one) => one.state === is).length;
    return number && `${number} ${words}`;
  };
  const parts = [count("question", "with a question"), count("started", "started"), count("waiting", "waiting")].filter(Boolean);
  return { title: value ? (parts.length ? `Commands: ${parts.join(", ")}` : "No command is open") : "The commands are unknown", unknown, open, ended: list.filter((one) => !open.includes(one)), strange: value?.strange ?? 0 };
}

export const commitOf = (github, answer) => commitLink(github, answer?.commit?.sha);
