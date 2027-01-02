// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The commands of the page: one file for each, under commands/ on main. This file reads them and gives a verdict on
// each one. It starts nothing. Every value stays text: no value goes into a shell, and each one has a form to fit.

import { parseBoard, parsePlan, parseWaveSet } from "./board.mjs";
import { ID, KINDS, MOST_BYTES, gather, parseCommand } from "./command-list.mjs";
import { authorOf, makePushes, pushOf } from "./pushes.mjs";
import { MAIN, readResults } from "./tick.mjs";
import { parsePool } from "./workers.mjs";

// The accounts whose commands count, and the skills that a command can name. A repository owns this file.
export const ALLOWED = ".agentic-lib/allowed.json";
const POOLS = ".claude/skills/new-cloud-session/pool";
const COMMAND_FILE = new RegExp(`^commands/(${ID})\\.json$`);

export const show = (git, path) => git(["cat-file", "blob", `${MAIN}:${path}`]);

// The tracking documents, the pools and the lists, all from the same commit of main as the commands.
async function readDocuments(git, results, { skills }) {
  const names = (await git(["ls-tree", "-r", "--name-only", "-z", MAIN])).split("\0");
  const texts = async (pattern) => Promise.all(names.filter((name) => pattern.test(name)).map(async (name) => [name, await show(git, name)]));
  const board = parseBoard(await show(git, "NEXT.md"));
  return gather({
    board,
    plans: (await texts(/^PLAN_[^/]*\.md$/)).map(([file, text]) => parsePlan(file, text, board.rows)),
    waveSets: (await texts(/^WAVE_SET_[A-Z]+\.md$/)).map(([file, text]) => parseWaveSet(file, text)),
    pools: Object.fromEntries((await texts(new RegExp(`^${POOLS.replaceAll(".", "\\.")}(-[a-z]+)?\\.txt$`))).map(([file, text]) => [file, parsePool(text)])),
    skills,
    results,
  });
}

// The files under commands/: { files: [{ id, path, mode, size }], strange }, where `strange` counts those whose name is
// not a command's.
export async function listCommandFiles(git) {
  const lines = (await git(["ls-tree", "-r", "-l", "-z", MAIN, "--", "commands/"])).split("\0").filter(Boolean);
  const files = lines.flatMap((line) => {
    const [, mode, size, path] = line.match(/^(\d+) \w+ \w+ +(\d+|-)\t([\s\S]*)$/);
    const id = path.match(COMMAND_FILE)?.[1];
    return id ? [{ id, path, mode, size: Number(size) }] : [];
  });
  return { files: files.sort((a, b) => a.id.localeCompare(b.id)), strange: lines.length - files.length };
}

// The files in the order in which they came to main. The time in a name is the clock of a phone.
async function inOrder(git, files) {
  if (files.length < 2) return files;
  const added = (await git(["log", "--topo-order", "--no-renames", "--diff-filter=A", "--name-only", "--format=%x01", MAIN, "--", "commands/"])).split("\x01").map((names) => names.split("\n"));
  // The newest commit is the first, and the files of one commit keep the order of their names. A file that a merge brought is not in it, and it is refused.
  const placeOf = ({ path }) => added.findIndex((names) => names.includes(path));
  return [...files].sort((a, b) => placeOf(b) - placeOf(a));
}

export function shapeRefusal({ mode, size }) {
  if (mode !== "100644") return "it is not a plain file";
  return size > MOST_BYTES ? `it is longer than ${MOST_BYTES} bytes` : null;
}

// The commits that changed a file. A merge that brought both sides together changed nothing itself, and `-c` then names
// no file under it.
export async function commitsOf(git, path) {
  const log = await git(["log", "--full-history", "--no-renames", "-c", "--name-only", "--format=%x01%H", MAIN, "--", path]);
  return log.split("\x01").map((part) => part.split("\n").filter(Boolean)).filter(([, ...names]) => names.length > 0).map(([commit]) => commit);
}

// Why the file is not a command of a named person, or null.
export async function refusalOf(git, run, { github, people, pushes }, { path, mode, size }) {
  const shape = shapeRefusal({ mode, size });
  if (shape) return shape;
  const commits = await commitsOf(git, path);
  if (commits.length !== 1) return "a later commit changed the file";
  const gone = await git(["diff-tree", "-r", "--root", "--no-commit-id", "--no-renames", "--diff-filter=D", "--name-only", commits[0], "--", "commands/"]);
  if (gone.trim()) return "its commit takes another command away, so it can be that one with a new name";
  const push = await pushOf(git, pushes, commits[0]);
  if (push.type !== "push") return `it came to main by ${push.type}, and not by a push`;
  // Somebody else can write a commit with the email of a person, and that person can push it with a merge and not see the file.
  if (push.after !== commits[0]) return "it came to main with later commits, and a command has a push of its own";
  // GitHub gives a login with the capitals of its owner, and takes it with any.
  if (!people.some((name) => name.toLowerCase() === push.login?.toLowerCase())) return `${push.login ?? "an unknown account"} pushed it, and is not a named person`;
  const author = await authorOf(run, github, commits[0]);
  return author === push.login ? null : `${push.login} pushed it, and ${author ?? "an unknown account"} wrote it`;
}

// Reads the commands that have no last state. Each has one verdict:
//   do        a tick in this place does it
//   laptop    it waits for a tick on the laptop
//   question  CLAUDE.md keeps it for the operator's own yes
//   refused   with its reason
//   started   a tick started it and wrote no end
//   unread    GitHub did not say who pushed it, so it waits
export async function readCommands(git, run, { github, place }) {
  const { files, strange } = await listCommandFiles(git);
  const results = await readResults(git);
  const open = files.filter(({ id }) => !results[id] || results[id].state === "started");
  if (open.length === 0) return { strange, commands: [] };

  const allowed = JSON.parse(await show(git, ALLOWED));
  const pushes = makePushes(run, github);
  let documents;
  const commands = [];
  for (const file of await inOrder(git, open)) {
    const { id, path } = file;
    if (results[id]) {
      commands.push({ id, verdict: "started", reason: `${results[id].holder} started it at ${results[id].at} and wrote no end` });
      continue;
    }
    let refusal;
    try {
      refusal = await refusalOf(git, run, { github, people: allowed.people, pushes }, file);
    } catch (error) {
      commands.push({ id, verdict: "unread", reason: error.message });
      continue;
    }
    if (refusal) {
      commands.push({ id, verdict: "refused", reason: refusal });
      continue;
    }
    const { wrong, ...parsed } = parseCommand(await show(git, path));
    if (wrong) {
      commands.push({ id, verdict: "refused", reason: wrong });
      continue;
    }
    documents ??= await readDocuments(git, results, allowed);
    const { where, check, keeps } = KINDS[parsed.command];
    const against = check(documents, parsed.fields);
    const kept = against ? null : keeps?.(documents, parsed.fields);
    const verdict = against ? "refused" : kept ? "question" : where === "laptop" && place !== "laptop" ? "laptop" : "do";
    commands.push({ id, verdict, ...parsed, ...((against || kept) && { reason: against ?? kept }) });
  }
  return { strange, commands };
}

const CAN = { started: ["do"], refused: ["do", "refused"], question: ["do", "question"] };

// Why a first record of a command cannot be written, or null. The verdict is worked out again, so that a tick cannot
// start what the reader turned down.
export function firstRecordRefusal(commands, id, state) {
  const found = commands.find((command) => command.id === id);
  if (!found || found.verdict === "started" || !CAN[state]) return null;
  return CAN[state].includes(found.verdict) ? null : `its verdict is ${found.verdict}${found.reason ? `: ${found.reason}` : ""}`;
}
