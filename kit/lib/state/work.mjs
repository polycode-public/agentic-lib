// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// A work repository of a cloud worker, read by git. One fetch brings each branch with its commits and the task files, and it costs
// no call of GitHub's API. The commits go in a bare repository under target/work/, which borrows the objects of the checkout, so
// the checkout gets nothing.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// As GitHub writes a time.
const utc = (time) => new Date(time).toISOString().replace(".000Z", "Z");

// The address of another repository of the same host, in the form of the checkout's own origin: SSH on a laptop, and the proxy in a
// cloud session.
export async function addressOf(run, checkout, github) {
  const origin = (await run("git", ["-C", checkout, "remote", "get-url", "origin"])).trim();
  const address = origin.replace(/[^/:]+\/[^/:]+?(\.git)?\/?$/, (_all, end = "") => `${github}${end}`);
  if (!address.includes(github)) throw new Error(`the address of origin has no owner and name: ${origin}`);
  return address;
}

const FIELDS = "%x01%H%x02%cI%x02%s";
const parse = (text) =>
  text
    .split("\x01")
    .slice(1)
    .map((part) => {
      const [oid, time, headline] = part.replace(/\n$/, "").split("\x02");
      return { oid, messageHeadline: headline, committedDate: utc(time) };
    });

// Fetches `github` for the checkout of `repository`, and gives the ways to read it. A branch that is gone there goes here too.
export async function openWork(run, { here, repository, github }) {
  const folder = join(here, "target/work", `${github.split("/")[1]}.git`);
  const git = (...args) => run("git", ["-C", folder, "-c", "core.quotePath=false", ...args], { seconds: 60 });
  if (!existsSync(join(folder, "HEAD"))) {
    mkdirSync(dirname(folder), { recursive: true });
    await run("git", ["init", "-q", "--bare", folder]);
    const objects = (await run("git", ["-C", repository.path, "rev-parse", "--path-format=absolute", "--git-common-dir"])).trim();
    writeFileSync(join(folder, "objects/info/alternates"), `${join(objects, "objects")}\n`);
  }
  await run("git", ["-C", folder, "fetch", "-q", "--prune", "--no-tags", "--no-write-fetch-head", "--no-auto-maintenance", await addressOf(run, repository.path, github), "+refs/heads/*:refs/heads/*"], { seconds: 180 });

  // The last commit of each branch claude/*: { name: { oid, committedDate, message } }.
  const text = await git("for-each-ref", "--format=%01%(refname:lstrip=2)%02%(objectname)%02%(committerdate:iso-strict)%02%(contents)", "refs/heads/claude/", "refs/heads/collab");
  const tips = Object.fromEntries(
    text
      .split("\x01")
      .slice(1)
      .map((part) => {
        const [name, oid, time, message] = part.split("\x02");
        return [name, { oid, committedDate: utc(time), message: message.trimEnd() }];
      }),
  );
  const isIn = (path, ref) => git("ls-tree", "--name-only", ref, "--", path).then((found) => found.trim() !== "");

  return {
    folder,
    tips,
    // The newest commits of a branch: [{ oid, messageHeadline, committedDate }].
    commits: async (branch, count) => parse(await git("log", `-${count}`, `--format=${FIELDS}`, `refs/heads/${branch}`, "--")),
    // A file of the branch collab, or null.
    file: async (path) => (tips.collab && (await isIn(path, "refs/heads/collab")) ? git("cat-file", "blob", `refs/heads/collab:${path}`) : null),
    // The commits of collab that changed a file, each { at, text }, the newest first. A commit that deleted it has the empty text.
    async versions(path, limits) {
      if (!tips.collab) return [];
      const list = parse(await git("log", ...limits, `--format=${FIELDS}`, "refs/heads/collab", "--", path));
      return Promise.all(list.map(async ({ oid, committedDate }) => ({ at: Date.parse(committedDate), committedDate, text: (await isIn(path, oid)) ? await git("cat-file", "blob", `${oid}:${path}`) : "" })));
    },
  };
}
