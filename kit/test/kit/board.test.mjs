// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The page as one file, the server that shows it to this machine alone, and the files that it reads.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Script } from "node:vm";
import { buildPage, inScript, pageScript, writePage } from "../../lib/board/build.mjs";
import { pageState, readCommit, readRows } from "../../lib/board/data.mjs";
import { ADDRESS, makeServer } from "../../lib/board/serve.mjs";
import { HERE } from "../../lib/repositories.mjs";

const NOW = new Date("2027-01-05T12:00:00Z");
const HOSTILE = "</script><script>alert(1)</script><!--";
const state = { read: { at: NOW.toISOString() }, board: { at: NOW.toISOString(), value: { rows: [], coolDown: HOSTILE } } };
const work = mkdtempSync(join(tmpdir(), "board-"));
after(() => rmSync(work, { recursive: true, force: true }));

// ---- The page

test("the page is one file: no address of another host is loaded, and its policy allows its own script alone", () => {
  const page = buildPage(state);
  const [, script] = page.match(/<script type="module">([\s\S]*?)<\/script>/);
  assert.equal(script, pageScript());
  assert.ok(page.includes(`script-src 'sha256-${createHash("sha256").update(script).digest("base64")}'`));
  assert.match(page, /default-src 'none'/);
  assert.ok(page.includes("connect-src 'self' https://api.github.com;"));
  assert.doesNotMatch(page, /<(script|img|iframe|link)[^>]*(src|href)="(?!data:)/);
  assert.doesNotMatch(page, /@import|url\(/);
  assert.doesNotMatch(script, /^(import|export) /m);
  assert.doesNotMatch(page, /%(HASH|STYLE|COPY|SCRIPT)%/);
  new Script(`(async () => {${script}})`);
});

test("text of the state cannot leave its element, and comes back the same", () => {
  const page = buildPage(state);
  assert.equal(page.match(/<script/g).length, 2);
  const [, copy] = page.match(/id="copy">(.*?)<\/script>/);
  assert.deepEqual(JSON.parse(copy), state);
  assert.doesNotMatch(inScript(HOSTILE), /</);
});

test("the page never reads text as HTML", () => {
  assert.doesNotMatch(pageScript(), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment|srcdoc|\beval\b/);
});

test("each pair of text and ground is 4.5 to 1 or better, in light and dark", () => {
  const css = readFileSync(join(HERE, "lib/board/page.css"), "utf8");
  const tokens = Object.fromEntries([...css.matchAll(/--(\w+): light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\)/g)].map(([, name, ...colours]) => [name, colours]));
  const light = (hex) => {
    const [r, g, b] = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255).map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const pairs = ["ink bg", "ink panel", "ink idle", "ink askbg", "soft bg", "soft panel", "work bg", "work panel", "work workbg", "work askbg", "ask askbg", "ok okbg", "bad badbg"];
  for (const pair of pairs) {
    const [text, ground] = pair.split(" ").map((name) => tokens[name].map(light));
    for (const mode of [0, 1]) {
      const [low, high] = [text[mode], ground[mode]].sort((a, b) => a - b);
      assert.ok((high + 0.05) / (low + 0.05) >= 4.5, `${pair}, ${mode ? "dark" : "light"}`);
    }
  }
});

test("a copy is the page and its state, side by side", () => {
  const folder = join(work, "copy/new");
  writePage(folder, state);
  assert.deepEqual(JSON.parse(readFileSync(join(folder, "state.json"), "utf8")), state);
  assert.equal(readFileSync(join(folder, "index.html"), "utf8"), buildPage(state));
});

// ---- The server

let server;
let port;
before(async () => {
  server = makeServer(() => state);
  await new Promise((resolve) => server.listen(0, ADDRESS, resolve));
  port = server.address().port;
});
after(() => server.close());

const ask = (path, { host = `localhost:${port}`, method = "GET" } = {}) =>
  new Promise((resolve, reject) => {
    request({ host: ADDRESS, port, path, method, setHost: false, headers: host === null ? {} : { Host: host } }, (response) => {
      let body = "";
      response.on("data", (part) => (body += part)).on("end", () => resolve({ status: response.statusCode, headers: response.headers, body }));
    })
      .on("error", reject)
      .end();
  });

test("it listens on this machine alone", () => {
  assert.equal(server.address().address, "127.0.0.1");
});

test("the page and the state are served, and are not kept", async () => {
  const page = await ask("/");
  assert.deepEqual([page.status, page.body], [200, buildPage(state)]);
  assert.equal(page.headers["cache-control"], "no-store");
  const file = await ask("/state.json?x=1", { host: "127.0.0.1" });
  assert.deepEqual([file.status, JSON.parse(file.body)], [200, state]);
  assert.equal(file.headers["access-control-allow-origin"], undefined);
  assert.deepEqual([(await ask("/", { method: "HEAD" })).status, (await ask("/", { method: "HEAD" })).body], [200, ""]);
});

test("a request for another host gets nothing", async () => {
  for (const host of ["evil.example", `evil.example:${port}`, "localhost.evil.example", "127.0.0.1.evil.example", "localhost@evil.example", "0.0.0.0", "", null]) {
    for (const path of ["/", "/state.json"]) {
      const { status, body } = await ask(path, { host });
      // Node itself answers 400 to a request with no Host.
      assert.ok(status === 403 || (host === null && status === 400), `${host} got ${status}`);
      assert.doesNotMatch(body, /read|board/);
    }
  }
});

test("no other path is served, and nothing is written", async () => {
  for (const path of ["/NEXT.md", "/target/state/state.json", "/../NEXT.md", "/%2e%2e/NEXT.md", "/state.json/", "/toString", "//etc/passwd", "/index"]) assert.equal((await ask(path)).status, 404, path);
  for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) assert.equal((await ask("/state.json", { method })).status, 405, method);
});

// ---- What the page needs beside the state

test("the rows of a measures file, or why there is none", async () => {
  mkdirSync(join(work, "measures"));
  const read = async (text) => {
    writeFileSync(join(work, "measures/daily.jsonl"), text);
    return readRows(work, "measures/daily.jsonl", "bin/measure daily", NOW);
  };
  assert.deepEqual((await read('{"date":"a"}\n{"date":"b"}\n')).value, [{ date: "a" }, { date: "b" }]);
  assert.match((await read('{"date":"a"}\n{"da')).unknown.cause, /line 2 of/);
  assert.match((await read("")).unknown.cause, /has no row/);
  assert.match((await readRows(work, "measures/wave-sets.jsonl", "bin/measure set", NOW)).unknown.cause, /there is no file `measures\/wave-sets.jsonl`/);
  assert.equal((await read(Array.from({ length: 40 }, (_, day) => JSON.stringify({ day })).join("\n"))).value[0].day, 10);
});

test("the findings are made from the rows and the limits, and are unknown without them", async () => {
  const here = join(work, "findings");
  mkdirSync(join(here, "measures"), { recursive: true });
  const read = async () => (await pageState(state, { here, commit: null, now: NOW })).page.measures.findings;
  assert.match((await read()).unknown.cause, /limits\.toml/);
  writeFileSync(join(here, "measures/limits.toml"), readFileSync(join(HERE, "measures/limits.toml")));
  assert.match((await read()).unknown.cause, /no row of the measures/);
  const day = (date) => JSON.stringify({ date, measures: { doneToLanded: { value: { medianHours: 2 } } }, repositories: {} });
  writeFileSync(join(here, "measures/daily.jsonl"), `${day("2027-01-03")}\n${day("2027-01-04")}\n`);
  const { value } = await read();
  assert.deepEqual(value.list.map(({ id }) => id), ["done-to-landed"]);
  assert.deepEqual(value.unjudged.map(({ id }) => id), ["hours-to-prod", "workers-busy"]);
});

test("the commit that was read, with the tracking documents that differ from it", async () => {
  const answers = { "rev-parse": "abc123\n", status: " M NEXT.md\n?? PLAN_NEW.md\n", "for-each-ref": "refs/remotes/origin/main\n", diff: "PLAN_LOCAL.md\n" };
  const run = async (_, args) => answers[args[2]];
  const commit = await readCommit(run, work, NOW);
  assert.deepEqual(commit.value, { sha: "abc123", onOrigin: true, changed: ["NEXT.md", "PLAN_NEW.md"], notOnOrigin: ["PLAN_LOCAL.md", "PLAN_NEW.md"] });
  answers["for-each-ref"] = "";
  assert.equal((await readCommit(run, work, NOW)).value.onOrigin, false);
  const refused = await readCommit(() => Promise.reject(new Error("not a repository")), work, NOW);
  assert.equal(refused.unknown.cause, "not a repository");
  const page = await pageState(state, { here: work, commit, everySeconds: 120, now: NOW });
  assert.deepEqual([page.read, page.page.commit, page.page.everySeconds], [state.read, commit, 120]);
});
