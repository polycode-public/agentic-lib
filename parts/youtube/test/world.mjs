// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// A repository with the files of this part and of those that it requires, and a stand-in of YouTube, of Google's sign-in and
// of gh. The stand-in keeps what it gets, as the service does, and it records each request.

import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
// The program imports the part film by its path in a repository.
const laid = mkdtempSync(join(tmpdir(), "youtube-test-"));
after(() => rmSync(laid, { recursive: true, force: true }));
for (const part of ["film", "secrets", "youtube"]) cpSync(at(`../../${part}/files`), laid, { recursive: true });
export const load = (path) => import(join(laid, path));
const { main } = await load("lib/youtube/program.mjs");

export const CHANNEL = `UC${"a".repeat(22)}`;
const UPLOADS = `UU${"a".repeat(22)}`;
const answer = (status, body, headers) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
const refuse = (status, reason) => answer(status, { error: { errors: [{ reason }], message: "secret detail" } });
const hash = (text) => createHash("sha256").update(text).digest("hex");

export class Standin {
  videos = new Map();
  captions = new Map();
  thumbnails = new Map();
  playlists = new Map();
  items = [];
  requests = [];
  pages = {};
  /** Google holds each upload as private. */
  holds = false;
  /** Gives an answer in place of the service's own, or nothing. */
  before = () => undefined;
  #sessions = new Map();
  #count = 0;

  #id = (kind) => `${kind}${String((this.#count += 1)).padStart(11 - kind.length, "0")}`;
  #snippetIn = (body) => JSON.parse(/\r\n\r\n(\{[\s\S]*?\})\r\n--/.exec(body)[1]);

  addVideo({ snippet, status }) {
    const id = this.#id("video");
    this.videos.set(id, { id, snippet: { ...snippet, channelId: CHANNEL }, status: { license: "youtube", publicStatsViewable: true, embeddable: true, selfDeclaredMadeForKids: false, uploadStatus: "processed", ...status } });
    return id;
  }

  fetch = async (address, init = {}) => {
    const url = new URL(address);
    const method = init.method ?? "GET";
    const body = init.body instanceof Blob ? Buffer.from(await init.body.arrayBuffer()).toString("latin1") : init.body?.toString();
    const resource = url.pathname.replace(/^(\/upload)?\/youtube\/v3\//, "");
    this.requests.push({ method, url, resource, body, headers: init.headers ?? {} });
    const instead = this.before({ method, url, resource, body });
    if (instead) return instead;
    if (url.hostname === "oauth2.googleapis.com") return answer(200, { access_token: "access-1", refresh_token: "refresh-new" });
    if (url.hostname === "www.youtube.com") return this.#oembed(new URL(url.searchParams.get("url")).pathname.slice(1));
    if (url.hostname !== "www.googleapis.com") return address in this.pages ? new Response(this.pages[address]) : new Response("", { status: 404 });
    if (url.pathname.startsWith("/session/")) return this.#take(url.pathname, body, init.headers);
    if (init.headers.authorization !== "Bearer access-1") return refuse(401, "authError");
    return this.#api(method, resource, url, body);
  };

  #oembed(id) {
    const video = this.videos.get(id);
    return new Response("{}", { status: !video ? 404 : video.status.privacyStatus === "private" ? 401 : 200 });
  }

  #take(path, body, headers) {
    const session = this.#sessions.get(path);
    if (body) session.data += body;
    if (session.data.length < session.size) return new Response(null, { status: 503, headers: {} });
    const { snippet, status } = session.video;
    return answer(200, { id: (session.id ??= this.addVideo({ snippet, status: { ...status, privacyStatus: this.holds ? "private" : status.privacyStatus } })) });
  }

  // As the service does: a write replaces each part that it names.
  #api(method, resource, { searchParams }, body) {
    const sent = method !== "GET" && body?.startsWith("{") ? JSON.parse(body) : undefined;
    const ids = (searchParams.get("id") ?? "").split(",");
    if (resource === "channels") return answer(200, { items: [{ id: CHANNEL, snippet: { title: "The channel" }, contentDetails: { relatedPlaylists: { uploads: UPLOADS } } }] });
    // The list of all films of the channel. A channel with no film has none.
    if (resource === "playlistItems" && method === "GET" && searchParams.get("playlistId") === UPLOADS) {
      const own = [...this.videos.values()].map(({ id, snippet, status }) => ({ snippet: { title: snippet.title, resourceId: { videoId: id } }, status: { privacyStatus: status.privacyStatus } }));
      return own.length > 0 ? answer(200, { items: own }) : refuse(404, "playlistNotFound");
    }
    if (resource === "videos" && method === "GET") return answer(200, { items: ids.flatMap((id) => this.videos.get(id) ?? []) });
    if (resource === "videos" && method === "POST") {
      const path = `/session/${this.#sessions.size + 1}`;
      const size = Number(this.requests.at(-1).headers["x-upload-content-length"]);
      this.#sessions.set(path, { video: { ...sent, status: { privacyStatus: "public", ...sent.status } }, size, data: "" });
      return answer(200, {}, { location: `https://www.googleapis.com${path}` });
    }
    if (resource === "videos") {
      const video = this.videos.get(sent.id);
      if (!video) return refuse(404, "videoNotFound");
      if (sent.snippet) video.snippet = { ...sent.snippet, channelId: CHANNEL };
      if (sent.status) video.status = { ...sent.status, uploadStatus: "processed" };
      return answer(200, video);
    }
    if (resource === "captions") {
      const { id = this.#id("track"), snippet } = this.#snippetIn(body);
      this.captions.set(id, { videoId: snippet?.videoId ?? this.captions.get(id).videoId, text: body });
      return answer(200, { id });
    }
    if (resource === "thumbnails/set") {
      this.thumbnails.set(searchParams.get("videoId"), hash(body));
      return answer(200, {});
    }
    if (resource === "playlists" && method === "GET") return answer(200, { items: [...this.playlists.values()] });
    if (resource === "playlists") {
      const id = sent.id ?? this.#id("list");
      this.playlists.set(id, { status: { privacyStatus: "public" }, ...this.playlists.get(id), ...sent, id });
      return answer(200, { id });
    }
    return this.#items(method, searchParams, sent);
  }

  #items(method, searchParams, sent) {
    const list = searchParams.get("playlistId") ?? sent?.snippet.playlistId;
    if (method === "GET") return answer(200, { items: this.items.filter(({ snippet }) => snippet.playlistId === list) });
    const index = this.items.findIndex(({ id }) => id === (sent?.id ?? searchParams.get("id")));
    const [found] = index < 0 ? [{ id: this.#id("item") }] : this.items.splice(index, 1);
    if (method === "DELETE") return new Response(null, { status: 204 });
    this.items.splice(sent.snippet.position, 0, { ...found, snippet: sent.snippet });
    return answer(200, {});
  }

  /** The films of a playlist, in their order. */
  filmsOf = (title) => this.items.filter(({ snippet }) => this.playlists.get(snippet.playlistId).snippet.title === title).map(({ snippet }) => snippet.resourceId.videoId);
  get writes() {
    return this.requests.filter(({ method, url }) => method !== "GET" && url.hostname === "www.googleapis.com");
  }
}

/** gh, with the open issues in a list. */
export function newGh() {
  const issues = [];
  const gh = (args, input) => {
    const [thing, action, number] = args;
    if (thing === "label") return "";
    if (action === "list") return JSON.stringify(issues.filter(({ isOpen }) => isOpen));
    if (action === "create") issues.push({ number: issues.length + 1, title: args[args.indexOf("--title") + 1], body: input, isOpen: true });
    const issue = issues.find((one) => one.number === Number(number));
    if (action === "edit") issue.body = input;
    if (action === "close") issue.isOpen = false;
    return "";
  };
  return { gh, issues };
}

const CAPTIONS = "WEBVTT\n\n1\n00:00:00.000 --> 00:00:40.000\nA person sends a message.\n";

export function newWorld({ channel = {}, films = ["contact"] } = {}) {
  const root = mkdtempSync(join(laid, "repository-"));
  const youtube = new Standin();
  const { gh, issues } = newGh();
  const write = (path, text) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), typeof text === "string" ? text : JSON.stringify(text, null, 2));
  };
  const read = (path) => (existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : undefined);
  write("youtube/channel.json", { channel: CHANNEL, playlists: [], ...channel });

  /** The recording of a film, as the part film writes it. */
  const record = (name, take = "one") => {
    const step = { name: "Open", still: "stills/01-open.png" };
    const chapters = ["One", "Two", "Three"].map((title, index) => ({ start: index * 12000, title }));
    write(`target/film/${name}/${name}.film.json`, { name, title: `How to ${name}`, description: `The film ${name}.`, video: `${name}.mp4`, captions: `${name}.vtt`, chapters, steps: [step] });
    write(`target/film/${name}/${name}.mp4`, `film ${name} ${take}`.repeat(50));
    write(`target/film/${name}/${name}.vtt`, CAPTIONS);
    write(`target/film/${name}/stills/01-open.png`, `picture ${name} ${take}`);
  };

  let clock = Date.parse("2027-01-04T20:00:00Z");
  const world = {
    root,
    youtube,
    issues,
    write,
    read,
    record,
    json: (path) => JSON.parse(read(path)),
    upload: (name) => JSON.parse(read(`youtube/films/${name}/upload.json`) ?? "null"),
    change: (path, change) => write(path, { ...JSON.parse(read(path)), ...change }),
    later: (hours) => (clock += hours * 3600000),
    /** Runs bin/youtube, and gives its exit code and what it printed. */
    async run(...args) {
      const lines = [];
      const status = await main(args, {
        root,
        fetch: youtube.fetch,
        print: (line) => lines.push(line),
        now: () => new Date(clock),
        sleep: async () => {},
        env: { YOUTUBE_CREDENTIALS: JSON.stringify({ client_id: "client-1", client_secret: "hidden-1", refresh_token: "hidden-2" }) },
        gh,
        ...world.outside,
      });
      return { status, out: lines.join("\n") };
    },
    outside: {},
    take: (name) => world.run("take", join(root, "target/film", name), "--still", "1"),
  };
  world.ready = (async () => {
    for (const name of films) {
      record(name);
      await world.take(name);
      world.change(`youtube/films/${name}/film.json`, { madeForKids: false });
    }
    return world;
  })();
  return world.ready;
}
