// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The files in youtube/: channel.json, and one folder for each film. upload.json in it is written by the program alone.

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { fromVtt } from "../film/captions.mjs";
import { chapterLines } from "../film/chapters.mjs";

const KEYS = ["title", "tags", "category", "madeForKids", "language", "thumbnail", "pages", "recording"];
const read = (file) => (existsSync(file) ? readFileSync(file, "utf8") : undefined);
const write = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
export const digest = (data) => createHash("sha256").update(data).digest("hex");

export const addressOf = (id) => `https://youtu.be/${id}`;

/** The id of the film in an address of YouTube or of YouTube Studio. */
export function idIn(address) {
  const url = URL.canParse(address) ? new URL(address) : undefined;
  const host = url?.hostname.replace(/^(www|m)\./, "");
  const found = host === "youtu.be" ? url.pathname.slice(1) : ["youtube.com", "studio.youtube.com"].includes(host) ? (url.searchParams.get("v") ?? /^\/(?:shorts|embed|video|live)\/([^/]+)/.exec(url.pathname)?.[1]) : undefined;
  return /^[\w-]{11}$/.test(found ?? "") ? found : undefined;
}

export function readChannel(root, { signedIn = true } = {}) {
  const channel = JSON.parse(readFileSync(join(root, "youtube/channel.json"), "utf8"));
  if (signedIn && !/^UC[\w-]{22}$/.test(channel.channel)) throw new Error("youtube/channel.json names no channel. Run bin/youtube sign-in, which prints its id.");
  return { playlists: [], ...channel };
}

function changeChannel(root, change) {
  const file = join(root, "youtube/channel.json");
  const channel = JSON.parse(readFileSync(file, "utf8"));
  change(channel);
  write(file, channel);
}

export const savePlaylistId = (root, title, id) => changeChannel(root, ({ playlists }) => (playlists.find((playlist) => playlist.title === title).id = id));

/** Whether Google holds the uploads of this project as private. */
export const saveHeld = (root, held) =>
  changeChannel(root, (channel) => {
    if (held) channel.held = true;
    else delete channel.held;
  });

export function saveUpload(film, upload) {
  film.upload = upload;
  write(join(film.folder, "upload.json"), upload);
}

const seconds = (time) => time.split(":").reduce((all, part) => all * 60 + Number(part), 0);

// YouTube shows chapters when there are three or more, the first at 0:00, each ten seconds long or longer.
function whyNoChapters(lines, end) {
  const starts = lines.map((line) => seconds(line.split(" ")[0]));
  if (starts.length < 3) return "there are fewer than three";
  if (starts[0] !== 0) return "the first one does not start at 0:00";
  return [...starts.slice(1), end].some((next, index) => next - starts[index] < 10) ? "one of them is shorter than ten seconds" : undefined;
}

function readFilm(root, name, films) {
  const folder = join(root, "youtube/films", name);
  const at = (file) => join(folder, file);
  const faults = [];
  const own = JSON.parse(read(at("film.json")) ?? "{}");
  const { title = "", tags = [], category = "28", madeForKids, language = "en", thumbnail, pages, recording } = own;
  const captions = read(at("captions.vtt"));
  const chapters = (read(at("chapters.txt")) ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  const description = [(read(at("description.txt")) ?? "").trim(), chapters.join("\n")].filter(Boolean).join("\n\n");
  const fault = (wrong, text) => wrong && faults.push(`youtube/films/${name}: ${text}`);

  for (const key of Object.keys(own)) fault(!KEYS.includes(key), `film.json has an unknown key "${key}"`);
  fault(title.trim() === "" || title.length > 100, "the title must have 1 to 100 characters");
  fault(Buffer.byteLength(description) > 5000, "the description and its chapters have more than 5000 bytes");
  fault(/[<>]/.test(title + description), "YouTube takes no < and no > in a title or a description");
  fault(tags.join(",").length > 450, "the tags have more than 450 characters");
  fault(typeof madeForKids !== "boolean", "film.json must say with madeForKids, true or false, whether the film is for children");
  fault(chapters.some((line) => !/^(\d+:)?\d{1,2}:\d{2} \S/.test(line)), 'a line of chapters.txt is not "0:00 The title"');
  fault(!captions, "captions.vtt is missing");
  fault(pages !== undefined && !(Array.isArray(pages) && pages.every((page) => URL.canParse(page))), "pages must be a list of addresses");
  const image = thumbnail && at(basename(thumbnail));
  fault(image && !existsSync(image), `${thumbnail} is missing`);
  fault(image && ![".png", ".jpg", ".jpeg"].includes(extname(image).toLowerCase()), "the thumbnail must be a PNG or a JPEG");
  fault(image && existsSync(image) && statSync(image).size > 2 * 1024 * 1024, "the thumbnail is larger than 2 MB");

  const notes = [];
  if (captions && chapters.length > 0 && faults.length === 0) {
    const why = whyNoChapters(chapters, (fromVtt(captions).at(-1)?.end ?? 0) / 1000);
    if (why) notes.push(`${name}: YouTube shows no chapters, because ${why}`);
  }
  const video = films && join(films, name, `${name}.mp4`);
  return { name, folder, title: title.trim(), tags, category, madeForKids, language, description, captions, pages, recording, image, video, upload: JSON.parse(read(at("upload.json")) ?? "null"), faults, notes };
}

/** Each film of youtube/films/. `films` is the folder with the recordings. A fault in a file stops each command. */
export function readFilms(root, films) {
  const folder = join(root, "youtube/films");
  const names = existsSync(folder) ? readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => name).sort() : [];
  const all = names.map((name) => readFilm(root, name, films));
  const faults = all.flatMap((film) => film.faults);
  if (faults.length > 0) throw new Error(faults.join("\n"));
  return all;
}

/** Copies what a film of the part film holds. The title and the description are the person's after the first time. */
export function take({ root, folder, still }) {
  const name = basename(folder);
  const record = JSON.parse(read(join(folder, `${name}.film.json`)) ?? "null");
  if (!record || !/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`${folder} is no folder of a film. bin/film make writes one.`);
  const target = join(root, "youtube/films", name);
  const at = (file) => join(target, file);
  mkdirSync(target, { recursive: true });
  const before = JSON.parse(read(at("film.json")) ?? "null");
  const film = before ?? { title: record.title, tags: [], category: "28", madeForKids: null, language: "en" };
  film.recording = digest(readFileSync(join(folder, record.video)));
  if (!existsSync(at("description.txt"))) writeFileSync(at("description.txt"), `${record.description}\n`);
  copyFileSync(join(folder, record.captions), at("captions.vtt"));
  writeFileSync(at("chapters.txt"), `${chapterLines(record.chapters)}\n`);
  if (still !== undefined) {
    const picture = record.steps[Number(still) - 1]?.still;
    if (!picture) throw new Error(`The film has no still ${still}. It has ${record.steps.length}.`);
    copyFileSync(join(folder, picture), at("thumbnail.png"));
    film.thumbnail = "thumbnail.png";
  }
  write(at("film.json"), film);
  return [`youtube/films/${name}/ has the captions, the chapters and the recording ${film.recording.slice(0, 12)}.`, ...(before ? [] : ["Read film.json and description.txt there, and make the words right. Ask the person whether the film is made for children, and write true or false at madeForKids."])];
}
