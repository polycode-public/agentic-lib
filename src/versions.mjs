// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// The versions that a tool of the repository moves by itself: Dependabot raises the packages of package.json and the actions of the
// workflows, and `npm install --save-dev` writes an exact version. Such a value still holds what the package laid.

import { sha256 } from "./disk.mjs";

// The numbers of a version, with zeros for those that are absent, and its suffix. Undefined when it is no version.
function read(text) {
  const [version, ...suffix] = text.replace(/^v/, "").split("+")[0].split("-");
  const [major, ...others] = version.split(".");
  if (!/^\d+$/.test(major) || others.length > 2 || !others.every((one) => /^(?:\d+|[xX*])$/.test(one)))
    return undefined;
  const numbers = [major, others[0], others[1]].map((number) => Number.parseInt(number, 10) || 0);
  return { numbers, suffix: suffix.length > 0 ? suffix.join("-") : undefined };
}

// Whether the version `a` comes before `b`. One with a suffix, such as 2.0.0-rc.1, comes before the one without it.
function isBefore(a, b) {
  const at = a.numbers.findIndex((number, index) => number !== b.numbers[index]);
  if (at !== -1) return a.numbers[at] < b.numbers[at];
  return a.suffix !== undefined && b.suffix === undefined;
}

// The lowest version that a range of npm allows. Undefined when it names none: a tag, *, a file, an address, a workspace, `<3`.
function lowestOf(range) {
  const lowest = range.split("||").map((one) => {
    const [first, ...rest] = one
      .trim()
      .replace(/^(?:\^|~|>=?|=)\s*/, "")
      .split(/\s+/);
    return rest.length === 0 || /^[-<]/.test(rest[0]) ? read(first) : undefined;
  });
  return lowest.includes(undefined) ? undefined : lowest.reduce((low, one) => (isBefore(one, low) ? one : low));
}

// Whether the range or the version of a package has the lowest version of `want` or a later one. What names no version is the
// choice of a person, and holds too.
export function reaches(have, want) {
  if (have === want) return true;
  if (typeof have !== "string") return false;
  const [mine, kits] = [have, want].map(lowestOf);
  return !mine || !kits || !isBefore(mine, kits);
}

// Whether a value of a package is a version, which a tool can have moved, and no other choice of a person.
export const isVersion = (value) => typeof value === "string" && lowestOf(value) !== undefined;

// ─── The actions of a workflow ────────────────────────────────────────

// `uses: owner/name@<commit> # v7`, or a tag of a version in place of the commit. Every other ref stays a part of the text, so a
// workflow that names a branch is a changed one.
const IS_WORKFLOW = /^\.github\/(?:workflows|actions)\/.*\.ya?ml$/;
const COMMIT = /^[0-9a-f]{40}$/;
const TAG = /^v?\d+(?:\.\d+){0,2}$/;
const isCommit = (ref) => COMMIT.test(ref.split(/\s/)[0]);

// A line of a workflow with a new ref, when it has one that `refOf` is asked about. A ref holds the comment of its version.
function replaceRef(line, refOf) {
  const at = line.indexOf("@") + 1;
  if (at === 0 || !/^(?:- )?uses: /.test(line.trimStart())) return line;
  const [name] = /^[\w.-]*/.exec(line.slice(at));
  const after = line.slice(at + name.length);
  if (!(COMMIT.test(name) || TAG.test(name)) || !/^(?:["'\s]|$)/.test(after)) return line;
  const [quote] = /^["']?/.exec(after);
  const comment = /^\s+#\s?v?\d[\w.+-]*/.exec(after.slice(quote.length))?.[0] ?? "";
  const action = line.slice(line.indexOf("uses: ") + 6, at - 1).replace(/^["'\s]+/, "");
  const ref = refOf(`${name}${comment}`, action);
  const [next] = ref.split(/\s/);
  return line.slice(0, at) + next + quote + ref.slice(next.length) + after.slice(quote.length + comment.length);
}

const replaceUses = (text, refOf) =>
  text
    .split("\n")
    .map((line) => replaceRef(line, refOf))
    .join("\n");

function actionsIn(text) {
  const actions = [];
  replaceUses(text, (ref, action) => {
    actions.push({ action, ref });
    return ref;
  });
  return actions;
}

// The refs of the actions of a laid workflow in their order, for its record in the pin. Undefined for each other file.
export function usesOf(path, bytes) {
  const uses = IS_WORKFLOW.test(path) ? actionsIn(bytes.toString("utf8")).map(({ ref }) => ref) : [];
  return uses.length > 0 ? uses : undefined;
}

// The text with the refs `uses`, or undefined when it has other actions than they are of, or another form of ref.
function withUses(text, uses) {
  const now = actionsIn(text);
  const isLike = now.length === uses.length && now.every(({ ref }, index) => isCommit(ref) === isCommit(uses[index]));
  const next = uses.values();
  return isLike ? replaceUses(text, () => next.next().value) : undefined;
}

// Whether two texts of a workflow differ in the refs of their actions alone.
export function differsInUses(path, bytes, other) {
  const uses = usesOf(path, other);
  return uses !== undefined && withUses(bytes.toString("utf8"), uses) === other.toString("utf8");
}

// Whether a file is as the command laid it, but for the refs of its actions. `laid` is its record in the pin.
export function isAsLaid(path, disk, laid) {
  if (disk.sha256 === laid.sha256) return true;
  if (!laid.uses || !IS_WORKFLOW.test(path)) return false;
  const text = withUses(disk.bytes.toString("utf8"), laid.uses);
  return text !== undefined && sha256(Buffer.from(text)) === laid.sha256;
}

const versionOf = (ref) => /(?:^|#[ \t]*)v?(\d+(?:\.\d+)*)$/.exec(ref)?.[1].split(".").map(Number);

// Whether the version of a ref is later than that of another one, in the numbers that both have. `# v7` is not later than `# v7.1.0`.
function isLater(ref, other) {
  const [mine, others] = [ref, other].map(versionOf);
  if (!mine || !others) return false;
  const at = mine.findIndex((number, index) => index < others.length && number !== others[index]);
  return at !== -1 && mine[at] > others[at];
}

const indentIn = (line) => line.length - line.trimStart().length;

// The actions of a workflow with the place of each one: the name of its job, and the text of its step with no ref.
function placesIn(text) {
  const lines = text.split("\n");
  const places = [];
  let job;
  lines.forEach((line, index) => {
    job = /^ {2}([\w-]+):\s*(?:#.*)?$/.exec(line)?.[1] ?? job;
    replaceRef(line, (ref, action) => {
      let start = index;
      while (start > 0 && !lines[start].trimStart().startsWith("- ") && indentIn(lines[start]) > 4) start--;
      const isPast = (one, at) => at > index && one.trim() !== "" && indentIn(one) <= indentIn(lines[start]);
      const end = lines.findIndex(isPast);
      const step = lines.slice(start, end === -1 ? undefined : end).map((one) => replaceRef(one, () => "-"));
      places.push({ action, ref, job, step: step.join("\n").trim() });
      return ref;
    });
  });
  return places;
}

// The place of the repository's text for each place of the new one, for one action. A new text can have them in another order, or
// one less. So the job and the step say which is which, then the job, then the step, and at last the order when none came or went.
function pairsOf(news, olds) {
  const pairs = new Map();
  const free = new Set(olds);
  const isSame = [
    (a, b) => a.job === b.job && a.step === b.step,
    (a, b) => a.job === b.job,
    (a, b) => a.step === b.step,
    ...(news.length === olds.length ? [() => true] : []),
  ];
  for (const same of isSame)
    for (const place of news) {
      const old = !pairs.has(place) && [...free].find((one) => same(place, one));
      if (!old) continue;
      pairs.set(place, old);
      free.delete(old);
    }
  return pairs;
}

// The new bytes of a workflow, with each ref that the repository moved. The ref of the package comes back when the package moved it
// too, to a later version. `laid` has the refs that were laid. Without it, each ref that differs counts as moved. An action that
// stands in the file more than once can have another ref at each place, so each place of the new text takes the ref of its own.
export function keepUses(bytes, diskBytes, laid) {
  const olds = placesIn(diskBytes.toString("utf8")).map((place, index) => ({
    ...place,
    laid: laid?.[index],
    isMoved: place.ref !== laid?.[index],
  }));
  const news = placesIn(bytes.toString("utf8"));
  const oldsOf = (action) => olds.filter((place) => place.action === action);
  const pairs = new Map(
    [...new Set(news.map(({ action }) => action))].flatMap((action) => [
      ...pairsOf(
        news.filter((place) => place.action === action),
        oldsOf(action),
      ),
    ]),
  );
  // A place that the new text has more takes the ref that the repository gave all the others, when it is one.
  const ofAll = (all) => (all.every(({ ref, isMoved }) => isMoved && ref === all[0].ref) ? all[0] : undefined);
  const next = news.values();
  const text = replaceUses(bytes.toString("utf8"), (ref, action) => {
    const mine = pairs.get(next.next().value) ?? ofAll(oldsOf(action));
    if (!mine?.isMoved || isCommit(mine.ref) !== isCommit(ref)) return ref;
    return ref !== mine.laid && isLater(ref, mine.ref) ? ref : mine.ref;
  });
  return Buffer.from(text);
}
