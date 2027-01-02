// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The program bin/film-proof, which describes its use. It needs no package, so the job that can write installs none.

import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { GitHub, git } from "./github.mjs";
import { planOf } from "./plan.mjs";
import { publish } from "./publish.mjs";
import { servedBy } from "./served.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const WORK = join(ROOT, "target/film-proof");
const PLAN = join(WORK, "plan.json");
const USAGE = "usage: bin/film-proof plan <good.json> | make | publish";
const COMMIT = /^[0-9a-f]{40}$/;

const github = () => new GitHub(process.env.GITHUB_REPOSITORY);
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const names = () => readdirSync(join(ROOT, "films")).filter((file) => file.endsWith(".js") && file !== "settings.js").map((file) => file.slice(0, -3)).sort();

// The line goes to the log and to the page of the run.
function say(text) {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n\n`);
}
function output(values) {
  const lines = Object.entries(values).map(([name, value]) => `${name}=${value}\n`).join("");
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines);
}

function checked({ version, before, address }) {
  if (!COMMIT.test(version) || !(before === null || COMMIT.test(before)) || !/^https?:\/\//.test(address)) throw new Error("The record of the deploy does not hold a version and an address.");
  return { version, before, address };
}

const COMMANDS = {
  async plan(file) {
    // A film of an earlier run is no film of this deploy.
    rmSync(WORK, { recursive: true, force: true });
    if (!existsSync(file)) return say("This deploy left no record, because the holding page serves, or DEPLOY_FILM was not on. There is no film.");
    const { version, before, address } = checked(read(file));
    const { RUN = "" } = process.env;
    if (!/^\d+$/.test(RUN) || !github().isOfMain(RUN, version)) throw new Error(`The run ${RUN} is no deploy of main of this repository, or its record names another version. There is no film.`);
    const { default: settings } = await import(pathToFileURL(join(ROOT, "films/settings.js")).href);
    const { films, notes } = planOf({ names: names(), shows: settings.shows, changed: git(ROOT).changed(before, version) });
    for (const note of notes) say(note);
    // Before the question to the live address, so that the comment can name the films that a fault there stops.
    output({ films: films.join(" "), version, before: before ?? "" });
    if (films.length === 0) return say("This deploy changed no page that a film shows. There is no film.");
    const { commit } = await servedBy({ address, github: github() });
    if (!git(ROOT).isOnMain(commit)) throw new Error(`The live address serves ${commit}, which is no commit of this branch.`);
    mkdirSync(WORK, { recursive: true });
    writeFileSync(PLAN, JSON.stringify({ films, address, commit }));
    output({ served: commit });
    return say(`Films: ${films.join(", ")}. The live address serves ${commit}.`);
  },

  async make() {
    const { films, address, commit } = read(PLAN);
    // The steps are code of this repository, and they need no right on GitHub.
    const { GH_TOKEN: _token, ...given } = process.env;
    // Nobody looks before the film is public. So each value that the workflow has as a secret of GitHub stays out of it, the name of
    // the test user too, which can be a mail address. The settings of the repository are for the films that a person looks at.
    const env = { ...given, FILM_SECRETS: "TEST_USER_NAME TEST_USER_PASSWORD" };
    const results = [];
    for (const name of films) {
      rmSync(join(WORK, name), { recursive: true, force: true });
      const now = await servedBy({ address, github: github() });
      const made = now.commit === commit && spawnSync(join(ROOT, "bin/film"), ["make", name, "--base-url", address, "--commit", commit, "--served-at", now.at, "--out", WORK], { cwd: ROOT, env, stdio: "inherit" }).status === 0;
      // A film that another version came into says a commit that it does not show.
      const after = await servedBy({ address, github: github() });
      const isOne = now.commit === commit && after.commit === commit && after.after === now.after;
      if (!isOne) say(`${name}: another version went live while the film was made. Start the workflow deploy-film again.`);
      if (!isOne) rmSync(join(WORK, name), { recursive: true, force: true });
      results.push({ name, isMade: made && isOne });
    }
    for (const { name, isMade } of results) say(`${name}: ${isMade ? "the film is made" : "there is no film"}`);
    if (results.some(({ isMade }) => !isMade)) process.exitCode = 1;
  },

  publish() {
    const { FILMS = "", VERSION = "", BEFORE = "", RUN_URL = "" } = process.env;
    const films = FILMS.split(" ").filter((name) => /^[a-z0-9][a-z0-9-]*$/.test(name));
    if (films.length === 0 || !COMMIT.test(VERSION) || !(BEFORE === "" || COMMIT.test(BEFORE))) throw new Error("FILMS, VERSION and BEFORE do not name a deploy.");
    publish({ films, folder: WORK, commits: git(ROOT).commits(BEFORE || null, VERSION), version: VERSION, runUrl: RUN_URL, github: github(), say });
  },
};

const [command, file, ...rest] = process.argv.slice(2);
if (!Object.hasOwn(COMMANDS, command ?? "") || rest.length > 0 || (command === "plan") !== (file !== undefined)) {
  console.error(USAGE);
  process.exitCode = 2;
} else {
  try {
    await COMMANDS[command](file);
  } catch (error) {
    console.error(process.env.GITHUB_ACTIONS ? `::error::${error.message}` : error.message);
    process.exitCode = 1;
  }
}
