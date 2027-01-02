// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The example page, and the steps "The first time" of the skill site for the part accessibility, as a person does them.

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { folder, load } from "./world.mjs";

const SKILL = readFileSync(join(folder, ".claude/skills/site/SKILL.md"), "utf8");

test("the example page reads the whole answer of the API, so that no request stays open", async (t) => {
  const before = { document: globalThis.document, fetch: globalThis.fetch };
  t.after(() => Object.assign(globalThis, before));
  for (const [status, text] of [[200, "The API answers."], [404, "The API does not answer."]]) {
    const state = {};
    const answer = new Response('{"ok":true}', { status });
    globalThis.document = { getElementById: () => state };
    globalThis.fetch = async () => answer;
    await import(`${pathToFileURL(join(folder, "site/public/main.mjs")).href}?${status}`);
    assert.equal(state.textContent, text);
    assert.equal(answer.bodyUsed, true, `the body of the answer ${status} was read`);
  }
});

// Changes one line of a file as the skill says it, such as `command: "bin/site serve"`.
function follow(file, key) {
  const [, line] = SKILL.match(new RegExp(`In \`${file}\`, set \`(${key}: [^\`]+)\``)) ?? [];
  assert.ok(line, `the skill says what ${key} of ${file} is`);
  const text = readFileSync(join(folder, file), "utf8");
  const changed = text.replace(new RegExp(`^( *)${key}: [^\\n]*?,$`, "m"), (_all, indent) => `${indent}${line},`);
  assert.notEqual(changed, text);
  writeFileSync(join(folder, file), changed);
}

test("after the steps of the skill, the checks open each page of the site, and the site serves the statement", async (t) => {
  // package.json has fragments of two parts. This test needs its type alone.
  cpSync(fileURLToPath(new URL("../../accessibility/files", import.meta.url)), folder, { recursive: true, filter: (path) => !path.endsWith("package.json") });
  const names = () => {
    const script = 'const [{ casesOf }, { default: settings }] = await Promise.all([import("./behaviour/lib/accessibility.js"), import("./behaviour/accessibility/settings.js")]); console.log(JSON.stringify((await casesOf(settings)).map(({ name }) => name)));';
    const { stdout, stderr } = spawnSync(process.execPath, ["--input-type=module", "--eval", script], { cwd: folder, encoding: "utf8" });
    assert.equal(stderr, "");
    return JSON.parse(stdout).filter((name) => name.startsWith("page "));
  };
  assert.deepEqual(names(), ["page ./"], "the example server of the part behaviour has one page");
  follow("behaviour/settings.js", "command");
  writeFileSync(join(folder, "site/public/draft.txt"), "no page");
  cpSync(join(folder, "site/public/index.html"), join(folder, "site/public/help/index.html"));
  cpSync(join(folder, "site/public/index.html"), join(folder, "site/public/app.html"));
  assert.deepEqual(names(), ["page ./", "page 404.html", "page app.html", "page help/"]);

  follow("behaviour/accessibility/settings.js", "file");
  const { default: settings } = await load("behaviour/accessibility/settings.js");
  writeFileSync(join(folder, settings.statement.file), "<!doctype html><title>The statement</title>");
  assert.ok(existsSync(join(folder, "site/public/accessibility.html")));
  assert.ok(!names().includes("page accessibility.html"), "the test of the statement opens it");

  const server = spawn(process.execPath, [join(folder, "bin/site"), "serve"], { cwd: folder, env: { ...process.env, PORT: "0" } });
  t.after(() => server.kill());
  const address = await new Promise((done) => server.stdout.once("data", (data) => done(String(data).trim().split("\n")[0])));
  const answer = await fetch(new URL("accessibility.html", address));
  assert.equal(answer.status, 200);
  assert.match(await answer.text(), /The statement/);
});
