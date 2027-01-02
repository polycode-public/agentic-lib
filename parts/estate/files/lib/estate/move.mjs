// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// The text of each tracking document of a repository after its move to the repository of the supervisor. Nothing here reads a
// disk or writes: `bin/spawn-repository plan` shows what `apply` writes.

import { posix } from "node:path";
import { fileOf } from "../paths.mjs";
import { parseBoard } from "../state/board.mjs";

const PLAN = /^PLAN_.*\.md$/i;
const TRACKING = [/^NEXT\.md$/, /^PLAN_[^/]*\.md$/i, /^WAVE_SET_[^/]*\.md$/, /^plans\//, /^sessions\/HANDOVER\.md$/];
export const isTracking = (path) => TRACKING.some((pattern) => pattern.test(path));

// Beside products the name of a plan starts with its repository, as the skill write-plan says.
export function newPathOf(path, short) {
  const name = posix.basename(path);
  const first = `PLAN_${short.toUpperCase()}`;
  if (!PLAN.test(name) || name === `${first}.md` || name.startsWith(`${first}_`)) return path;
  return posix.join(posix.dirname(path), `${first}_${name.slice("PLAN_".length)}`);
}

// The folder of the supervisor, for a path between two documents. It has a name that no product has.
const ROOT = "/ ";

// The signs around a path in a text, and the path: "(./src/a.js)," has the path src/a.js.
const inToken = (token) => token.match(/^(["'(]*(?:\.\/)?)(.*?)(["'),;.]*)$/).slice(1);
const ADDRESS = /^([a-z][a-z+.-]*:|\/|~|#|@)/i;
// A link writes a space as %20.
function decoded(path) {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

// What each path of a document means after the move. `short` and `folder` name the product, `moved` are the documents that
// move, `isKit(path)` says that the supervisor has the same file from the kit, and `has(path)` that the product has it.
function makePlacer({ folder, moved, isKit, has, exists }) {
  // Each answer: { path } for the new path from the root of the supervisor, {} for one that stays, { missing } for a dead one.
  return function place(path) {
    if (path === "" || ADDRESS.test(path) || /[<>*{}$|=]/.test(path)) return {};
    if (path.startsWith("../")) return exists(fileOf(path)) ? {} : { missing: path };
    const file = posix.normalize(fileOf(path));
    if (file === "." || moved.has(file) || isTracking(file) || file === "plans") return {};
    if (!file.includes("/") && !/.\.[a-z]/i.test(file)) return {};
    if (has(file) || has(decoded(file))) return isKit(file) ? {} : { path: `../${folder}/${path}` };
    return file.includes("/") && has(file.split("/")[0]) && !isKit(file) ? { missing: path } : {};
  };
}

// The start of a link, and its target: `](a.md`, `](<a b.md>` and `[name]: a.md`.
const LINKS = /(\]\(|^\s*\[[^\]]+\]:\s+)(<[^>]*>|[^)\s#]+)/g;

const COMMANDS = [
  [/\b(bin\/(?:in|worktree-add) )supervisor\b/g, "$1"],
  [/(--repo(?:sitory)?[ =])supervisor\b/g, "$1"],
];

// What a line starts with before its own text: its indent, and the marks of a list.
const MARKS = /^\s*(?:(?:[-*+]|\d+[.)])\s+)*/;

// Says of each line in turn what it is: "fence" for the two ends of a block of code, "code" in it, "words" for what a person said,
// which is a quote, also one in a list or one that goes on with no mark, and each line under a heading with "verbatim". Else "text".
function makeReader() {
  let fence = null;
  let inQuote = false;
  let verbatim = 0;
  return (line) => {
    const body = line.replace(MARKS, "").trimEnd();
    const [, mark, info] = body.match(/^(`{3,}|~{3,})(.*)$/) ?? [];
    if (fence) {
      if (!mark || mark[0] !== fence[0] || mark.length < fence.length || info.trim()) return "code";
      fence = null;
      return "fence";
    }
    if (mark && !(mark[0] === "`" && info.includes("`"))) {
      [fence, inQuote] = [mark, false];
      return "fence";
    }
    const [, level] = line.match(/^(#{1,6})\s/) ?? [];
    if (level) {
      if (!verbatim || level.length <= verbatim) verbatim = /\bverbatim\b/i.test(line) ? level.length : 0;
      inQuote = false;
      return "text";
    }
    const startsBlock = body === "" || body.startsWith("|") || /^\s*(?:[-*+]|\d+[.)])\s/.test(line);
    if (body.startsWith(">")) inQuote = body.replace(/^[>\s]+/, "") !== "";
    else if (startsBlock) inQuote = false;
    return body.startsWith(">") || inQuote || (verbatim && body !== "") ? "words" : "text";
  };
}

// The pattern of a name of a document, with the folders before it. An address keeps its name.
const patternOf = (stem) => new RegExp(`(https?://\\S+)|((?:[^\\s\`"'()\\[\\]|<>,;]+/)*)(?<!\\w)${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\w)`, "g");

// One document. Answers its new text, and a line for each reference that does not work from the supervisor.
function moveText(from, to, text, { short, names, place }) {
  const problems = [];
  const say = (line, path, why) => problems.push({ file: to, line, path, why });
  const MISSING = "no file before the move either";
  const isWaveSet = /^WAVE_SET_/.test(posix.basename(from));
  const kindOf = makeReader();
  let waves = false;

  const inCode = (line) => (_, code) => {
    // A name of a file can have a space.
    const whole = code.includes(" ") && place(code.replace(/^\.\//, "")).path;
    if (whole) return `\`${whole}\``;
    const tokens = code.split(" ").map((token) => {
      const [before, path, after] = inToken(token);
      const { path: placed, missing } = place(path);
      if (missing) say(line, missing, MISSING);
      return placed ? `${before.replace("./", "")}${placed}${after}` : token;
    });
    return `\`${tokens.join(" ")}\``;
  };
  // A link is a path from the folder of its document. A path in code is one from the root.
  const inLink = (line) => (whole, open, written) => {
    const isAngled = written.startsWith("<");
    const target = isAngled ? written.slice(1, -1) : written;
    if (target === "" || ADDRESS.test(target)) return whole;
    const path = posix.join(posix.dirname(from), target);
    const { path: placed, missing } = place(path);
    if (missing) say(line, target, MISSING);
    if (!placed) return whole;
    const now = posix.relative(posix.join(ROOT, posix.dirname(to)), posix.join(ROOT, placed));
    return `${open}${isAngled ? `<${now}>` : now}`;
  };
  // Gives each name of a document that the move changes to `change`, which answers the text that stands there then. A document of
  // the product in another folder can have the same name.
  const eachName = (words, change) =>
    names.reduce(
      (rest, { stem, renamed, folders }) =>
        rest.replace(patternOf(stem), (found, address, before) => {
          const inside = (before ?? "").replace(/^(?:\.{1,2}\/)+/, "");
          return address === undefined && folders.some((one) => `/${one}/`.endsWith(`/${inside}`)) ? change(before, renamed, stem) : found;
        }),
      words,
    );
  // What the move leaves as it is: a path in a block of code, in the words of a person and in plain text.
  const left = (line, words, why) => {
    for (const token of words.split(/[\s|`="'<>]+/)) {
      const [, path] = inToken(token);
      if (path.includes("/") && place(path).path) say(line, path, why);
    }
    if (why.includes("plain")) return;
    eachName(words, (before, renamed, stem) => {
      say(line, stem, `its name is ${renamed} now, ${why}`);
      return `${before}${stem}`;
    });
  };

  const lines = text.split("\n").map((line, index) => {
    const number = index + 1;
    const kind = kindOf(line);
    if (kind === "fence") return line;
    if (kind === "code") {
      left(number, line, "in a block of code, which the move does not change");
      return line;
    }
    // The words of the operator never change, and bin/intent compares the words of a criterion.
    if (kind === "words") {
      left(number, line, "in the words of a person, which the move does not change");
      return line;
    }
    const [kept] = line.match(/^\| *C\d+ *\|(?:\\.|[^|\\])*\|/) ?? [""];
    let rest = line.slice(kept.length);
    if (/^## /.test(rest)) waves = isWaveSet && rest.trim() === "## Waves";
    if (waves && /^### supervisor\s*$/.test(rest)) return rest.replace("supervisor", short);
    rest = eachName(rest, (before, renamed) => `${before}${renamed}`);
    rest = rest.replace(/(\*\*Repository\*\*: )supervisor\b/g, `$1${short}`);
    for (const [command, start] of COMMANDS) rest = rest.replace(command, `${start}${short}`);
    // Paths in the table of a wave are from the root of its repository, which its heading names.
    const plain = rest.replace(/`[^`]*`/g, " ").replace(LINKS, " ");
    if (waves && line.startsWith("|")) return rest;
    left(number, plain, "in plain text, which the move does not change");
    return kept + rest.replace(/`([^`]+)`/g, inCode(number)).replace(LINKS, inLink(number));
  });
  return { text: lines.join("\n"), problems };
}

const rowsOf = (text) => parseBoard(text).rows.map(({ section, label }) => `${section}: ${label}`);

// All tracking documents. `texts` is { path: Buffer }. Answers { documents: [{ from, to, bytes, changed }], problems, rows }.
export function moveDocuments(texts, { short, folder, isKit, has, exists }) {
  const paths = Object.keys(texts);
  const moved = new Map(paths.map((path) => [path, newPathOf(path, short)]));
  const taken = new Map();
  for (const [from, to] of moved) {
    if (taken.has(to)) throw new Error(`${taken.get(to)} and ${from} would both be ${to} in the supervisor. Give one of them another name first.`);
    taken.set(to, from);
  }
  const stemOf = (path) => posix.basename(path).replace(/\.md$/i, "");
  // The longest first, so that no name is read as the start of another one.
  const names = Object.entries(Object.groupBy([...moved].filter(([from, to]) => from !== to), ([from]) => stemOf(from)))
    .map(([stem, all]) => ({ stem, renamed: stemOf(all[0][1]), folders: all.map(([from]) => posix.dirname(from)) }))
    .sort((a, b) => b.stem.length - a.stem.length);
  const known = new Set([...moved.keys(), ...moved.values()]);
  const place = makePlacer({ folder, moved: known, isKit, has, exists });
  const documents = [];
  const problems = [];
  for (const [from, to] of moved) {
    const bytes = texts[from];
    if (!from.endsWith(".md")) {
      documents.push({ from, to, bytes, changed: 0 });
      continue;
    }
    const before = bytes.toString("utf8");
    if (!Buffer.from(before).equals(bytes)) {
      documents.push({ from, to, bytes, changed: 0 });
      problems.push({ file: to, line: 1, path: from, why: "it is not in UTF-8, so the move changes nothing in it" });
      continue;
    }
    const { text, problems: own } = moveText(from, to, before, { short, names, place });
    const now = text.split("\n");
    documents.push({ from, to, bytes: Buffer.from(text), changed: before.split("\n").filter((line, index) => line !== now[index]).length });
    problems.push(...own);
  }
  const board = documents.find(({ from }) => from === "NEXT.md");
  const rows = board ? rowsOf(board.bytes.toString("utf8")) : [];
  const before = board ? rowsOf(texts["NEXT.md"].toString("utf8")) : [];
  if (rows.join("\n") !== before.join("\n")) throw new Error(`the rows of NEXT.md are not the same after the move: ${before.join(", ")}, and then ${rows.join(", ")}`);
  return { documents, problems, rows };
}

// NEXT.md of a repository whose board is in its supervisor. lib/state/board.mjs reads the bold line.
export const boardIsIn = ({ folder, github }) => `# NEXT: the open work is in another repository

**The board is in**: \`../${folder}/NEXT.md\` of \`${github}\`.

That repository supervises this one. It has the open rows, the plans and the wave sets of this repository, and a session that works on one of them starts there. Put no row and no plan here.

## In flight

## Machine-only

## Machine-ask

## Human-driven

## Blocked

## Discipline

- A bug or a wish that a session finds here goes on that board.
`;

// The line at the top of a board that moved, for the time in which both repositories have it. A reader sees which one counts, also when
// the run stopped before it took the line away.
const notYet = (folder) => `**Which board counts**: until \`../${folder}/NEXT.md\` says that its board is here, that one counts, and nobody works from this one. \`bin/spawn-repository\` there ends the move.\n`;
export function withNotYet(text, folder) {
  const end = text.indexOf("\n") + 1;
  return `${text.slice(0, end)}\n${notYet(folder)}${text.slice(end)}`;
}
export const hasNotYet = (text, folder) => text.includes(notYet(folder));
export const withoutNotYet = (text, folder) => text.replace(`\n${notYet(folder)}`, "");

const MARK = "**The board of this repository is in";

// CLAUDE.md of that repository: the line goes under the title, and every other line stays.
export function withBoardLine(text, { folder, github }) {
  if (text.includes(MARK)) return text;
  const line = `${MARK} \`${github}\`**, at \`../${folder}/NEXT.md\`, with its plans and its wave sets. Start a session that works on a task there. What this file says of the board, the plans and the handover file holds there.`;
  const [title, ...rest] = text.split("\n");
  return title.startsWith("# ") ? [title, "", line, ...rest].join("\n") : `${line}\n\n${text}`;
}

const ABOUT = "## This project";

// CLAUDE.md of a new supervisor: its section on the project says what it is.
export function asSupervisor(text) {
  const own = `${ABOUT}\n\nThis repository plans, supervises and delivers the work of the repositories beside it, and has no product of its own. \`repositories.toml\` has a table for each. Before work in one, read its skill \`orient-<name>\`: its own rules hold there.\n`;
  if (text.includes(own)) return text;
  const start = text.search(/^## This project$/m);
  if (start === -1) return text.replace(/^(?=## )/m, `${own}\n`);
  const next = text.slice(start + ABOUT.length).search(/^## /m);
  return `${text.slice(0, start)}${own}${next === -1 ? "" : `\n${text.slice(start + ABOUT.length + next)}`}`;
}

// INTENT.md of a new supervisor. lib/intent/intent.mjs reads the bold line.
export const intentIsIn = (folder) => `# Intent

**The intent is in**: \`../${folder}/INTENT.md\`.

This repository plans and supervises that product, and the repositories that come after it. Change what the product must be in that file. \`bin/intent\` here compares it with the plans.
`;

// These values of [supervisor] are about the repository that supervises, so the table of a build repository has none of them.
const OF_THE_SUPERVISOR = ["worktrees", "cloud_environment", "cloud_tick_model", "cloud_worker_model", "cloud_minute", "board_page", "claude_app", "relay_namespace", "compact_ready_remaining"];

// The table of a build repository, from the values of its own [supervisor]. `folder` is where it is beside the supervisor.
export function tableOf(short, { name: _name, path: _path, ...values }, folder) {
  const lines = Object.entries({ ...values, folder }).filter(([key]) => !OF_THE_SUPERVISOR.includes(key));
  return `[${short}]\n${lines.map(([key, value]) => `${key} = "${value}"`).join("\n")}\n`;
}
export const withTable = (text, table) => `${text.trimEnd()}\n\n${table}`;
