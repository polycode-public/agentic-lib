// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The program bin/youtube, which describes its use. `world` holds what is outside the program, so that a test can stand in.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { applySteps } from "./apply.mjs";
import { Youtube } from "./api.mjs";
import { issueSteps, writeIssue } from "./check-issue.mjs";
import { stateOfFilms } from "./check.mjs";
import { addressOf, idIn, readChannel, readFilms, saveUpload, take } from "./files.mjs";
import { planOf } from "./plan.mjs";
import { publish } from "./publish.mjs";
import { Quota } from "./quota.mjs";
import { readLive } from "./read.mjs";
import { askInTerminal, signIn, store } from "./sign-in.mjs";

const USAGE = "usage: bin/youtube sign-in [--client <file>] | take <folder> [--still <n>] | plan | apply [--audited] | publish <name> | adopt <name> <address> | check [--issue]";
const ARGUMENTS = { "sign-in": 0, "take": 1, "plan": 0, "apply": 0, "publish": 1, "adopt": 2, "check": 0 };
const OPTIONS = { "client": ["sign-in"], "still": ["take"], "films": ["plan", "apply"], "audited": ["plan", "apply"], "issue": ["check"] };

class Usage extends Error {}

function gh(args, input = "") {
  const { status, stdout, stderr, error } = spawnSync("gh", args, { input, encoding: "utf8" });
  if (error) throw new Error(`gh did not start: ${error.message}`);
  if (status !== 0) throw new Error(`gh ${args.slice(0, 2).join(" ")} failed: ${stderr.trim()}`);
  return stdout;
}

const outside = () => ({
  root: join(dirname(fileURLToPath(import.meta.url)), "../.."),
  fetch: globalThis.fetch,
  print: console.log,
  now: () => new Date(),
  sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
  env: process.env,
  ask: askInTerminal,
  gh,
});

function options(args) {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { client: { type: "string" }, still: { type: "string" }, films: { type: "string" }, audited: { type: "boolean" }, issue: { type: "boolean" } },
    });
    const [command, ...rest] = positionals;
    if (!Object.hasOwn(ARGUMENTS, command ?? "")) throw new Error("give one command");
    if (rest.length !== ARGUMENTS[command]) throw new Error(`${command} takes ${ARGUMENTS[command]} arguments`);
    for (const name of Object.keys(values)) if (!OPTIONS[name].includes(command)) throw new Error(`${command} has no option --${name}`);
    return { command, rest, values };
  } catch (error) {
    throw new Usage(error.message);
  }
}

// The units that this machine spent today. Google's own count is on the page of the quotas, and also has other programs.
function quotaOf(world, channel) {
  const file = join(world.root, "target/youtube/units.json");
  return new Quota({
    limits: channel.quota,
    now: world.now,
    spent: existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined,
    save: (spent) => {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify(spent)}\n`);
    },
  });
}

async function connect(world, channel) {
  const quota = quotaOf(world, channel);
  const youtube = new Youtube({ fetch: world.fetch, sleep: world.sleep, credentials: store(channel, world).read(), quota });
  await youtube.signInAs(channel.channel);
  return { youtube, quota };
}

function filmNamed(world, name) {
  const film = readFilms(world.root).find((one) => one.name === name);
  if (!film) throw new Error(`There is no youtube/films/${name}/`);
  return film;
}

async function planned(world, { films: folder = join(world.root, "target/film"), audited = false }) {
  const channel = readChannel(world.root);
  const films = readFilms(world.root, resolve(folder));
  const { youtube, quota } = await connect(world, channel);
  const live = await readLive({ youtube, films, channel, fetch: world.fetch });
  const { steps, notes } = planOf({ films, channel, live, audited });
  for (const { text, units, uploads } of steps) world.print(`${text}${uploads ? " (1 upload)" : ""}${units ? ` (${units} units)` : ""}`);
  for (const note of notes) world.print(`note: ${note}`);
  world.print(steps.length === 0 ? "The channel is as the files say." : quota.sentence(steps));
  const { days, never } = quota.days(steps);
  if (days.length > 1) world.print(`That takes ${days.length} days, because a day has a limit. ${days[0].length > 0 ? `Today takes ${days[0].length} of the ${steps.length} steps.` : "Today takes none."}`);
  return { channel, films, youtube, quota, steps, today: days[0] ?? [], never };
}

function isThere(pid) {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    // The process of another user.
    return error.code === "EPERM";
  }
}

// Two runs at one time would each upload a film that has no address yet. So the second one stops before it reads the files. A run
// that broke off leaves its lock, and its process is gone.
async function alone(world, work) {
  const file = join(world.root, "target/youtube/apply.lock");
  mkdirSync(dirname(file), { recursive: true });
  if (existsSync(file) && !isThere(Number(readFileSync(file, "utf8")) || undefined)) rmSync(file, { force: true });
  try {
    writeFileSync(file, String(process.pid), { flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error(`Another bin/youtube apply runs here, so this one did nothing. When none runs, delete ${file}.`, { cause: error });
  }
  try {
    return await work();
  } finally {
    rmSync(file, { force: true });
  }
}

const namesIn = (steps) => [...new Set(steps.map(({ film, playlist }) => (playlist ? `playlist "${playlist.title}"` : film.name)))].join(", ");

const COMMANDS = {
  async "sign-in"(world, _, { client }) {
    await signIn({ world, channel: readChannel(world.root, { signedIn: false }), client });
  },

  take(world, [folder], { still }) {
    for (const line of take({ root: world.root, folder: resolve(folder), still })) world.print(line);
  },

  async plan(world, _, values) {
    await planned(world, values);
  },

  async apply(world, _, values) {
    const { steps, today, never } = await alone(world, async () => {
      const plan = await planned(world, values);
      await applySteps({ ...plan, steps: plan.today, world });
      return plan;
    });
    if (today.length > 0) world.print("Commit the changes in youtube/: the files hold the addresses.");
    const left = steps.filter((step) => !today.includes(step) && !never.includes(step));
    if (left.length > 0) world.print(`${left.length === 1 ? "1 step is" : `${left.length} steps are`} left, for ${namesIn(left)}. The next day starts at midnight Pacific time. Run the command again then: it goes on from here.`);
    if (never.length > 0) throw new Error(`No day takes these: ${namesIn(never)}. Google's page of the quotas says what a day of this project has. Write it in "quota" of youtube/channel.json.`);
  },

  async publish(world, [name]) {
    const film = filmNamed(world, name);
    const channel = readChannel(world.root);
    await publish({ film, world, connect: async () => (await connect(world, channel)).youtube });
  },

  async adopt(world, [name, address]) {
    const film = filmNamed(world, name);
    const id = idIn(address);
    if (!id) throw new Usage(`"${address}" is no address of a film on YouTube`);
    const channel = readChannel(world.root);
    const { youtube } = await connect(world, channel);
    const [video] = await youtube.videos([id]);
    if (video?.snippet.channelId !== channel.channel) throw new Error(`${addressOf(id)} is not on the channel ${channel.channel}`);
    const before = film.upload;
    const old = before && before.id !== id ? [...(before.old ?? []), before.id] : (before?.old ?? []);
    saveUpload(film, { id, by: "person", recording: film.recording, held: false, old });
    world.print(`${name} is ${addressOf(id)} now, and YouTube says that it is ${video.status.privacyStatus}. Run bin/youtube plan.`);
  },

  async check(world, _, { issue }) {
    const films = await stateOfFilms(readFilms(world.root), world.fetch);
    for (const { name, state, text } of films) world.print(`${state.padEnd(7)} ${name}${text ? `: ${text}` : ""}`);
    if (issue) for (const step of issueSteps(films, world.gh)) writeIssue(step, world);
    const unknown = films.filter(({ state }) => state === "unknown");
    if (unknown.length > 0) throw new Error(`YouTube gave no answer for ${unknown.map(({ name }) => name).join(", ")}. The issue stays as it is.`);
    if (!issue && films.some(({ state }) => state === "gone")) return 1;
    return 0;
  },
};

/** Runs one command, and gives the exit code. */
export async function main(args, world = {}) {
  const all = { ...outside(), ...world };
  try {
    const { command, rest, values } = options(args);
    return (await COMMANDS[command](all, rest, values)) ?? 0;
  } catch (error) {
    all.print(error instanceof Usage ? `bin/youtube: ${error.message}\n${USAGE}` : error.message);
    return error instanceof Usage ? 2 : 1;
  }
}
