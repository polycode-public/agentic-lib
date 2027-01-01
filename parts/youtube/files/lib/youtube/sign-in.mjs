// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The consent of the person who owns the channel, and the place of its token. No value is printed.
//
// The program opens a page of Google and waits for its answer on this machine, as
// https://developers.google.com/identity/protocols/oauth2/native-app describes.

import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createInterface } from "node:readline/promises";
import { Youtube } from "./api.mjs";
import { Quota } from "./quota.mjs";

const SCOPE = "https://www.googleapis.com/auth/youtube.force-ssl";
const FIELDS = ["client_id", "client_secret", "refresh_token"];

/** Asks a person. It throws where there is no person: in a workflow, and in a program that starts this one. */
export async function askInTerminal(question, env) {
  if (!process.stdin.isTTY || !process.stdout.isTTY || env.CI) throw new Error("This command asks a person. Run it in a terminal window of your own.");
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await terminal.question(question)).trim();
  } finally {
    terminal.close();
  }
}

/** The place of the secret: the two commands of `secret` in channel.json. A test or a workflow can give the variable. */
export function store({ secret }, { env }) {
  const run = (command, input) => {
    const [name, ...args] = command ?? [];
    if (!name) throw new Error("youtube/channel.json does not say with secret where the token is.");
    const { status, stdout, stderr, error } = spawnSync(name, args, { input, encoding: "utf8" });
    if (error || status !== 0) throw new Error(`The place of the secret refused: ${error?.message ?? stderr.trim()}`);
    return stdout;
  };
  return {
    read() {
      const text = env.YOUTUBE_CREDENTIALS || run(secret?.read);
      try {
        const values = JSON.parse(text);
        if (FIELDS.every((field) => values[field])) return values;
      } catch {
        // The next line says it. A message of JSON.parse holds a part of the text.
      }
      throw new Error("The secret does not hold client_id, client_secret and refresh_token. Run bin/youtube sign-in.");
    },
    write: (values) => run(secret?.write, JSON.stringify(values)),
  };
}

function clientIn(file) {
  const { installed } = JSON.parse(readFileSync(file, "utf8"));
  if (!installed?.client_id || !installed.client_secret) throw new Error(`${file} is no client of the type "Desktop app".`);
  return { client_id: installed.client_id, client_secret: installed.client_secret };
}

// Gives the code that Google sends to this machine, and the address that it was sent to.
async function consent({ client_id: client, challenge, world }) {
  const state = randomBytes(16).toString("hex");
  const server = createServer();
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const redirect = `http://127.0.0.1:${server.address().port}`;
  const query = { client_id: client, redirect_uri: redirect, response_type: "code", scope: SCOPE, access_type: "offline", prompt: "consent", state, code_challenge: challenge, code_challenge_method: "S256" };
  const page = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams(query)}`;
  const answer = new Promise((done, failed) => {
    server.on("request", (request, response) => {
      const { searchParams } = new URL(request.url, redirect);
      if (searchParams.get("state") !== state) return response.writeHead(404).end();
      response.end("You can close this page.");
      return searchParams.get("code") ? done(searchParams.get("code")) : failed(new Error("Google gave no consent."));
    });
  });
  world.print(`Open this page, and choose the channel:\n${page}`);
  (world.open ?? openPage)(page);
  try {
    return { code: await answer, redirect };
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

function openPage(page) {
  // The address is printed too, so a machine that cannot open it stops nothing.
  const opener = spawn(process.platform === "darwin" ? "open" : "xdg-open", [page], { stdio: "ignore", detached: true });
  opener.on("error", () => {});
  opener.unref();
}

export async function signIn({ world, channel, client }) {
  const place = store(channel, world);
  const { client_id, client_secret } = client ? clientIn(client) : place.read();
  const verifier = randomBytes(48).toString("base64url");
  const { code, redirect } = await consent({ client_id, challenge: createHash("sha256").update(verifier).digest("base64url"), world });
  const body = new URLSearchParams({ client_id, client_secret, code, code_verifier: verifier, redirect_uri: redirect, grant_type: "authorization_code" });
  const response = await world.fetch("https://oauth2.googleapis.com/token", { method: "POST", body });
  const { refresh_token } = response.ok ? await response.json() : {};
  if (!refresh_token) throw new Error("Google gave no refresh token. Take the access of the app away on https://myaccount.google.com/permissions, then run the command again.");
  const credentials = { client_id, client_secret, refresh_token };
  const own = await new Youtube({ fetch: world.fetch, sleep: world.sleep, credentials, quota: new Quota({ now: world.now }) }).ownChannel();
  if (channel.channel && channel.channel !== own.id) throw new Error(`The consent is for ${own.title} (${own.id}), and youtube/channel.json names ${channel.channel}. Nothing was kept.`);
  place.write(credentials);
  world.print(`The token for ${own.title} is in its place.`);
  if (!channel.channel) world.print(`Write "channel": "${own.id}" in youtube/channel.json.`);
}
