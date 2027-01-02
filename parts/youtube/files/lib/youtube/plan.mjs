// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What differs between the files and the channel. It reads values and gives steps, and calls nothing.

import { existsSync, readFileSync } from "node:fs";
import { addressOf, digest } from "./files.mjs";
import { UNITS } from "./quota.mjs";

const sameSet = (one, two) => one.length === two.length && one.every((value) => two.includes(value));
const textOf = (value) => (value ?? "").replaceAll("\r\n", "\n").trim();

/** The privacy that YouTube shows, for an upload that asked for unlisted: private says that Google holds it. */
export const isHeld = (video) => video.status.privacyStatus === "private";

function snippetStep(film, { snippet }) {
  const changed = [
    textOf(snippet.title) !== film.title && "title",
    textOf(snippet.description) !== film.description && "description",
    !sameSet(snippet.tags ?? [], film.tags) && "tags",
    snippet.categoryId !== film.category && "category",
    snippet.defaultLanguage !== film.language && "language",
  ].filter(Boolean);
  return changed.length > 0 && { do: "snippet", film, units: UNITS.write, text: `${film.name}: write the ${changed.join(", the ")}` };
}

function textSteps(film, upload) {
  const steps = [];
  if (upload?.captions?.sha256 !== digest(film.captions)) {
    steps.push({ do: "captions", film, units: upload?.captions ? UNITS.captionsUpdate : UNITS.captionsInsert, text: `${film.name}: write the captions` });
  }
  if (film.image && upload?.thumbnail?.sha256 !== digest(readFileSync(film.image))) steps.push({ do: "thumbnail", film, units: UNITS.write, text: `${film.name}: write the thumbnail` });
  return steps;
}

function uploadSteps(film, live, notes) {
  // A private one is an old recording that the program took back.
  const twin = live.unnamed.find(({ title, privacyStatus }) => textOf(title) === film.title && privacyStatus !== "private");
  if (twin) notes.push(`${film.name}: no upload, because ${addressOf(twin.id)} is on the channel with its title, and no file names it. When it is this film, run bin/youtube adopt ${film.name} ${addressOf(twin.id)}. When it is another one, change one of the titles`);
  else if (!film.recording) notes.push(`${film.name}: film.json names no recording. Run bin/youtube take`);
  else if (!existsSync(film.video) || digest(readFileSync(film.video)) !== film.recording) notes.push(`${film.name}: its recording is not at ${film.video}, so there is no upload. Get it, or make it and run bin/youtube take`);
  else {
    const text = `${film.name}: upload the ${film.upload ? `new recording, unlisted. ${addressOf(film.upload.id)} stays until each page has the new address` : "film, unlisted"}`;
    return [{ do: "upload", film, uploads: 1, text }, ...textSteps(film)];
  }
  return [];
}

// How many people can see a film, from nobody to everybody.
const OPEN = ["private", "unlisted", "public"];

// An old recording goes when nobody can meet it any more: each page has the new address, and the new film is as open.
function oldSteps(film, live, notes) {
  return (film.upload.old ?? []).flatMap((id) => {
    const video = live.videos.get(id);
    if (!video || video.status.privacyStatus === "private") return [{ do: "forget", film, id, text: `${film.name}: take the old ${addressOf(id)} out of upload.json. No person can see it` }];
    const stays = (why) => {
      notes.push(`${film.name}: the old ${addressOf(id)} stays, because ${why}`);
      return [];
    };
    if (!film.pages) return stays("film.json does not say with pages which pages show the film");
    const late = live.pages.get(film.name).filter(({ good }) => !good);
    if (late.length > 0) return stays(`these pages do not have the new address alone: ${late.map(({ address }) => address).join(", ")}`);
    const { privacyStatus, uploadStatus } = live.videos.get(film.upload.id).status;
    if (uploadStatus !== "processed") return stays(`YouTube has the new one as ${uploadStatus}`);
    if (OPEN.indexOf(privacyStatus) < OPEN.indexOf(video.status.privacyStatus)) return stays(`the new one is ${privacyStatus}. ${privacyStatus === "private" ? "A person looks at it in YouTube Studio" : `A person runs bin/youtube publish ${film.name}`}`);
    return [{ do: "old", film, id, status: video.status, units: UNITS.write, text: `${film.name}: make the old ${addressOf(id)} private` }];
  });
}

// The film as a playlist holds it: its id, no id when this run uploads it, or nothing. A public playlist would show an
// unlisted film to everyone, with no yes of a person. So it gets no such film.
function inPlaylist(film, isOpen, live, notes, title) {
  const { name, upload, willUpload } = film;
  if (isOpen) {
    const id = [upload?.id, ...(upload?.old ?? [])].find((one) => live.videos.get(one)?.status.privacyStatus === "public");
    if (!id) notes.push(`${name}: it is not in the playlist "${title}", because the playlist is public and the film is not`);
    return id ? [{ name, film, id }] : [];
  }
  if (willUpload) return [{ name, film }];
  return upload && !upload.held && live.videos.has(upload.id) ? [{ name, film, id: upload.id }] : [];
}

function playlistSteps(playlist, films, live, notes) {
  const { title, description = "" } = playlist;
  const now = live.playlists.get(title);
  const steps = [];
  const add = (step) => steps.push({ units: UNITS.write, playlist, ...step });
  if (!now) add({ do: "playlist", text: `playlist "${title}": make it, unlisted` });
  else if (now.id !== playlist.id) steps.push({ do: "playlist-id", playlist, id: now.id, text: `playlist "${title}": write its id in channel.json` });
  if (now && (textOf(now.snippet.description) !== textOf(description) || now.snippet.title !== title)) add({ do: "playlist-text", id: now.id, text: `playlist "${title}": write its description` });

  const wanted = playlist.films.flatMap((name) => {
    const film = films.find((one) => one.name === name);
    if (!film) throw new Error(`The playlist "${title}" names the film "${name}", and there is no youtube/films/${name}/`);
    return inPlaylist(film, now?.status.privacyStatus === "public", live, notes, title);
  });
  const items = (now?.items ?? []).map(({ id, snippet }) => ({ id, videoId: snippet.resourceId.videoId }));
  const kept = [];
  for (const item of items) {
    const isWanted = wanted.some(({ id }) => id === item.videoId) && !kept.some(({ videoId }) => videoId === item.videoId);
    if (isWanted) kept.push(item);
    else add({ do: "remove-item", id: item.id, text: `playlist "${title}": take ${addressOf(item.videoId)} out` });
  }
  for (const [position, { name, film, id }] of wanted.entries()) {
    if (id !== undefined && kept[position]?.videoId === id) continue;
    const at = id === undefined ? -1 : kept.findIndex(({ videoId }) => videoId === id);
    if (at < 0) add({ do: "add-item", film, id, position, text: `playlist "${title}": add ${name} at ${position + 1}` });
    else add({ do: "move-item", item: kept[at].id, id, position, text: `playlist "${title}": move ${name} to ${position + 1}` });
    const [item] = at < 0 ? [{ videoId: id }] : kept.splice(at, 1);
    kept.splice(position, 0, item);
  }
  return steps;
}

/**
 * @param {{films: object[], channel: object, live: {videos: Map, playlists: Map, pages: Map}, audited?: boolean}} given
 * @returns {{steps: object[], notes: string[]}}
 */
export function planOf({ films, channel, live, audited = false }) {
  const notes = films.flatMap((film) => film.notes);
  const steps = [];
  // One upload by this program that Google left unlisted shows that the next ones stay so too.
  const proven = channel.held !== true && films.some(({ upload }) => upload?.by === "program" && !upload.held);
  const isBlocked = channel.held === true && !audited;
  let tested = proven;
  for (const film of films) {
    const { upload } = film;
    const video = upload && live.videos.get(upload.id);
    film.willUpload = false;
    if (upload && !video) {
      notes.push(`${film.name}: ${addressOf(upload.id)} is gone from YouTube. To upload the film again, delete youtube/films/${film.name}/upload.json`);
      continue;
    }
    if (!upload || upload.recording !== film.recording || (upload.held && audited)) {
      const own = uploadSteps(film, live, notes);
      if (own.length > 0 && isBlocked) notes.push(`${film.name}: no upload, because Google holds the uploads of this project as private. The skill youtube says what to do`);
      else if (own.length > 0 && !tested) {
        steps.push(...own);
        film.willUpload = true;
        // The others wait until the first one shows that Google does not hold it.
        tested = "once";
      } else if (own.length > 0 && tested === "once") notes.push(`${film.name}: its upload waits for the next run, because the first upload is a test`);
      else if (own.length > 0) {
        steps.push(...own);
        film.willUpload = true;
      }
      if (film.willUpload || !upload) continue;
    }
    if (upload.held) notes.push(`${film.name}: Google holds ${addressOf(upload.id)} as private. The skill youtube says what to do`);
    else if (isHeld(video)) notes.push(`${film.name}: ${addressOf(upload.id)} is private, so no person can see it. A person changes that in YouTube Studio`);
    // The texts belong to the recording that the files name.
    if (upload.recording === film.recording) {
      const snippet = snippetStep(film, video);
      if (snippet) steps.push(snippet);
      steps.push(...textSteps(film, upload));
    }
    steps.push(...oldSteps(film, live, notes));
  }
  for (const playlist of channel.playlists) steps.push(...playlistSteps(playlist, films, live, notes));
  return { steps, notes };
}
