// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The weekly check, the sign-in and the place of the secret.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CHANNEL, newWorld } from "./world.mjs";

test("a film that is gone opens one issue, and the issue closes when the film is back", async () => {
  const world = await newWorld({ films: ["contact", "orders"] });
  await world.run("apply");
  await world.run("apply");
  const { id } = world.upload("contact");
  const open = () => world.issues.filter(({ isOpen }) => isOpen);
  assert.equal((await world.run("check", "--issue")).status, 0);
  assert.equal(open().length, 0);

  const film = world.youtube.videos.get(id);
  world.youtube.videos.delete(id);
  assert.equal((await world.run("check")).status, 1);
  await world.run("check", "--issue");
  await world.run("check", "--issue");
  assert.equal(world.issues.length, 1);
  assert.match(open()[0].body, /`contact`: https:\/\/youtu\.be\/\S+: it is removed/);
  assert.doesNotMatch(open()[0].body, /orders/);

  world.youtube.videos.get(world.upload("orders").id).status.privacyStatus = "private";
  await world.run("check", "--issue");
  assert.match(open()[0].body, /`orders`: \S+ it is private/);

  // A fault of YouTube is no sign that a film is back, or gone.
  world.youtube.videos.set(id, film);
  world.youtube.videos.get(world.upload("orders").id).status.privacyStatus = "unlisted";
  world.youtube.before = ({ url }) => (url.hostname === "www.youtube.com" ? new Response("", { status: 503 }) : undefined);
  assert.equal((await world.run("check", "--issue")).status, 1);
  assert.equal(open().length, 1);

  world.youtube.before = () => undefined;
  assert.equal((await world.run("check", "--issue")).status, 0);
  assert.equal(open().length, 0);
  assert.equal(world.issues.length, 1);
});

test("the check signs in nowhere", async () => {
  const world = await newWorld();
  await world.run("apply");
  const before = world.youtube.requests.length;
  world.outside = { env: {} };
  assert.equal((await world.run("check", "--issue")).status, 0);
  assert.deepEqual(world.youtube.requests.slice(before).map(({ url }) => url.hostname), ["www.youtube.com"]);
});

// The place of the secret is a file here: two small programs read and write it.
async function signing(more = {}) {
  const world = await newWorld();
  const place = join(world.root, "place.json");
  const program = (code) => [process.execPath, "-e", code, place];
  const secret = { read: program("process.stdout.write(require('fs').readFileSync(process.argv[1]))"), write: program("require('fs').writeFileSync(process.argv[1], require('fs').readFileSync(0))") };
  world.change("youtube/channel.json", { secret, ...more });
  world.write("client.json", { installed: { client_id: "client-1", client_secret: "hidden-1" } });
  let asked;
  world.outside = {
    env: {},
    // The browser of the person: Google sends it back with the code.
    open(page) {
      asked = new URL(page).searchParams;
      const back = new URL(asked.get("redirect_uri"));
      // An answer with another state is not from this sign-in.
      fetch(`${back}?code=false-code&state=other`).then(() => fetch(`${back}?code=right-code&state=${asked.get("state")}`));
    },
  };
  return { world, place, asked: () => asked };
}

test("the sign-in keeps the token in its place, and prints no value", async () => {
  const { world, place, asked } = await signing({ channel: "" });
  const { status, out } = await world.run("sign-in", "--client", join(world.root, "client.json"));
  assert.equal(status, 0, out);
  assert.deepEqual(JSON.parse(readFileSync(place, "utf8")), { client_id: "client-1", client_secret: "hidden-1", refresh_token: "refresh-new" });
  assert.match(out, new RegExp(`Write "channel": "${CHANNEL}"`));
  assert.doesNotMatch(out, /hidden-1|refresh-new|right-code|access-1/);
  const exchange = new URLSearchParams(world.youtube.requests.find(({ url }) => url.hostname === "oauth2.googleapis.com").body);
  assert.equal(exchange.get("code"), "right-code");
  assert.equal(asked().get("access_type"), "offline");
  assert.equal(asked().get("code_challenge_method"), "S256");

  // The next time the client comes from the place.
  world.change("youtube/channel.json", { channel: CHANNEL });
  assert.equal((await world.run("sign-in")).status, 0);
  assert.equal((await world.run("plan")).status, 0);
});

test("the consent for another channel is not kept", async () => {
  const { world, place } = await signing({ channel: `UC${"b".repeat(22)}` });
  writeFileSync(place, "before");
  const { status, out } = await world.run("sign-in", "--client", join(world.root, "client.json"));
  assert.equal(status, 1);
  assert.match(out, /Nothing was kept/);
  assert.equal(readFileSync(place, "utf8"), "before");
});

test("a token that Google ended says what to do, and no message holds a value", async () => {
  const world = await newWorld();
  world.youtube.before = ({ url }) => (url.hostname === "oauth2.googleapis.com" ? new Response('{"error":"invalid_grant","error_description":"hidden-2"}', { status: 400 }) : undefined);
  const ended = await world.run("plan");
  assert.match(ended.out, /The refresh token does not work any more\. Run bin\/youtube sign-in/);
  assert.doesNotMatch(ended.out, /hidden/);
  world.outside = { env: { YOUTUBE_CREDENTIALS: "hidden-3" } };
  const wrong = await world.run("plan");
  assert.equal(wrong.status, 1);
  assert.doesNotMatch(wrong.out, /hidden/);
});
