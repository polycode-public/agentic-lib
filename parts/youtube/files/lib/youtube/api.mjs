// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The calls of the YouTube Data API, with fetch.
//
// No call makes anything public. Each write goes through `call`, which refuses a body that would. YouTube makes an upload
// public when it gives no status, so that body is refused too. publish.mjs alone gives the permission, for one film.

import { openAsBlob } from "node:fs";
import { extname } from "node:path";

const API = "https://www.googleapis.com";
const TOKEN = "https://oauth2.googleapis.com/token";
const TRIES = 4;
const IMAGES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg" };
// A film is known to the other calls some seconds after its upload.
const NOT_YET = [5000, 15000, 30000];

const SAYS = {
  quotaExceeded: "Google's quota for today is used. The next day starts at midnight Pacific time. Run the command again then: it goes on from here.",
  uploadLimitExceeded: "The channel cannot take more uploads today. Run the command again tomorrow: it goes on from here.",
  invalid_grant: "The refresh token does not work any more. Run bin/youtube sign-in.",
};

export class Refused extends Error {
  constructor(what, status, reason) {
    super(SAYS[reason] ?? `YouTube refused to ${what}: ${status} ${reason}`);
    this.status = status;
    this.reason = reason;
  }
}

async function refusal(what, response) {
  let reason = "with no reason";
  try {
    const { error } = await response.json();
    // Only a code of Google goes in a message, because a log can be public.
    reason = String(error?.errors?.[0]?.reason ?? error?.status ?? error).replace(/[^\w-]/g, "").slice(0, 60);
  } catch {
    // The answer is no JSON.
  }
  return new Refused(what, response.status, reason);
}

function keepFromPublic({ method, resource, params, body, permission }) {
  if (method === "GET") return;
  const status = body?.status;
  const sends = String(params.part ?? "").split(",").includes("status") || status !== undefined;
  const makes = method === "POST" && ["videos", "playlists"].includes(resource);
  if (!makes && !sends) return;
  const allowed = permission !== undefined && resource === "videos" && method === "PUT" && permission === body?.id;
  const safe = ["unlisted", "private"].includes(status?.privacyStatus) && status.publishAt === undefined;
  if (!safe && !allowed) throw new Error(`The program stopped itself: a ${method} of ${resource} would not stay unlisted or private.`);
}

export class Youtube {
  #fetch;
  #sleep;
  #credentials;
  #quota;
  #token;

  constructor({ fetch, sleep, credentials, quota }) {
    this.#fetch = fetch;
    this.#sleep = sleep;
    this.#credentials = credentials;
    this.#quota = quota;
  }

  async #bearer() {
    if (!this.#token) {
      const { client_id, client_secret, refresh_token } = this.#credentials;
      const body = new URLSearchParams({ client_id, client_secret, refresh_token, grant_type: "refresh_token" });
      const response = await this.#fetch(TOKEN, { method: "POST", body });
      if (!response.ok) throw await refusal("sign in", response);
      this.#token = (await response.json()).access_token;
    }
    return `Bearer ${this.#token}`;
  }

  /** One call. `media` is { type, data } of a file that goes with the body. */
  async call(method, resource, params = {}, { body, media, permission, path = resource, headers = {} } = {}) {
    keepFromPublic({ method, resource, params, body, permission });
    const url = new URL(`${media || params.uploadType ? "/upload" : ""}/youtube/v3/${path}`, API);
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    const init = { method, headers: { authorization: await this.#bearer(), ...headers } };
    if (media) {
      const boundary = `part-${crypto.randomUUID()}`;
      init.headers["content-type"] = body ? `multipart/related; boundary=${boundary}` : media.type;
      init.body = body
        ? new Blob([`--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(body)}\r\n--${boundary}\r\ncontent-type: ${media.type}\r\n\r\n`, media.data, `\r\n--${boundary}--`])
        : media.data;
    } else if (body) {
      init.headers["content-type"] = "application/json; charset=UTF-8";
      init.body = JSON.stringify(body);
    }
    // Only a read is sent again after a failure: a write that failed can have done its work.
    for (let tries = 1; ; tries += 1) {
      this.#quota.count(method, resource);
      const response = await this.#fetch(url, init);
      if (response.ok) return response;
      if (method !== "GET" || response.status < 500 || tries === TRIES) throw await refusal(`${method} ${path}`, response);
      await this.#sleep(1000 * 2 ** tries);
    }
  }

  async #json(...given) {
    return (await this.call(...given)).json();
  }

  async #all(resource, params) {
    const items = [];
    for (let pageToken; ; ) {
      const page = await this.#json("GET", resource, { ...params, maxResults: 50, ...(pageToken && { pageToken }) });
      items.push(...(page.items ?? []));
      pageToken = page.nextPageToken;
      if (!pageToken) return items;
    }
  }

  async ownChannel() {
    const { items = [] } = await this.#json("GET", "channels", { part: "snippet,contentDetails", mine: true });
    if (items.length === 0) throw new Error("The account that gave the consent has no channel on YouTube.");
    return { id: items[0].id, title: items[0].snippet.title, uploads: items[0].contentDetails?.relatedPlaylists?.uploads };
  }

  /** Throws when the consent is for another channel, because each write would go there. */
  async signInAs(id) {
    const own = await this.ownChannel();
    if (own.id !== id) throw new Error(`The consent is for the channel ${own.id} (${own.title}), and youtube/channel.json names ${id}. Run bin/youtube sign-in, and choose the right channel.`);
  }

  async videos(ids) {
    const found = [];
    for (let at = 0; at < ids.length; at += 50) {
      const { items = [] } = await this.#json("GET", "videos", { part: "snippet,status", id: ids.slice(at, at + 50).join(",") });
      found.push(...items);
    }
    return found;
  }

  /** Each film of the channel, { id, title, privacyStatus }, also one that no file names. */
  async allFilms() {
    const { uploads } = await this.ownChannel();
    try {
      const items = await this.#all("playlistItems", { part: "snippet,status", playlistId: uploads });
      return items.map(({ snippet, status }) => ({ id: snippet.resourceId.videoId, title: snippet.title, privacyStatus: status.privacyStatus }));
    } catch (error) {
      // A channel with no film has no such list.
      if (error.status === 404) return [];
      throw error;
    }
  }

  playlists = () => this.#all("playlists", { part: "snippet,status", mine: true });
  playlistItems = (playlistId) => this.#all("playlistItems", { part: "snippet", playlistId });

  /** Sends a film, unlisted, and gives its id. A connection that breaks goes on from the last byte that arrived. */
  async upload(file, { snippet, madeForKids }) {
    const film = await openAsBlob(file, { type: "video/mp4" });
    const started = await this.call(
      "POST",
      "videos",
      { uploadType: "resumable", part: "snippet,status" },
      {
        body: { snippet, status: { privacyStatus: "unlisted", selfDeclaredMadeForKids: madeForKids, embeddable: true } },
        headers: { "x-upload-content-length": String(film.size), "x-upload-content-type": "video/mp4" },
      },
    );
    const session = started.headers.get("location");
    if (!session) throw new Error("YouTube gave no address for the upload.");
    let from = 0;
    let failure;
    for (let tries = 1; tries <= TRIES; tries += 1) {
      const range = from > 0 ? { "content-range": `bytes ${from}-${film.size - 1}/${film.size}` } : {};
      const sent = from < film.size ? await this.#send(session, film.slice(from), range) : undefined;
      if (sent?.ok) return this.#idIn(sent);
      if (sent && sent.status < 500 && sent.status !== 308) throw await refusal("take the film", sent);
      failure = sent?.status ?? "no connection";
      await this.#sleep(1000 * 2 ** tries);
      const asked = await this.#send(session, undefined, { "content-range": `bytes */${film.size}` });
      if (asked?.ok) return this.#idIn(asked);
      if (asked?.status === 308) from = Number(/-(\d+)$/.exec(asked.headers.get("range") ?? "")?.[1] ?? -1) + 1;
    }
    throw new Error(`The upload did not arrive after ${TRIES} tries (${failure}). Look in YouTube Studio for a part of it before you run the command again.`);
  }

  async #idIn(response) {
    const { id } = await response.json().catch(() => ({}));
    if (!id) throw new Error("YouTube took the film and gave no address. Run bin/youtube plan, which finds the film by its title.");
    return id;
  }

  // The session's address is the permission for this one upload, so it has no token.
  async #send(session, body, headers) {
    try {
      return await this.#fetch(session, { method: "PUT", headers, body });
    } catch {
      return undefined;
    }
  }

  async #whenKnown(work) {
    for (const pause of [...NOT_YET, undefined]) {
      try {
        return await work();
      } catch (error) {
        if (error.status !== 404 || pause === undefined) throw error;
        await this.#sleep(pause);
      }
    }
    return undefined;
  }

  /** Writes the captions of a film, and gives the id of the track. With `id` it replaces that track. */
  async captions({ id, videoId, language, text }) {
    const media = { type: "application/octet-stream", data: text };
    const body = id ? { id } : { snippet: { videoId, language, name: "", isDraft: false } };
    const answer = await this.#whenKnown(() => this.#json(id ? "PUT" : "POST", "captions", { uploadType: "multipart", part: id ? "id" : "snippet" }, { body, media }));
    return answer.id;
  }

  async thumbnail(videoId, file) {
    const media = { type: IMAGES[extname(file).toLowerCase()], data: await openAsBlob(file) };
    await this.#whenKnown(() => this.call("POST", "thumbnails", { uploadType: "media", videoId }, { media, path: "thumbnails/set" }));
  }

  snippet = (id, snippet) => this.call("PUT", "videos", { part: "snippet" }, { body: { id, snippet } });

  /** Writes the whole status, because YouTube sets each field that is absent to its default. */
  status(id, live, privacyStatus, permission) {
    const { embeddable, license, publicStatsViewable, selfDeclaredMadeForKids, containsSyntheticMedia } = live;
    const status = { embeddable, license, publicStatsViewable, selfDeclaredMadeForKids, containsSyntheticMedia, privacyStatus };
    return this.call("PUT", "videos", { part: "status" }, { body: { id, status }, permission });
  }

  async addPlaylist({ title, description }) {
    return (await this.#json("POST", "playlists", { part: "snippet,status" }, { body: { snippet: { title, description }, status: { privacyStatus: "unlisted" } } })).id;
  }
  setPlaylist = (id, { title, description }) => this.call("PUT", "playlists", { part: "snippet" }, { body: { id, snippet: { title, description } } });

  #item = (playlistId, videoId, position) => ({ playlistId, position, resourceId: { kind: "youtube#video", videoId } });
  addItem = (playlistId, videoId, position) => this.call("POST", "playlistItems", { part: "snippet" }, { body: { snippet: this.#item(playlistId, videoId, position) } });
  moveItem = (id, playlistId, videoId, position) => this.call("PUT", "playlistItems", { part: "snippet" }, { body: { id, snippet: this.#item(playlistId, videoId, position) } });
  removeItem = (id) => this.call("DELETE", "playlistItems", { id });
}
