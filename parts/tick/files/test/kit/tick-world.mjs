// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// A world for the tests of a tick: a supervisor repository with clones of one origin, and GitHub's record of the pushes.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { ALLOWED, readCommands } from "../../lib/state/commands.mjs";
import { makeRun } from "../../lib/state/run.mjs";
import { fetchTickAndMain, gitAt, takeLock } from "../../lib/state/tick.mjs";

export const NOW = new Date("2027-01-05T12:00:00Z");
export const minutesLater = (minutes) => new Date(NOW.getTime() + minutes * 60000);
export const work = mkdtempSync(join(tmpdir(), "tick-test-"));
after(() => rmSync(work, { recursive: true, force: true }));

export const ZERO = "0".repeat(40);
export const PLAIN = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Writer", GIT_AUTHOR_EMAIL: "w@example.com", GIT_COMMITTER_NAME: "Writer", GIT_COMMITTER_EMAIL: "w@example.com" };
Object.assign(process.env, PLAIN);

export function sh(folder, ...args) {
  const { status, stdout, stderr } = spawnSync("git", ["-C", folder, ...args], { encoding: "utf8", env: PLAIN });
  assert.equal(status, 0, `git ${args.join(" ")}: ${stderr}`);
  return stdout.trim();
}
export function put(folder, path, text) {
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), text);
}

export const DOCUMENTS = {
  "NEXT.md": "## In flight\n\n- [ ] **AB1. One.** Text.\n\n## Machine-ask\n\n- [ ] **AB2. Two.** Text.\n\n## Discipline\n",
  "PLAN_X.md": "# PLAN: x\n\n- [ ] **AB3. Three.** Text.\n- [x] **AB4. Four.** Text.\n",
  "WAVE_SET_HERON.md": "# WAVE SET: heron\n\n## Status\n\ndefined.\n\n## Waves\n\n### garden\n\n**W1**\n\n| a | AB1 |\n\nState: pending.\n\n**W2**\n\nState: pending.\n\n### www\n\n**W1**\n\nState: pending.\n",
  ".claude/skills/new-cloud-session/pool-garden.txt": "# a\nanvil\nbugle\n",
  ".claude/skills/new-cloud-session/pool-kitchen.txt": "pencil\n",
  "repositories.toml": '[supervisor]\nfolder = "factory"\ngithub = "org/factory"\n',
  [ALLOWED]: JSON.stringify({ people: ["olive"], skills: { run: ["board"], ask: { clean: "it deletes branches" } } }),
};

// One origin and one clone with the documents on main. Each test takes a copy, because a clone costs six commands.
export const template = join(work, "template");
mkdirSync(join(template, "origin.git"), { recursive: true });
sh(join(template, "origin.git"), "init", "-q", "--bare", "-b", "main");
sh(template, "clone", "-q", join(template, "origin.git"), "factory");
for (const [path, text] of Object.entries(DOCUMENTS)) put(join(template, "factory"), path, text);
sh(join(template, "factory"), "checkout", "-q", "-B", "main");
sh(join(template, "factory"), "add", "-A");
sh(join(template, "factory"), "commit", "-q", "-m", "The documents");
sh(join(template, "factory"), "push", "-q", "-u", "origin", "main");
export const FIRST = sh(join(template, "factory"), "rev-parse", "HEAD");

let worlds = 0;
export function makeWorld(clones = ["one"]) {
  const home = join(work, String(++worlds));
  const origin = join(home, "origin.git");
  cpSync(join(template, "origin.git"), origin, { recursive: true });
  const github = { pushes: [{ before: ZERO, after: FIRST, type: "branch_creation", login: "olive", at: "2027-01-01T00:00:00Z" }], authors: {}, calls: 0, down: false };
  const paths = {};
  for (const name of clones) {
    paths[name] = join(home, name, "factory");
    cpSync(join(template, "factory"), paths[name], { recursive: true });
    sh(paths[name], "remote", "set-url", "origin", origin);
  }
  const real = makeRun();
  const run = async (command, args, options) => {
    if (command === "git") return real(command, args, options);
    github.calls++;
    if (github.down) throw new Error("HTTP 502");
    const commit = args[1].match(/\/commits\/(\w+)$/)?.[1];
    return commit ? `${github.authors[commit] ?? ""}\n` : github.pushes.map((push) => `${JSON.stringify(push)}\n`).reverse().join("");
  };
  const world = { home, origin, github, run, paths, git: (name = clones[0]) => gitAt(run, paths[name]) };
  // One commit on main with these files, pushed by one account and with the author that GitHub reads in its text.
  world.push = (files, { by = "olive", author = by, type = "push" } = {}) => {
    const folder = paths[clones[0]];
    const before = sh(folder, "rev-parse", "HEAD");
    for (const [path, text] of Object.entries(files)) put(folder, path, typeof text === "string" ? text : JSON.stringify(text));
    sh(folder, "add", "-A");
    sh(folder, "commit", "-q", "-m", "x");
    sh(folder, "push", "-q", "origin", "HEAD:main");
    const commit = sh(folder, "rev-parse", "HEAD");
    github.authors[commit] = author;
    github.pushes.push({ before, after: commit, type, login: by, at: new Date(Date.UTC(2027, 0, 2, 0, github.pushes.length)).toISOString() });
    return commit;
  };
  world.read = async (place = "laptop") => {
    await fetchTickAndMain(world.git());
    return readCommands(world.git(), run, { github: "org/factory", place });
  };
  world.verdicts = async (place) => Object.fromEntries((await world.read(place)).commands.map(({ id, verdict, reason }) => [id.slice(-4), reason ? `${verdict}: ${reason}` : verdict]));
  return world;
}
export const file = (name) => `commands/20270105T120000Z-${name}.json`;
export const id = (name) => `20270105T120000Z-${name}`;
export const START = { command: "start-set", set: "heron" };
export const take = (git, holder, now = NOW, minutes = 20) => takeLock(git, { holder, place: "laptop", minutes, now });

// Holds each push until all of them are ready, so that the ticks read the same tip.
export function together(gits) {
  let waiting = 0;
  let open;
  const gate = new Promise((resolve) => (open = resolve));
  return gits.map((git) => {
    let held = false;
    return async (args, options) => {
      if (args[0] === "push" && !held) {
        held = true;
        if (++waiting === gits.length) open();
        await gate;
      }
      return git(args, options);
    };
  });
}
