// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Does the steps of a plan, one after the other. Each step writes its result in the files at once, so that a run that stops
// goes on from there, and no film is uploaded two times.

import { readFileSync } from "node:fs";
import { addressOf, digest, saveHeld, savePlaylistId, saveUpload } from "./files.mjs";
import { isHeld } from "./plan.mjs";
import { LOOKS } from "./quota.mjs";

const PAUSE = 15000;

// YouTube has the status of an upload when it has read the film.
async function readBack(youtube, id, sleep) {
  for (let looks = 1; ; looks += 1) {
    const [video] = await youtube.videos([id]);
    const state = video?.status.uploadStatus;
    // The body of the upload says "unlisted". This is for the day on which YouTube does something else with it.
    if (video?.status.privacyStatus === "public") {
      await youtube.status(id, video.status, "unlisted");
      throw new Error(`YouTube made ${addressOf(id)} public, and nobody said yes. It is unlisted again, and the run stopped. Look at the channel in YouTube Studio before you run a command again.`);
    }
    if (["failed", "rejected", "deleted"].includes(state)) throw new Error(`YouTube did not keep ${addressOf(id)}: ${state}, ${video.status.failureReason ?? video.status.rejectionReason ?? "with no reason"}`);
    if (video && (state === "processed" || isHeld(video))) return video;
    if (looks === LOOKS) throw new Error(`YouTube still reads ${addressOf(id)}. Run bin/youtube plan later.`);
    await sleep(PAUSE);
  }
}

const snippetOf = ({ title, description, tags, category, language }) => ({ title, description, tags, categoryId: category, defaultLanguage: language });

const STEPS = {
  async upload({ film }, { youtube, world }) {
    const { upload } = film;
    const old = upload ? [...(upload.old ?? []), upload.id] : [];
    const id = await youtube.upload(film.video, { snippet: snippetOf(film), madeForKids: film.madeForKids });
    saveUpload(film, { id, by: "program", recording: film.recording, held: false, old });
    world.print(`  ${addressOf(id)}`);
    const video = await readBack(youtube, id, world.sleep);
    if (!isHeld(video)) {
      saveHeld(world.root, false);
      return world.print(`  YouTube says that it is ${video.status.privacyStatus}.`);
    }
    saveHeld(world.root, true);
    saveUpload(film, { ...film.upload, held: true });
    throw new Error(`Google holds ${addressOf(id)} as private, and no person can see it. The run stopped. The skill youtube says how a person uploads the film in YouTube Studio.`);
  },
  snippet: ({ film }, { youtube }) => youtube.snippet(film.upload.id, snippetOf(film)),
  async captions({ film }, { youtube }) {
    const id = await youtube.captions({ id: film.upload.captions?.id, videoId: film.upload.id, language: film.language, text: film.captions });
    saveUpload(film, { ...film.upload, captions: { id, sha256: digest(film.captions) } });
  },
  async thumbnail({ film }, { youtube }) {
    await youtube.thumbnail(film.upload.id, film.image);
    saveUpload(film, { ...film.upload, thumbnail: { sha256: digest(readFileSync(film.image)) } });
  },
  async old(step, context) {
    await context.youtube.status(step.id, step.status, "private");
    STEPS.forget(step);
  },
  forget: ({ film, id }) => saveUpload(film, { ...film.upload, old: film.upload.old.filter((one) => one !== id) }),
  async playlist(step, context) {
    STEPS["playlist-id"]({ ...step, id: await context.youtube.addPlaylist(step.playlist) }, context);
  },
  "playlist-id"({ playlist, id }, { world }) {
    playlist.id = id;
    savePlaylistId(world.root, playlist.title, id);
  },
  "playlist-text": ({ playlist, id }, { youtube }) => youtube.setPlaylist(id, playlist),
  "remove-item": ({ id }, { youtube }) => youtube.removeItem(id),
  "add-item": ({ playlist, film, id, position }, { youtube }) => youtube.addItem(playlist.id, id ?? film.upload.id, position),
  "move-item": ({ playlist, item, id, position }, { youtube }) => youtube.moveItem(item, playlist.id, id, position),
};

export async function applySteps({ steps, youtube, world }) {
  for (const step of steps) {
    world.print(`> ${step.text}`);
    await STEPS[step.do](step, { youtube, world });
  }
}
