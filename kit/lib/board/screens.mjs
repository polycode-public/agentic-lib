// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Turns the state file into what each screen of the page says. It touches no document and no clock, so the tests
// and the page run the same code. The build puts this file in the page, so it imports nothing.
//
// A chip is { word, tone }: the tone picks a colour, and the word says the same thing without it.

const LABEL = "[A-Z]{1,6}[0-9]+[a-z]?";
const SHA = "[0-9a-f]{7,40}";
const QUIET_MINUTES = 60;
const COPY_IS_OLD_AFTER = 30 * 60;

const chip = (word, tone) => ({ word, tone });
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const count = (number, one, many) => (number === 0 ? `no ${many ?? `${one}s`}` : plural(number, one, many));
const secondsBetween = (from, to) => (new Date(to) - new Date(from)) / 1000;

export function agoText(at, now) {
  const seconds = Math.max(0, Math.round(secondsBetween(at, now)));
  if (seconds < 90) return `${plural(seconds, "second")} ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 120) return `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} hours ago` : `${Math.round(hours / 24)} days ago`;
}

// What one reading holds: { value, unknown }. `unknown` says why the value is not known now, and `at` in it is the
// time of the last good value, which `value` still holds.
export function known(reading) {
  if (!reading) return { value: null, unknown: { cause: "the state file does not have it", at: null } };
  const { at, value, unknown } = reading;
  return { value: value ?? null, unknown: unknown ? { cause: unknown.cause, at } : null };
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isReading = (value) => isObject(value) && "at" in value && "value" in value;
const readingsIn = (value, path = "") => {
  if (isReading(value)) return [{ path, ...value }];
  return isObject(value) ? Object.entries(value).flatMap(([key, own]) => readingsIn(own, path ? `${path}, ${key}` : key)) : [];
};

// Which commit the page read and when, and whether that is old. A part that its last read did not reach is as old
// as its own time, so the oldest part is the age of the page. The board can be read alone, so it has its own time
// when it is newer.
export function freshness(state, now, { answers = true } = {}) {
  if (!state?.read) return { at: null, commit: null, commitLink: null, changed: [], old: true, reasons: ["There is no state file yet."] };
  const { commit, everySeconds = null, error = null } = state.page ?? {};
  const times = readingsIn({ ...state, page: null })
    .filter(({ at, unknown }) => at && !unknown)
    .map(({ at }) => at)
    .sort();
  const at = times[0] ?? state.read.at;
  const { value, unknown } = known(state.board);
  const boardAt = value && !unknown && secondsBetween(at, state.board.at) > 60 ? state.board.at : null;
  const old = secondsBetween(at, now) > (everySeconds ? everySeconds * 3 : COPY_IS_OLD_AFTER);
  const reasons = [];
  if (!answers) reasons.push("`bin/board` does not answer, so nothing new arrives.");
  if (error) reasons.push(`The last read failed: ${error.cause}.`);
  if (!everySeconds) reasons.push("This is a copy. It changes only when a new one is written.");
  const { sha = null, onOrigin = false, changed = [] } = known(commit).value ?? {};
  return { at, boardAt, commit: sha, commitLink: onOrigin ? commitLink(githubOf(state, "supervisor"), sha) : null, changed, everySeconds, old: old || !answers || Boolean(error), reasons };
}

export const unknowns = (state) =>
  readingsIn(state ?? {})
    .filter(({ unknown }) => unknown)
    .map(({ path, at, unknown }) => ({ what: path.replace(/^page, /, ""), at, cause: unknown.cause }));

// ---- Links. An address is made only from parts that pass a check here. A part that was not read, or that is on the
// laptop alone, gives null, and the page shows its text with no link.

const GITHUB = "https://github.com/";
const SESSION = /^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]+$/;
const ITEM = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(?:pull|issues|actions\/runs)\/[0-9]+$/;
const STEP = /^[\p{L}\p{N} _.,@+~()'&=#-]+$/u;
const PLAIN_STEP = /^[\w.@+~-]+$/;
const LOCAL = /(^|\/)(target|node_modules)(\/|$)|^\.claude\/worktrees(\/|$)/;

const isPath = (path, step = STEP) => typeof path === "string" && path.split("/").every((part) => step.test(part) && !/^\.+$/.test(part));
const isName = (name) => /^[\w.-]+\/[\w.-]+$/.test(name ?? "") && isPath(name);
const encoded = (path) => path.split("/").map(encodeURIComponent).join("/");

export const sessionLink = (url) => (typeof url === "string" && SESSION.test(url) ? url : null);
export const safeLink = (url) => (typeof url === "string" && isName(url.match(ITEM)?.[1]) ? url : null);
export const repositoryLink = (github) => (isName(github) ? `${GITHUB}${github}` : null);
export const branchLink = (github, branch) => (isName(github) && isPath(branch) ? `${GITHUB}${github}/tree/${encoded(branch)}` : null);
export const commitLink = (github, sha) => (isName(github) && /^[0-9a-f]{7,40}$/.test(sha ?? "") ? `${GITHUB}${github}/commit/${sha}` : null);
export function fileLink(github, path) {
  const folder = typeof path === "string" && path.endsWith("/");
  const bare = folder ? path.slice(0, -1) : path;
  return isName(github) && isPath(bare) ? `${GITHUB}${github}/${folder ? "tree" : "blob"}/main/${encoded(bare)}` : null;
}

// An address that a text holds. What a placeholder or an ellipsis leaves of an address is another address.
export function addressLink(text) {
  const host = text.match(/^https:\/\/((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/?#][\w.~:/?#@!$&'+,;=%-]*)?$/)?.[1];
  if (!host || /\.\.|\/\.(\/|$)/.test(text)) return null;
  return /(^|\.)claude\.ai$/.test(host) ? sessionLink(text) : text;
}

const repositoryOf = (state, name) => (Object.hasOwn(state?.repositories ?? {}, name ?? "") ? state.repositories[name] : null);
const githubOf = (state, name) => repositoryOf(state, name)?.github ?? null;
const named = (state, name) => ({ text: name, link: repositoryLink(githubOf(state, name)) });

// A file of this repository, on main. The page can read one that was not pushed.
const ownFile = (state, file) => (known(state?.page?.commit).value?.notOnOrigin?.includes(file) ? null : fileLink(githubOf(state, "supervisor"), file));

// The line of a row is right only in the commit that the page read, and only when GitHub has that commit.
function rowLink(state, row) {
  const github = githubOf(state, "supervisor");
  if (!row || !isName(github)) return null;
  const { sha, onOrigin, changed = [] } = known(state.page?.commit).value ?? {};
  return onOrigin && !changed.includes("NEXT.md") && commitLink(github, sha) ? `${GITHUB}${github}/blob/${sha}/NEXT.md?plain=1#L${row.line}` : ownFile(state, "NEXT.md");
}

// The row of a label, or the one plan that lists it when it is not on the board.
function labelLink(state, label) {
  const row = known(state?.board).value?.rows.find((one) => one.label === label);
  if (row) return rowLink(state, row);
  const holders = (known(state?.plans).value ?? []).filter(({ tasks }) => tasks.some((task) => task.label === label));
  return holders.length === 1 ? ownFile(state, holders[0].file) : null;
}

// The repositories that the field of a row lists. A field in other words, such as "all public repositories", names none.
const repositoriesIn = (state, text) =>
  String(text ?? "")
    .split(/(, | and )/)
    .map((part, index) => (index % 2 || !repositoryOf(state, part) ? { text: part, link: null } : named(state, part)));
function onlyGithub(state, text) {
  const names = String(text ?? "").split(/, | and /).filter((name) => repositoryOf(state, name));
  return names.length === 1 ? githubOf(state, names[0]) : null;
}

const workLink = (value) => ({ text: value?.github?.split("/")[1] ?? null, link: repositoryLink(value?.github) });
const workerLinks = (state, name) => {
  const { value } = known(state.workers?.[name]);
  return { session: sessionLink(value?.session), work: workLink(value) };
};

// A piece of code that is a path beside this repository, a tracking document, a branch on origin or a repository.
function codeLink(state, text) {
  if (text.startsWith("https://")) return addressLink(text);
  const [, folder, path = ""] = text.match(/^\.\.\/([\w.-]+)(?:\/(.*))?$/) ?? [];
  if (folder) {
    const github = Object.values(state.repositories ?? {}).find((one) => one.folder === folder)?.github;
    if (path === "") return repositoryLink(github);
    return isPath(path.replace(/\/$/, ""), PLAIN_STEP) && !LOCAL.test(path) ? fileLink(github, path) : null;
  }
  const documents = ["NEXT.md", ...[state.plans, state.waveSets].flatMap((reading) => (known(reading).value ?? []).map(({ file }) => file))];
  if (documents.includes(text)) return ownFile(state, text);
  const holders = Object.values(state.repositories ?? {}).filter(({ branches }) => known(branches).value?.some(({ name, onOrigin }) => onOrigin && name === `origin/${text}`));
  if (holders.length === 1) return branchLink(holders[0].github, text);
  const githubs = [...Object.values(state.repositories ?? {}), ...Object.values(state.workers ?? {}).map((reading) => known(reading).value ?? {})].map(({ github }) => github);
  return repositoryLink(githubs.find((github) => github === text || github?.split("/")[1] === text));
}

const REFERENCE = new RegExp(`(https:\\/\\/\\S+|(?<![\\w&/#-])(?:(?:PR|[Pp]ull request|[Ii]ssue|[Aa]larm)s? )?#[0-9]+\\b|(?<![\\w/.#-])${LABEL}\\b(?![-/]))`);

// Which repository a number is of: the one that is named before it, that of the open alarm with the number, else the one of the row.
// The second number of "PRs #1 and #2" is of the same kind as the first.
function numberOf(state, token, before, last, github) {
  const kind = token.match(/^[a-z]+/i)?.[0].toLowerCase();
  if (!kind && last && /^(, | and |, and )$/.test(before)) return { ...last, number: token.slice(1) };
  const number = token.split("#")[1];
  const own = githubOf(state, before.match(/(?<![\w-])([a-z]+) \(?$/)?.[1]);
  const pull = kind?.startsWith("p") ?? false;
  // The same number can be an alarm in two repositories: then the row's own repository decides.
  const alarms = pull ? [] : (known(state.alarms).value ?? []).filter((one) => String(one.number) === number);
  return { github: own ?? (alarms.length === 1 ? alarms[0].github : github), pull, number };
}

function textPieces(text, state, github) {
  const parts = text.split(REFERENCE);
  let last = null;
  return parts.flatMap((part, index) => {
    if (index % 2 === 0) return [{ text: part, kind: "text" }];
    if (part.startsWith("https://")) {
      last = null;
      const address = part.replace(/[).,;:!?'"\]]+$/, "");
      const rest = part.slice(address.length);
      const link = rest.includes("..") ? null : addressLink(address);
      return link ? [{ text: address, kind: "text", link }, { text: rest, kind: "text" }] : [{ text: part, kind: "text" }];
    }
    if (!part.includes("#")) {
      last = null;
      return [{ text: part, kind: "text", link: labelLink(state, part) }];
    }
    last = numberOf(state, part, parts[index - 1], last, github);
    return [{ text: part, kind: "text", link: isName(last.github) ? `${GITHUB}${last.github}/${last.pull ? "pull" : "issues"}/${last.number}` : null }];
  });
}

// The pieces of a Markdown sentence that the page shows in another type or as a link: [{ text, kind, link }]. With no
// state there is no link. `github` is the repository of a number that names none.
export const pieces = (text, state = null, github = null) =>
  String(text ?? "")
    .split(/(`[^`]+`|\*\*[^*]+\*\*)/)
    .flatMap((part) => {
      if (/^`[^`]+`$/.test(part)) return [{ text: part.slice(1, -1), kind: "code", link: state && codeLink(state, part.slice(1, -1)) }];
      if (/^\*\*[^*]+\*\*$/.test(part)) return [{ text: part.slice(2, -2), kind: "strong" }];
      return state ? textPieces(part, state, github) : [{ text: part, kind: "text" }];
    })
    .filter((piece) => piece.text)
    .map(({ link, ...piece }) => (link ? { ...piece, link } : piece));

// ---- What waits for the operator

const needOf = ({ section, blocked }) => {
  if (section === "Machine-ask") return "A session does it, with your yes or your sign-in";
  return section === "Blocked" ? `Blocked: ${blocked}` : "A step of yours";
};
const laterThan = (waiting, now) => /^\d{4}-\d{2}-\d{2}/.test(waiting ?? "") && new Date(waiting.slice(0, 10)) > now;

export function questions(state, now) {
  const { value, unknown } = known(state.board);
  const rows = value?.rows ?? [];
  const asked = (state.questions ?? []).map((question) => {
    if (question.from === "worker") {
      const { worker, task, text, pushedAt, branch, tip } = question;
      const { value: own } = known(state.workers?.[worker]);
      return { id: `${worker} ${task}`, to: `${worker}/${task}`, kind: "worker", name: worker, title: text, need: "Asked in the report of ", report: { text: task, link: commitLink(own?.github, tip) }, at: pushedAt, link: branchLink(own?.github, branch), github: githubOf(state, own?.repository), ...workerLinks(state, worker) };
    }
    const row = rows.find(({ label }) => label === question.label);
    return { id: question.label, to: question.label, kind: "board", name: question.label, title: question.title, need: needOf(question), waiting: question.waiting, at: null, link: rowLink(state, row), github: onlyGithub(state, row?.repository) };
  });
  const later = asked.filter(({ waiting }) => laterThan(waiting, now));
  const open = asked.filter((question) => !later.includes(question));
  const held = rows.filter(({ blocked }) => open.some(({ name, kind }) => kind === "board" && new RegExp(`\\b${name}\\b`).test(blocked ?? ""))).map(({ label }) => label);
  const tasks = open.filter(({ kind }) => kind === "board").length;
  const parts = [tasks && plural(tasks, "task"), open.length - tasks && plural(open.length - tasks, "question")].filter(Boolean);
  const title = open.length ? `${parts.join(" and ")} ${open.length === 1 ? "waits" : "wait"} for you` : "Nothing waits for you";
  const workersUnread = Object.entries(state.workers ?? {}).filter(([, reading]) => reading.unknown).map(([name]) => name);
  return {
    title: unknown && !open.length ? "What waits for you is unknown" : title,
    holds: open.length ? (held.length ? `${held.join(", ")} cannot go on without them` : "No other task on the board is blocked by them") : null,
    open,
    later,
    unknown,
    workersUnread,
  };
}

// ---- Wave sets

// The first sentence that starts with the name of a worker gives the lanes: "harbour AB1, AB2; anvil AB3 (1)".
export function lanesOf(line, workers) {
  const names = workers.filter((name) => /^[a-z]+$/.test(name)).join("|");
  if (!line || !names) return [];
  const body = line.match(new RegExp(`(?:^|[.:] )((?:${names}) .*?)(?=\\. [A-Z]|\\.?$)`))?.[1];
  if (!body) return [];
  return body.split(new RegExp(`[;,] (?=(?:${names}) )`)).map((lane) => {
    const worker = lane.split(" ")[0];
    const text = lane.slice(worker.length + 1);
    const labelled = new RegExp(`^${LABEL}\\b`).test(text);
    const tasks = labelled ? text.split(new RegExp(`, (?=${LABEL}\\b)`)).map((task) => task.match(new RegExp(`^(${LABEL}) ?(.*)$`))).map(([, label, note]) => ({ label, note })) : [];
    return { worker, tasks, text: labelled ? null : text };
  });
}

// What a state line lists after "Landed:", each with its commit.
export function landedIn(line) {
  const body = line?.match(/Landed: (.*?)(?=\. [A-Z]|\.?$)/)?.[1] ?? "";
  return [...body.matchAll(new RegExp(`(?:^|, (?:and )?)(.*?) \\((${SHA})\\)`, "g"))].map(([, what, sha]) => {
    const [, label = null, note = what] = what.match(new RegExp(`^(${LABEL})(?: (.*))?$`)) ?? [];
    return { label, note: label ? (note === what ? "" : note) : what, sha };
  });
}

const landingOf = ({ label, note }, landed) => landed.find((one) => one.label === label && (one.note === note || !one.note || !note)) ?? null;

const titlesOf = (state) => {
  const titles = {};
  for (const plan of known(state.plans).value ?? []) for (const { label, title } of plan.tasks) titles[label] = title;
  for (const { label, title } of known(state.board).value?.rows ?? []) titles[label] = title;
  return titles;
};

const mergedAt = (lines) => lines.map((line) => line?.match(/\b[Mm]erged at (\S+)/)?.[1].replace(/[*.,;]+$/, "")).find(Boolean) ?? null;

// The tasks of a wave that did not land, as its table of lanes and its state line name them.
function openIn({ state: line, tasks = [] }, lanes, titles) {
  const landed = line?.match(/Landed: (.*?)(?=\. [A-Z]|\.?$)/)?.[1] ?? "";
  const labels = new Set([...tasks, ...lanes.flatMap((lane) => lane.tasks.map(({ label }) => label))]);
  return [...labels].filter((label) => titles[label] && !new RegExp(`\\b${label}\\b`).test(landed)).map((label) => ({ label, title: titles[label] }));
}

function waveOf({ wave, state: line, tasks }, { state, workers, titles, merged, github }) {
  const landed = landedIn(line);
  const lanes = lanesOf(line, workers).map((lane) => ({
    ...lane,
    ...workerLinks(state, lane.worker),
    tasks: lane.tasks.map((task) => {
      const landing = landingOf(task, landed);
      return { ...task, title: titles[task.label] ?? null, link: labelLink(state, task.label), sha: landing?.sha ?? null, commit: commitLink(github, landing?.sha) };
    }),
  }));
  const labels = [...new Set(lanes.flatMap(({ tasks }) => tasks.map(({ label }) => label)))];
  const open = new Set(lanes.flatMap(({ tasks }) => tasks.filter(({ sha }) => !sha).map(({ label }) => label)));
  const done = labels.length - open.size;
  const tally = labels.length ? `${done} of ${labels.length} landed` : null;
  const own = { wave, name: wave.replace(/^W/, "Wave "), line, lanes, tally, open: openIn({ state: line, tasks }, lanes, titles).map((task) => ({ ...task, link: labelLink(state, task.label) })) };
  const word = line?.match(/^[a-z]+/)?.[0];
  if (!line) return { ...own, chip: chip("Not stated", "idle"), note: "it has no state line" };
  if (labels.length && open.size === 0) return { ...own, chip: chip("Landed", "ok"), note: tally };
  if (word === "done" || word === "landed") return { ...own, chip: chip(word === "done" ? "Done" : "Landed", "ok"), note: line.match(/^\w+ on (\d{4}-\d{2}-\d{2})/)?.[1] ?? tally };
  if (word === "gated") {
    const sha = line.match(new RegExp(SHA))?.[0].slice(0, 9) ?? null;
    return { ...own, chip: chip("Gated", "ok"), note: sha, noteLink: commitLink(github, sha) };
  }
  if (word === "pending") return { ...own, chip: chip("Waits", "idle"), note: tally };
  if (word === "building") return merged ? { ...own, chip: chip("Merged", "ok"), note: "its line still says building" } : { ...own, chip: chip("Building", "work"), note: tally };
  return { ...own, chip: chip("Not stated", "idle"), note: "read its state line" };
}

function gateStep(lines, github) {
  const found = lines.flatMap((line) => [...(line ?? "").matchAll(new RegExp(`\\bgate (passed|failed) on (${SHA})|^gated (${SHA})`, "g"))]).at(-1);
  if (!found) return { name: "Gate", chip: chip("Not stated", "idle"), note: "no state line gives a result" };
  const [, result = "passed", sha, gated] = found;
  return { name: "Gate", chip: result === "passed" ? chip("Passed", "ok") : chip("Failed", "bad"), note: `on ${(sha ?? gated).slice(0, 9)}`, link: commitLink(github, sha ?? gated) };
}

function pullStep(set, lines, repository) {
  const name = "Pull request";
  const { value, unknown } = known(repository?.pulls);
  const open = (value ?? []).find(({ branch }) => branch.startsWith(`claude/${set}-`));
  if (open && !unknown) return { name, chip: chip("Open", "work"), note: `#${open.number}, ${open.merge.toLowerCase()}`, link: safeLink(open.url) };
  const number = lines.map((line) => line?.match(/[Pp]ull request #(\d+)/)?.[1]).find(Boolean);
  const merged = mergedAt(lines);
  const link = number && isName(repository?.github) ? `${GITHUB}${repository.github}/pull/${number}` : null;
  if (merged) return { name, chip: chip("Merged", "ok"), note: [number && `#${number}`, `at ${merged}`].filter(Boolean).join(" "), link };
  if (unknown) return { name, chip: chip("Unknown", "bad"), note: unknown.cause };
  return number ? { name, chip: chip("Not open", "idle"), note: `#${number} is closed or merged`, link } : { name, chip: chip("None yet", "idle"), note: "one push for the set" };
}

function prodStep(repository, status, lines) {
  const said = (status ?? "").match(new RegExp(`\\b${repository} is live and proven(?: since (\\S+ \\S+Z))?`));
  if (said || lines.some((line) => /\blive and proven\b/i.test(line ?? ""))) return { name: "Prod", chip: chip("Live", "ok"), note: said?.[1] ? `since ${said[1]}` : "live and proven" };
  return { name: "Prod", chip: chip("Not stated", "idle"), note: "the set does not say that it is live" };
}

// Whether a set is running, held or over. The last of "approved" and "held" in its status decides, and a set that was
// never approved is held.
function phaseOf(status, roads) {
  if (roads.length && roads.every(({ live }) => live)) return "over";
  const words = [...(status ?? "").matchAll(/\b(approved|held)(?: and started)? (\d{4}-\d{2}-\d{2})/gi)].sort((a, b) => a[2].localeCompare(b[2]));
  if (words.length) return words.at(-1)[1].toLowerCase() === "held" ? "held" : "running";
  return roads.some(({ waves }) => waves.some(({ chip: { tone } }) => tone !== "idle")) ? "running" : "held";
}

export function waveSets(state) {
  const { value, unknown } = known(state.waveSets);
  const workers = Object.keys(state.workers ?? {});
  const titles = titlesOf(state);
  const rows = known(state.board).value?.rows ?? [];
  const sets = (value ?? []).map((set) => {
    const names = [...new Set(set.waves.map(({ repository }) => repository))];
    const roads = names.map((repository) => {
      const own = set.waves.filter((wave) => wave.repository === repository);
      const lines = own.map(({ state: line }) => line);
      const merged = Boolean(mergedAt(lines));
      const read = repositoryOf(state, repository);
      const pull = pullStep(set.name, lines, read);
      // The commits of a set are on the laptop until its one push.
      const pushed = merged || Boolean(pull.link) || (known(read?.branches).value ?? []).some(({ name }) => name.startsWith(`origin/claude/${set.name}-`));
      const github = pushed ? read?.github : null;
      const waves = own.map((wave) => waveOf(wave, { state, workers, titles, merged, github }));
      const end = [gateStep(lines, github), pull, prodStep(repository, set.status, lines)];
      return { repository, github: read?.github ?? null, link: repositoryLink(read?.github), waves, end, live: end[2].chip.word === "Live" };
    });
    const left = rows.filter(({ waveSet }) => waveSet?.split(" ")[0] === set.name).map((row) => ({ label: row.label, link: rowLink(state, row) }));
    const waiting = roads.filter(({ live }) => !live);
    const place = ({ repository, waves }) => {
      const now = waves.find((wave) => wave.chip.tone !== "ok");
      return now ? `${repository} is on ${now.name.toLowerCase()} of ${waves.length}` : `${repository} has its waves landed`;
    };
    return {
      name: set.name,
      file: set.file,
      link: ownFile(state, set.file),
      status: set.status,
      phase: phaseOf(set.status, roads),
      title: roads.length === 0 ? "it has no waves" : waiting.length === 0 ? `live in ${names.join(" and ")}` : waiting.map(place).join(", "),
      left,
      roads,
      command: waiting.length && /^[a-z]+$/.test(set.name ?? "") ? `/collab-loop ${set.name}` : null,
    };
  });
  return { sets, unknown };
}

// ---- The repositories

export function repositories(state) {
  const rows = Object.entries(state.repositories ?? {}).map(([name, own]) => {
    const branches = known(own.branches);
    const ahead = (branches.value ?? []).filter(({ state: place }) => place === "ahead" || place === "unknown");
    const main = known(own.main);
    const onOrigin = (name) => (branches.value ?? []).some((branch) => branch.onOrigin && branch.name === `origin/${name}`);
    const placeOf = (branch) => (branch.onOrigin ? "" : onOrigin(branch.name) ? ", on the laptop" : ", on the laptop alone");
    const part = (reading, of) => ({ ...known(reading), list: (known(reading).value ?? []).map(of) });
    return {
      name,
      github: own.github,
      link: repositoryLink(own.github),
      branches: { ...branches, list: ahead.map((branch) => ({ text: branch.name, note: branch.state === "unknown" ? "not compared with main" : `${branch.ahead} ahead${placeOf(branch)}`, link: branch.onOrigin ? branchLink(own.github, branch.name.replace(/^origin\//, "")) : null })) },
      pulls: part(own.pulls, ({ number, title, url, merge, draft }) => ({ text: `#${number} ${title}`, note: draft ? "draft" : merge.toLowerCase(), link: safeLink(url) })),
      runs: part(own.runs, ({ id, workflow, branch, status }) => ({ text: `${workflow} on ${branch}`, note: status.replaceAll("_", " "), link: isName(own.github) && /^[0-9]+$/.test(id) ? `${GITHUB}${own.github}/actions/runs/${id}` : null })),
      main: { ...main, sha: main.value?.sha.slice(0, 7) ?? null, at: main.value?.committedAt ?? null, subject: main.value?.subject ?? null, link: commitLink(own.github, main.value?.sha) },
    };
  });
  const isQuiet = (row) => [row.branches, row.pulls, row.runs].every(({ list, unknown }) => list.length === 0 && !unknown) && !row.main.unknown;
  const moving = rows.filter((row) => !isQuiet(row));
  const total = (key) => moving.reduce((sum, row) => sum + row[key].list.length, 0);
  const unread = moving.some((row) => [row.branches, row.pulls, row.runs, row.main].some(({ unknown }) => unknown));
  return {
    title: rows.length === 0 ? "The repositories are unknown" : `${count(total("pulls"), "pull request")} open, ${count(total("runs"), "run")} going${unread ? ", and a part is unknown" : ""}`,
    moving,
    quiet: rows.filter(isQuiet).map(({ name, link, main }) => ({ name, link, sha: main.sha, commit: main.link })),
  };
}

// ---- The workers

// The titles of the rows that a task is for: its slug starts with a label, or the board names the slug and the worker.
function rowsOf(slug, worker, titles, rows) {
  const label = slug.match(/^([a-z]{1,6}[0-9]+[a-z]?)(?=-|$)/)?.[1].toUpperCase();
  if (titles[label]) return `${label}: ${titles[label]}`;
  const named = rows.filter(({ inFlight }) => inFlight?.includes(`\`${slug}\``) && inFlight.includes(worker));
  if (named.length === 1) return `${named[0].label}: ${named[0].title}`;
  return named.length ? `${slug}, for ${named.map((row) => row.label).join(", ")}` : slug;
}

function workerOf(name, reading, { state, titles, rows, now }) {
  const { value, unknown } = known(reading);
  if (!value) return { name, group: "look", chip: chip("Unknown", "bad"), task: unknown.cause, at: null, unknown, ...workerLinks(state, name) };
  // A state file of an earlier version has no `now`, and then the first task that is not done stands for it.
  const at = value.now === undefined ? value.tasks.findIndex(({ status }) => status !== "done") : value.tasks.findIndex(({ task }) => task === value.now);
  const task = value.tasks[at] ?? (value.now === undefined ? value.tasks.at(-1) : null) ?? null;
  const later = task ? value.tasks.slice(value.tasks.indexOf(task) + 1).filter(({ status }) => !["done", "not-done"].includes(status)) : [];
  // A worker goes on after a task that it could not do, and the question of that task stays open.
  const stopped = value.tasks.filter((one) => one !== task && one.status === "not-done");
  const { state: setup, changed = [], cause } = value.setup;
  const product = named(state, value.repository);
  const own = {
    name,
    unknown,
    ...workerLinks(state, name),
    sessionNote: value.session === undefined ? "the state file does not have it" : "no commit that was read names one",
    slug: task?.task ?? null,
    task: task ? rowsOf(task.task, name, titles, rows) : "No task",
    at: task?.pushedAt ?? null,
    postedAt: value.postedAt,
    branch: task?.branch ?? null,
    tip: { text: task?.tip ?? null, link: commitLink(value.github, task?.tip) },
    base: { text: task?.base ?? null, link: branchLink(value.github, task?.base) },
    product,
    github: githubOf(state, value.repository),
    link: task?.tip ? branchLink(value.github, task.branch) : null,
    queue: later.map(({ task: next }) => next),
    questions: [...stopped, ...(task ? [task] : [])].flatMap(({ questions = [] }) => questions),
    setup: { needed: "Needs its setup again", current: "Current" }[setup] ?? `Unknown: ${cause}`,
    changed: changed.map((file) => ({ text: file, link: fileLink(githubOf(state, value.repository), file) })),
    needsSetup: setup === "needed",
  };
  const minutes = (at) => (at ? secondsBetween(at, now) / 60 : Infinity);
  if (!task) return { ...own, group: "free", chip: chip("Free", "ok") };
  if (task.status === "done") return { ...own, group: "free", chip: chip("Done", "ok") };
  if (!task.tip) return minutes(value.postedAt) >= QUIET_MINUTES ? { ...own, group: "look", chip: chip("No push yet", "ask"), why: "its task was sent more than an hour ago, and nothing came" } : { ...own, group: "busy", chip: chip("No push yet", "idle") };
  if (task.status === "wip") return minutes(task.pushedAt) >= QUIET_MINUTES ? { ...own, group: "look", chip: chip("Quiet", "ask"), why: "its last push is more than an hour old" } : { ...own, group: "busy", chip: chip("Building", "work") };
  if (task.status === "not-done") return { ...own, group: "look", chip: chip("Stopped, not done", "ask"), why: "it ended its task and says that the task is not done" };
  return { ...own, group: "look", chip: chip("No status", "ask"), why: "its last commit gives no status" };
}

export function workers(state, now) {
  const titles = titlesOf(state);
  const rows = known(state.board).value?.rows ?? [];
  const order = ["busy", "look", "free"];
  const list = Object.entries(state.workers ?? {})
    .map(([name, reading]) => workerOf(name, reading, { state, titles, rows, now }))
    .sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || (b.at ?? "").localeCompare(a.at ?? "") || a.name.localeCompare(b.name));
  const of = (group) => list.filter((worker) => worker.group === group);
  const setups = list.filter(({ needsSetup }) => needsSetup).length;
  return {
    list,
    busy: of("busy"),
    look: of("look"),
    free: of("free"),
    title: list.length === 0 ? "The workers are unknown" : `${plural(of("busy").length, "worker")} busy, ${of("look").length} to look at, ${of("free").length} free`,
    setups: setups ? `${setups} of ${list.length} workers need their setup again before the next task` : null,
  };
}

// ---- What is live, and the alarms

// Each site, with the commit that it serves.
export function live(state) {
  return Object.entries(state.deployments ?? {}).map(([repository, reading]) => {
    const { value, unknown } = known(reading);
    const github = githubOf(state, repository);
    const site = repositoryOf(state, repository)?.site;
    const commit = (sha) => ({ text: sha.slice(0, 9), link: commitLink(github, sha) });
    return {
      repository: named(state, repository),
      site: site ? { text: site, link: addressLink(`https://${site}/`) } : null,
      unknown,
      commit: value ? commit(value.live) : null,
      since: value?.liveSince ?? null,
      failed: value?.failed ? { commit: commit(value.failed.sha), at: value.failed.at, run: safeLink(value.failed.run) } : null,
    };
  });
}

export function alarms(state) {
  const { value, unknown } = known(state.alarms);
  const rows = known(state.board).value?.rows ?? [];
  const list = (value ?? []).map(({ number, name, url, createdAt, updatedAt }) => {
    const names = new RegExp(`#${number}\\b`);
    const boarded = rows.filter((row) => [row.title, row.source, row.waiting, row.blocked, row.inFlight].some((text) => names.test(text ?? ""))).map((row) => ({ label: row.label, link: rowLink(state, row) }));
    return { number, name, link: safeLink(url), at: createdAt, updatedAt, boarded };
  });
  const loose = list.filter(({ boarded }) => boarded.length === 0).length;
  const placed = loose ? `, ${loose} with no task on the board` : list.length === 1 ? ", on the board" : ", each on the board";
  return { list, unknown, title: unknown && !value ? "The alarms are unknown" : list.length ? `${plural(list.length, "alarm")} open${placed}` : "No alarm is open" };
}

// ---- The board and the plans

const SECTIONS = {
  "In flight": ["work", "in motion now"],
  "Machine-only": ["idle", "a session does it alone"],
  "Machine-ask": ["ask", "a session does it, with your yes or your sign-in"],
  "Human-driven": ["ask", "your own steps"],
  Blocked: ["idle", "waits for something else"],
};

export function board(state) {
  const { value, unknown } = known(state.board);
  const rows = value?.rows ?? [];
  return {
    unknown,
    coolDown: value?.coolDown ?? null,
    title: value ? `${plural(rows.length, "task")} on the board` : "The board is unknown",
    sections: Object.entries(SECTIONS).map(([name, [tone, meaning]]) => ({
      name,
      tone,
      meaning,
      rows: rows
        .filter(({ section }) => section === name)
        .map((row) => ({
          label: row.label,
          title: row.title,
          link: rowLink(state, row),
          says: row.inFlight ?? (row.blocked && `Blocked: ${row.blocked}`) ?? (row.waiting && `Waits: ${row.waiting}`) ?? null,
          github: onlyGithub(state, row.repository),
          facts: [row.owner, row.model && row.model !== "none" ? row.model : null, row.size].filter(Boolean).join(", "),
          repositories: row.repository && row.repository !== "none" ? repositoriesIn(state, row.repository) : [],
        })),
    })),
  };
}

export function plans(state) {
  const { value, unknown } = known(state.plans);
  const list = (value ?? []).map(({ file, title, held, tasks, done }) => ({ file, title, link: ownFile(state, file), held, open: tasks.length, tasks: tasks.map(({ label, title: name }) => ({ label, title: name, link: ownFile(state, file) })), onBoard: tasks.filter(({ onBoard }) => onBoard).length, done }));
  const off = list.reduce((sum, { open, onBoard }) => sum + open - onBoard, 0);
  return { unknown, list, title: value ? `${plural(list.length, "plan")}, ${count(off, "task")} not on the board` : "The plans are unknown" };
}

// ---- The measures. A row has { date | set, readAt, measures, repositories }, and each measure in it is { value }
// or { unknown: cause }.

const DAYS = 30;
const percent = (part, whole) => `${Math.round((100 * part) / whole)}%`;
const thousands = (number) => String(Math.round(number)).replace(/\B(?=(\d{3})+$)/g, ",");
const inWords = (name) => name.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
const newestFirst = (rows) => [...rows].sort((a, b) => b.date.localeCompare(a.date));

// Adds up the number fields of one measure over the repositories of each row. `unread` holds the days on which a
// repository has no value, because a sum with a part missing is not the sum.
function sumOf(rows, name) {
  const sum = {};
  const unread = new Set();
  let cells = 0;
  for (const row of rows) {
    for (const own of Object.values(row.repositories ?? {})) {
      const cell = own[name];
      if (!cell) continue;
      if (!("value" in cell)) {
        unread.add(row.date);
        continue;
      }
      cells++;
      for (const [key, value] of Object.entries(cell.value)) if (typeof value === "number") sum[key] = (sum[key] ?? 0) + value;
    }
  }
  return { sum: cells ? sum : null, unread: [...unread] };
}

const newestValue = (rows, read) => {
  for (const row of rows) {
    const cell = read(row);
    if (cell && "value" in cell) return { date: row.date, value: cell.value };
  }
  return null;
};
const ofRepository = (repository, name) => (row) => row.repositories?.[repository]?.[name];
// The newest value of a measure in any repository: { date, repository, value }. On one day the first repository wins.
function newestOfAny(rows, name, counts) {
  for (const { date, repositories = {} } of rows) {
    for (const [repository, own] of Object.entries(repositories)) if (own[name]?.value && counts(own[name].value)) return { date, repository, value: own[name].value };
  }
  return null;
}

const tile = (label, found, { figure, note }) => (found ? { label, figure: figure(found), note: note(found) } : { label, figure: null, note: "no row holds a value" });

function tilesOf(rows) {
  const summed = (label, name, shape) => {
    const { sum, unread } = sumOf(rows, name);
    return { ...tile(label, sum, shape), missing: sum && unread.length ? `A part is unknown on ${plural(unread.length, "day")}` : null };
  };
  const share = (part, whole) => ({ figure: (sum) => (sum[whole] ? percent(sum[part], sum[whole]) : "none"), note: (sum) => `${thousands(sum[part])} of ${thousands(sum[whole])}` });
  const latestPulls = newestOfAny(rows, "pullRequests", (value) => value.merged);
  const latestDeploy = newestOfAny(rows, "prodDeploys", (value) => value.succeeded);
  const time = newestValue(rows, (row) => row.measures?.workerHours);
  const start = newestValue(rows, (row) => (row.measures?.startTextOfMachine && "value" in row.measures.startTextOfMachine ? ofRepository("supervisor", "startText")(row) : null));
  const machine = start && newestValue(rows.filter(({ date }) => date === start.date), (row) => row.measures.startTextOfMachine);
  return [
    summed("pull requests merged", "pullRequests", {
      figure: ({ merged }) => thousands(merged),
      note: () => (latestPulls ? `${latestPulls.repository} on ${latestPulls.date}: ${latestPulls.value.medianHours} hours from open to merged, the middle one` : "none was merged"),
    }),
    summed("deploys to prod succeeded", "prodDeploys", { figure: ({ succeeded, runs }) => `${succeeded} of ${runs}`, note: ({ failed, cancelled }) => `${failed} failed, ${cancelled} cancelled` }),
    tile("one deploy to prod", latestDeploy, { figure: ({ value }) => `${Math.round(value.medianMinutes)} min`, note: ({ date, repository, value }) => `${repository} on ${date}, the middle one; ${Math.round(value.slowestTenthMinutes)} for the slowest tenth` }),
    summed("code commits with a test", "codeCommitsWithTest", share("withTest", "code")),
    summed("file changes to a file changed in the 7 days before", "changedAgain", share("again", "changes")),
    summed("test runs cancelled or failed", "testRuns", { figure: ({ cancelled, failed, runs }) => `${cancelled + failed} of ${runs}`, note: ({ cancelled, failed }) => `${cancelled} cancelled, ${failed} failed` }),
    summed("CI job minutes", "jobMinutes", { figure: ({ total }) => thousands(total), note: ({ cancelledRuns }) => `${thousands(cancelledRuns)} of them in runs that were cancelled` }),
    tile("of the workers' time is building", time, { figure: ({ value }) => (value.busyShare === null ? "none" : percent(value.busyShare, 1)), note: ({ date, value }) => `on ${date}: ${value.building} hours building, ${value.waiting} waiting to land, ${value.free} free` }),
    tile("that a session loads at its start", machine && start, { figure: ({ value }) => `${((value.total + machine.value.total) / 1000).toFixed(1)} KB`, note: ({ date }) => `of the supervisor and this laptop, on ${date}` }),
  ];
}

const bars = (list) => {
  const most = Math.max(0, ...list.map(({ amount }) => amount ?? 0));
  return list.map((bar) => ({ ...bar, share: bar.amount === null || most === 0 ? 0 : bar.amount / most }));
};

const measuresFile = (state, name) => ({ text: `measures/${name}.jsonl`, link: fileLink(githubOf(state, "supervisor"), `measures/${name}.jsonl`) });

const UNITS = { characters: "characters", references: "references", hours: "hours" };
const amount = (number, unit) => (unit === "share" ? percent(number, 1) : `${number >= 1000 ? thousands(number) : number} ${number === 1 ? UNITS[unit]?.replace(/s$/, "") : UNITS[unit] ?? unit}`);
const dated = ({ set, date }) => (set ? `${set} (${date})` : date);

// The findings as the page says them. `task` is the drafted task as one text to copy into a plan.
function findingsOf(state) {
  const { value, unknown } = known(state.page?.measures?.findings);
  const { list = [], dropped = [], unjudged = [] } = value ?? {};
  return {
    unknown,
    title: !value ? "Which measures are past a limit is unknown" : list.length ? `${plural(list.length, "finding")}: a measure past its limit two times in series` : "No measure is past its limit two times in series",
    list: list.map(({ id, name, unit, direction, limit, title, do: what, shows, subjects }) => ({
      id,
      name,
      title,
      limit: `The limit: ${direction} ${amount(limit, unit)} is a finding.`,
      subjects: subjects.map(({ repository, values, skipped }) => ({
        repository: repository && named(state, repository),
        values: values.map((one) => `${amount(one.value, unit)} on ${dated(one)}`),
        skipped: skipped.length ? `Passed over as unknown: ${skipped.map(dated).join(", ")}.` : null,
      })),
      task: [
        title,
        what,
        `Finding: ${name}. Limit: ${direction} ${amount(limit, unit)}.`,
        ...subjects.map(({ repository, values }) => `- ${repository ? `${repository}: ` : ""}${values.map((one) => `${amount(one.value, unit)} on ${dated(one)}`).join(", ")}`),
        `Measure that shows whether it worked: ${shows}`,
      ].join("\n"),
    })),
    dropped,
    unjudged: unjudged.map(({ name }) => name),
  };
}

export function measures(state) {
  const daily = known(state.page?.measures?.daily);
  const sets = known(state.page?.measures?.waveSets);
  const rows = newestFirst(daily.value ?? []).slice(0, DAYS);
  const newest = rows[0] ?? null;
  const hot = Object.entries(newest?.repositories ?? {}).flatMap(([repository, own]) => (own.filesThatChangeMost?.value ?? []).map(({ file, commits }) => ({ name: file, link: fileLink(githubOf(state, repository), file), of: named(state, repository), amount: commits, text: String(commits) })));
  const causes = {};
  const missing = (cell, name, repository = null) => {
    if (!cell?.unknown) return;
    const names = (causes[cell.unknown] ??= {});
    names[name] ??= [];
    if (repository) names[name].push(repository);
  };
  for (const [name, cell] of Object.entries(newest?.measures ?? {})) missing(cell, name);
  for (const [repository, own] of Object.entries(newest?.repositories ?? {})) for (const [name, cell] of Object.entries(own)) missing(cell, name, repository);
  const day = (row) => {
    const own = (name) => sumOf([row], name);
    const text = (name, say) => {
      const { sum, unread } = own(name);
      return sum && !unread.length ? say(sum) : "unknown";
    };
    const time = row.measures?.workerHours?.value;
    return {
      date: row.date,
      cells: [
        text("pullRequests", ({ merged }) => String(merged)),
        text("prodDeploys", ({ succeeded, runs }) => `${succeeded} of ${runs}`),
        text("testRuns", ({ cancelled, failed, runs }) => `${cancelled + failed} of ${runs}`),
        text("jobMinutes", ({ total }) => thousands(total)),
        time && time.busyShare !== null ? percent(time.busyShare, 1) : "unknown",
      ],
    };
  };
  return {
    findings: findingsOf(state),
    daily: { unknown: daily.unknown, source: measuresFile(state, "daily"), count: rows.length, from: rows.at(-1)?.date ?? null, to: newest?.date ?? null },
    tiles: rows.length ? tilesOf(rows) : [],
    hot: bars(hot.sort((a, b) => b.amount - a.amount).slice(0, 8)),
    days: { columns: ["Pull requests merged", "Deploys that succeeded", "Test runs cancelled or failed", "CI job minutes", "Workers building"], rows: rows.map(day) },
    sets: {
      unknown: sets.unknown,
      source: measuresFile(state, "wave-sets"),
      bars: bars(
        (sets.value ?? []).map(({ set, measures: own = {}, repositories: products = {} }) => {
          const hours = own.hoursToProd;
          const facts = [
            own.startedAt?.value && `started ${own.startedAt.value.slice(0, 16).replace("T", " ")}Z`,
            own.tasks?.value && plural(own.tasks.value, "task"),
            own.workers?.value && plural(own.workers.value, "worker"),
            ...Object.entries(products).map(([product, { hoursToProd }]) => `${product} ${hoursToProd?.value === undefined ? "unknown" : `${hoursToProd.value} hours`}`),
          ].filter(Boolean);
          return { name: set, link: ownFile(state, known(state.waveSets).value?.find(({ name }) => name === set)?.file), amount: hours?.value ?? null, text: hours?.value === undefined ? "unknown" : String(hours.value), note: hours?.unknown ? `Unknown: ${hours.unknown}` : facts.join(", ") };
        }),
      ),
    },
    unmeasured: Object.entries(causes).map(([cause, names]) => ({ cause, names: Object.entries(names).map(([name, of]) => (of.length ? `${inWords(name)} (${of.join(", ")})` : inWords(name))) })),
  };
}

export function documents(state) {
  const daily = known(state.page?.measures?.daily);
  const newest = newestFirst(daily.value ?? [])[0];
  const cells = Object.entries(newest?.repositories ?? {}).map(([repository, own]) => ({ repository, ...(own.documentsBehind ?? { unknown: "its row does not have it" }) }));
  const read = cells.filter(({ value }) => value);
  const total = (key) => read.reduce((sum, { value }) => sum + value[key], 0);
  const gone = total("gone");
  return {
    unknown: daily.unknown,
    source: measuresFile(state, "daily"),
    date: newest?.date ?? null,
    title: read.length === 0 ? "How far the documents are behind the code is unknown" : gone === 0 ? "No reference names a file that is gone" : `${plural(gone, "reference")} ${gone === 1 ? "names" : "name"} a file that is gone`,
    totals: read.length ? `${thousands(total("documents"))} documents name ${thousands(total("named"))} files of code` : null,
    repositories: read.map(({ repository, value }) => ({ ...value, repository: named(state, repository) })),
    furthest: read.flatMap(({ repository, value }) => value.furthest.map((one) => ({ ...one, link: fileLink(githubOf(state, repository), one.document), repository: named(state, repository) }))).sort((a, b) => b.changed - a.changed),
    unread: cells.filter(({ value }) => !value).map(({ repository, unknown }) => ({ repository: named(state, repository), cause: unknown })),
  };
}
