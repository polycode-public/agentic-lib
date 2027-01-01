// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Makes one film public, after a person says yes in a terminal. This is the only file that gives api.mjs the permission.
// No workflow and no agent has a terminal, so none of them can do it.

import { addressOf } from "./files.mjs";

export async function publish({ film, world, connect }) {
  const { name, upload } = film;
  if (!upload) throw new Error(`${name} has no address on YouTube. Run bin/youtube apply first.`);
  const youtube = await connect();
  const [video] = await youtube.videos([upload.id]);
  if (!video) throw new Error(`${addressOf(upload.id)} is gone from YouTube.`);
  if (video.status.privacyStatus === "public") return world.print(`${name} is public already: ${addressOf(upload.id)}`);
  if (upload.held) throw new Error(`Google holds ${addressOf(upload.id)} as private. The skill youtube says what to do.`);
  if (upload.recording !== film.recording) throw new Error(`${name} has a newer recording that is not on YouTube. Run bin/youtube apply first.`);
  world.print(`"${video.snippet.title}"\n${addressOf(upload.id)}\nEverybody can find it after this. Watch it before you answer.`);
  const answer = await world.ask(`Type ${name} to make it public: `, world.env);
  if (answer !== name) throw new Error("The film stays as it is.");
  await youtube.status(upload.id, video.status, "public", upload.id);
  const [after] = await youtube.videos([upload.id]);
  if (after?.status.privacyStatus !== "public") throw new Error(`YouTube says that ${addressOf(upload.id)} is ${after?.status.privacyStatus ?? "gone"}.`);
  return world.print(`${name} is public: ${addressOf(upload.id)}`);
}
