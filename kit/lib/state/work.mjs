// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// A work repository of a cloud worker, read by git. One fetch brings each branch with its commits and the task files, and it costs
// no call of GitHub's API. The commits go in a bare repository under target/work/, which borrows the objects of the checkout, so
// the checkout gets nothing.

import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { withoutToken } from "./run.mjs";

// How long a program waits for another one that fetches the same work repository: the time of one fetch, and some more.
const LONGEST = 200000;
let counter = 0;

// As GitHub writes a time.
const utc = (time) => new Date(time).toISOString().replace(".000Z", "Z");

// The address of another repository of the same host, in the form of the checkout's own origin: SSH on a laptop, and the proxy in a
// cloud session.
export async function addressOf(run, checkout, github) {
  const origin = (await run("git", ["-C", checkout, "remote", "get-url", "origin"])).trim();
  const address = origin.replace(/(?<=[^/][/:])[^/:]+\/[^/:]+?(\.git)?\/?$/, (_all, end = "") => `${github}${end}`);
  if (!address.includes(github)) throw new Error(`the address of origin has no owner and name: ${withoutToken(origin)}`);
  return address;
}

// The records of an answer whose fields each start with a NUL, which no message and no name can hold.
function recordsOf(text, size) {
  const fields = text.split("\0").slice(1);
  return Array.from({ length: fields.length / size }, (_, index) => fields.slice(index * size, (index + 1) * size));
}

const FIELDS = "%x00%H%x00%cI%x00%s";
const parse = (text) => recordsOf(text, 3).map(([oid, time, headline]) => ({ oid, messageHeadline: headline.replace(/\n$/, ""), committedDate: utc(time) }));

function isThere(pid) {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    // The process of another user.
    return error.code === "EPERM";
  }
}

// The process that holds a lock. Undefined when the lock is gone again.
function holderOf(lock) {
  try {
    return Number(readFileSync(lock, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

// Runs `work` while no other program fetches into the folder: of two fetches at once one ends with an error. The lock has the
// number of its process from its first moment, because a link makes it. A program that is gone holds nobody.
async function alone(folder, work) {
  const lock = `${folder}.lock`;
  const own = `${lock}.${process.pid}.${counter++}`;
  writeFileSync(own, String(process.pid));
  try {
    for (const end = Date.now() + LONGEST; ; ) {
      try {
        linkSync(own, lock);
        break;
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
      const holder = holderOf(lock);
      if (holder !== undefined && !isThere(holder)) rmSync(lock, { force: true });
      else if (Date.now() > end) throw new Error(`the process ${holder} holds ${lock} for too long`);
      else await new Promise((done) => setTimeout(done, 50));
    }
  } finally {
    rmSync(own, { force: true });
  }
  try {
    return await work();
  } finally {
    rmSync(lock, { force: true });
  }
}

// Makes the bare repository when it is not there, or when it lost a commit. The checkout deletes a commit that none of its branches
// has any more, and this repository can have borrowed it. git does not fetch it again for a branch that it has already.
async function prepare(run, folder, checkout) {
  const make = async () => {
    await run("git", ["init", "-q", "--bare", folder]);
    const objects = (await run("git", ["-C", checkout, "rev-parse", "--path-format=absolute", "--git-common-dir"])).trim();
    writeFileSync(join(folder, "objects/info/alternates"), `${join(objects, "objects")}\n`);
  };
  if (!existsSync(join(folder, "HEAD"))) return make();
  // A fetch that was cut off leaves its locks, and nobody else fetches now.
  for (const path of [...readdirSync(folder), ...readdirSync(join(folder, "refs"), { recursive: true }).map((name) => join("refs", name))]) {
    if (path.endsWith(".lock")) rmSync(join(folder, path), { force: true });
  }
  try {
    await run("git", ["-C", folder, "rev-list", "--quiet", "--objects", "--all", "--not", "--alternate-refs"], { seconds: 60 });
  } catch {
    rmSync(folder, { recursive: true, force: true });
    await make();
  }
}

// Fetches `github` for the checkout of `repository`, and gives the ways to read it. A branch that is gone there goes here too.
export async function openWork(run, { here, repository, github }) {
  const folder = join(here, "target/work", `${github.split("/")[1]}.git`);
  const git = (...args) => run("git", ["-C", folder, "-c", "core.quotePath=false", ...args], { seconds: 60 });
  mkdirSync(dirname(folder), { recursive: true });
  // The last commit of each branch claude/*: { name: { oid, committedDate, message } }.
  const text = await alone(folder, async () => {
    await prepare(run, folder, repository.path);
    const address = await addressOf(run, repository.path, github);
    // git packs the folder when it has many objects, and it ends that before the next program comes.
    await run("git", ["-C", folder, "-c", "gc.autoDetach=false", "-c", "maintenance.autoDetach=false", "fetch", "-q", "--prune", "--no-tags", "--no-write-fetch-head", address, "+refs/heads/*:refs/heads/*"], { seconds: 180 });
    return git("for-each-ref", "--format=%00%(refname:lstrip=2)%00%(objectname)%00%(committerdate:iso-strict)%00%(contents)", "refs/heads/claude/", "refs/heads/collab");
  });
  const tips = Object.fromEntries(recordsOf(text, 4).map(([name, oid, time, message]) => [name, { oid, committedDate: utc(time), message: message.trimEnd() }]));
  // Each read below names the commit and no branch, because another program can fetch now.
  const isIn = (path, ref) => git("ls-tree", "--name-only", ref, "--", path).then((found) => found.trim() !== "");

  return {
    folder,
    tips,
    // The newest commits of a branch: [{ oid, messageHeadline, committedDate }].
    commits: async (branch, count) => parse(await git("log", `-${count}`, `--format=${FIELDS}`, tips[branch].oid, "--")),
    // A file of the branch collab, or null.
    file: async (path) => (tips.collab && (await isIn(path, tips.collab.oid)) ? git("cat-file", "blob", `${tips.collab.oid}:${path}`) : null),
    // The commits of collab that changed a file, each { oid, at, text }, the newest first. A commit that deleted it has the empty text.
    async versions(path, limits) {
      if (!tips.collab) return [];
      const list = parse(await git("log", ...limits, `--format=${FIELDS}`, tips.collab.oid, "--", path));
      return Promise.all(list.map(async ({ oid, committedDate }) => ({ oid, at: Date.parse(committedDate), committedDate, text: (await isIn(path, oid)) ? await git("cat-file", "blob", `${oid}:${path}`) : "" })));
    },
  };
}
