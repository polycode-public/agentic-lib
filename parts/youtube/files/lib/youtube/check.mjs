// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Whether each film is still there, as a person with its address sees it. YouTube answers this with no sign-in, so the
// weekly check needs no secret: https://oembed.com

import { addressOf } from "./files.mjs";

const SAYS = { 400: "YouTube does not know it", 401: "it is private, or no page may show it", 403: "it is private, or no page may show it", 404: "it is removed" };

/** @returns {Promise<{name: string, state: "there"|"gone"|"held"|"waits"|"unknown", address?: string, text?: string}[]>} */
export async function stateOfFilms(films, fetch) {
  const states = [];
  for (const { name, upload } of films) {
    if (!upload) {
      states.push({ name, state: "waits", text: "it is not on YouTube yet" });
      continue;
    }
    const address = addressOf(upload.id);
    if (upload.held) {
      states.push({ name, state: "held", address, text: `Google holds ${address} as private` });
      continue;
    }
    const asked = `https://www.youtube.com/oembed?${new URLSearchParams({ url: address, format: "json" })}`;
    const status = await fetch(asked).then((response) => response.status, () => 0);
    if (status === 200) states.push({ name, state: "there", address, text: address });
    else if (SAYS[status]) states.push({ name, state: "gone", address, text: `${address}: ${SAYS[status]}` });
    // A fault of YouTube or of the connection says nothing about the film.
    else states.push({ name, state: "unknown", address, text: `${address}: ${status || "no connection"}` });
  }
  return states;
}
