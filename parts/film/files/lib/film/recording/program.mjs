// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The program bin/recording, which describes its use.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { checkTools } from "../encode.mjs";
import { recordingFaults } from "./checks.mjs";
import { firstEditList, toTime } from "./edit-list.mjs";
import { buildRecorder, filesOf, start, stop, windows } from "./mac.mjs";
import { totalText } from "./plan.mjs";
import { look } from "./raw.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const RAW = join(ROOT, "target/recordings");
const USAGE = `usage: bin/recording windows
       bin/recording start <name> (--window <id> | --region <x,y,width,height> | --screen <display>)
       bin/recording stop <name>
       bin/recording new <name> [--from <file>]
       bin/recording cut <name> [--out <folder>]
       bin/recording check <folder>`;

class Usage extends Error {}

const recorder = () => buildRecorder(join(ROOT, "target/recorder"));
const editOf = (name) => join(ROOT, "recordings", `${name}.js`);
const load = async (path) => (await import(pathToFileURL(resolve(ROOT, path)).href)).default;
const recordingOf = ({ recording }) => resolve(ROOT, recording ?? "");

function nameOf(name) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name ?? "")) throw new Usage(`"${name ?? ""}" is no name of a recording: use small letters, digits and hyphens`);
  return name;
}

function whatOf(options) {
  const given = ["window", "region", "screen"].filter((key) => options[key] !== undefined);
  if (given.length !== 1) throw new Usage("say what to record: one of --window, --region and --screen. `bin/recording windows` lists the windows");
  return [`--${given[0]}`, options[given[0]]];
}

const COMMANDS = {
  async windows() {
    for (const { window, app, title, width, height } of windows({ recorder })) console.log(`${String(window).padStart(8)}  ${width}x${height}  ${app}: ${title}`);
  },
  async start(name, options) {
    const what = whatOf(options);
    const { firstFrame, width, height } = await start({ folder: RAW, name: nameOf(name), what, recorder });
    console.log(`Recording ${what.join(" ").slice(2)}, ${width}x${height}, since ${firstFrame}. End it with: bin/recording stop ${name}`);
  },
  async stop(name) {
    const { video, pictures, refused } = await stop({ folder: RAW, name: nameOf(name) });
    console.log(`${relative(ROOT, video)}: ${pictures} pictures${refused ? `, and ${refused} that the Mac was too slow to write` : ""}. Next: bin/recording new ${name}`);
  },
  async new(name, { from }) {
    const edit = editOf(nameOf(name));
    if (existsSync(edit)) throw new Error(`${relative(ROOT, edit)} is there already`);
    const file = from ? resolve(from) : filesOf(RAW, name).video;
    checkTools({ ffprobe: false });
    const text = firstEditList({ file: relative(ROOT, file), ...look(file) });
    mkdirSync(dirname(edit), { recursive: true });
    writeFileSync(edit, text);
    console.log(`Write the edit list ${relative(ROOT, edit)}, then run: bin/recording cut ${name}`);
  },
  async cut(name, { out = join(ROOT, "target/film") }) {
    const edit = editOf(nameOf(name));
    if (!existsSync(edit)) throw new Error(`There is no recordings/${name}.js. Write it with: bin/recording new ${name}`);
    checkTools({ ffprobe: false });
    const script = await load(edit);
    const file = recordingOf(script);
    const about = file.replace(/\.\w+$/, ".recording.json");
    const capture = existsSync(about) ? JSON.parse(readFileSync(about, "utf8")) : undefined;
    // This needs Playwright, and the other commands do not.
    const { cut } = await import("./cut.mjs");
    const folder = await cut({ name, edit: relative(ROOT, edit), script, file, capture, out: resolve(out) });
    const { durationMs, realMs, personMs, width, height } = JSON.parse(readFileSync(join(folder, `${name}.film.json`), "utf8"));
    console.log(`${folder}: ${toTime(durationMs)} of film, ${width}x${height}, for ${totalText(realMs)} of real time and ${totalText(personMs)} of a person's time.`);
    console.log(`Play it, and write in looked who saw which part. Then run: bin/recording check ${relative(process.cwd(), folder) || "."}`);
  },
  async check(folder) {
    if (!folder) throw new Usage("check needs the folder of a film");
    const { faults, record } = await recordingFaults(resolve(folder), { load, recordingOf });
    if (faults.length > 0) throw new Error([`${folder}: ${faults.length} faults`, ...faults.map((fault) => `  ${fault}`)].join("\n"));
    console.log(`${folder}: ${toTime(record.durationMs)}, ${record.width}x${record.height}, ${record.frames} frames. No fault, and a person looked at each part.`);
  },
};

function options() {
  const text = { type: "string" };
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { window: text, region: text, screen: text, from: text, out: text } });
    const [command, subject, ...rest] = positionals;
    if (!Object.hasOwn(COMMANDS, command ?? "") || rest.length > 0) throw new Error("give one command");
    return { command, subject, values };
  } catch (error) {
    throw new Usage(error.message);
  }
}

try {
  const { command, subject, values } = options();
  await COMMANDS[command](subject, values);
} catch (error) {
  console.error(error instanceof Usage ? `bin/recording: ${error.message}\n${USAGE}` : error.message);
  process.exitCode = error instanceof Usage ? 2 : 1;
}
