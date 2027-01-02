// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Nothing becomes public without the command publish and the yes of a person.

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { load, newWorld } from "./world.mjs";

const { Youtube } = await load("lib/youtube/api.mjs");
const { Quota } = await load("lib/youtube/quota.mjs");
const files = fileURLToPath(new URL("../files", import.meta.url));

// Each write that the service would take as public: the value, a date for it, or an upload that says nothing.
const opens = ({ method, resource, body }) => {
  if (body === undefined || !["videos", "playlists"].includes(resource)) return false;
  const { status } = JSON.parse(body);
  return status?.privacyStatus === "public" || status?.publishAt !== undefined || (method === "POST" && status?.privacyStatus === undefined);
};

test("no command but publish sends anything that opens a film", async () => {
  const world = await newWorld({ films: ["contact", "orders"], channel: { playlists: [{ title: "Guides", films: ["orders", "contact"] }] } });
  await world.run("apply");
  await world.run("apply");
  const { id } = world.upload("contact");
  world.youtube.videos.get(id).status.privacyStatus = "public";
  world.change("youtube/films/contact/film.json", { title: "Another", pages: [] });
  await world.run("apply");
  world.record("contact", "two");
  await world.take("contact");
  for (const args of [["apply"], ["apply", "--audited"], ["adopt", "contact", `https://youtu.be/${id}`], ["check", "--issue"], ["plan"]]) await world.run(...args);
  assert.ok(world.youtube.writes.length > 15);
  assert.deepEqual(world.youtube.writes.filter(opens), []);
});

test("an upload that YouTube shows as public is closed at once, also while YouTube still reads it", async () => {
  for (const uploadStatus of ["uploaded", "processed"]) {
    const world = await newWorld({ films: ["contact", "orders"] });
    const { youtube } = world;
    youtube.before = ({ resource, method, url }) => {
      const video = resource === "videos" && method === "GET" && youtube.videos.get(url.searchParams.get("id"));
      if (video && !youtube.writes.some((one) => one.resource === "videos" && one.method === "PUT")) Object.assign(video.status, { privacyStatus: "public", uploadStatus });
      return undefined;
    };
    const { status, out } = await world.run("apply");
    assert.equal(status, 1, out);
    assert.match(out, /YouTube made \S+ public, and nobody said yes\. It is unlisted again/);
    assert.equal(youtube.videos.get(world.upload("contact").id).status.privacyStatus, "unlisted");
    assert.equal(youtube.captions.size, 0, "the run stopped");
  }
});

test("publish makes the one film public after the person types its name, and keeps the rest of its status", async () => {
  const world = await newWorld({ films: ["contact", "orders"] });
  await world.run("apply");
  await world.run("apply");
  const privacy = (name) => world.youtube.videos.get(world.upload(name).id).status;
  for (const answer of ["", "yes", "orders"]) {
    world.outside = { ask: async () => answer };
    const { status, out } = await world.run("publish", "contact");
    assert.equal(status, 1);
    assert.match(out, /The film stays as it is/);
  }
  assert.deepEqual(world.youtube.writes.filter(opens), []);
  const before = privacy("contact");
  world.outside = { ask: async () => "contact" };
  const { status, out } = await world.run("publish", "contact");
  assert.equal(status, 0, out);
  assert.deepEqual(privacy("contact"), { ...before, privacyStatus: "public" });
  assert.equal(privacy("orders").privacyStatus, "unlisted");
  assert.equal(world.youtube.writes.filter(opens).length, 1);
});

test("with no terminal, publish asks nobody and changes nothing", async () => {
  const world = await newWorld();
  await world.run("apply");
  const { status, out } = await world.run("publish", "contact");
  assert.equal(status, 1);
  assert.match(out, /Run it in a terminal window of your own/);
  assert.deepEqual(world.youtube.writes.filter(opens), []);
  // The same in a program of its own, with the answer in a pipe.
  const script = `import { askInTerminal } from ${JSON.stringify(join(files, "lib/youtube/sign-in.mjs"))}; await askInTerminal("?", {});`;
  assert.notEqual(spawnSync(process.execPath, ["--input-type=module", "-e", script], { input: "contact\n" }).status, 0);
});

test("the client refuses a write that would open a film, whoever asks for it", async () => {
  let sent = 0;
  const youtube = new Youtube({ fetch: async () => (sent += 1) && new Response('{"access_token":"x"}'), sleep: async () => {}, credentials: {}, quota: new Quota({ now: () => new Date() }) });
  for (const [method, resource, part, body, permission] of [
    ["POST", "videos", "snippet", { snippet: {} }],
    ["POST", "videos", "snippet,status", { status: { privacyStatus: "public" } }, "a"],
    ["PUT", "videos", "status", { id: "a", status: { privacyStatus: "public" } }],
    ["PUT", "videos", "status", { id: "a", status: { privacyStatus: "public" } }, "b"],
    ["PUT", "videos", "snippet,status", { id: "a", snippet: {} }],
    ["PUT", "videos", "status", { id: "a", status: { privacyStatus: "private", publishAt: "2027-02-01T00:00:00Z" } }],
    ["POST", "playlists", "snippet", { snippet: {} }],
    ["PUT", "playlists", "status", { id: "a", status: { privacyStatus: "public" } }, "a"],
  ]) {
    await assert.rejects(() => youtube.call(method, resource, { part }, { body, permission }), /The program stopped itself/, `${method} ${resource} ${part}`);
  }
  assert.equal(sent, 0);
});

test("one file gives the permission, and no workflow calls the command", () => {
  const texts = readdirSync(files, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map(({ parentPath, name }) => [name, readFileSync(join(parentPath, name), "utf8")]);
  // A call that opens a film has the value and then the id that is the permission.
  assert.deepEqual(texts.filter(([, text]) => /\.status\([^)]*"public"/.test(text)).map(([name]) => name), ["publish.mjs"]);
  const workflows = texts.filter(([name]) => name.endsWith(".yml"));
  assert.ok(workflows.length > 0);
  for (const [name, text] of workflows) assert.doesNotMatch(text, /youtube publish/, name);
});
