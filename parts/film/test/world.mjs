// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The files of this part and of `behaviour`, laid together as `agentic-lib add film` lays them, and a small site to film.

import "../../../kit/test/kit/own-env.mjs";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));

// A machine with no browser or no ffmpeg, as this package's CI, skips the tests that make a film.
export async function whyNoFilm() {
  for (const tool of ["ffmpeg", "ffprobe"]) if (spawnSync(tool, ["-version"]).status !== 0) return `no ${tool}`;
  try {
    const { chromium } = await import("@playwright/test");
    await (await chromium.launch()).close();
    return false;
  } catch (error) {
    return `no browser: ${error.message.split("\n")[0]}`;
  }
}

export function lay() {
  const folder = mkdtempSync(join(tmpdir(), "film-test-"));
  cpSync(at("../../behaviour/files"), folder, { recursive: true });
  cpSync(at("../files"), folder, { recursive: true });
  symlinkSync(at("../../../node_modules"), join(folder, "node_modules"));
  after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

/** Writes a journey and its film, small so that a test is quick. */
export function journey(folder, name, steps, { words = {}, settings = {} } = {}) {
  const small = { viewport: { width: 640, height: 480 }, scale: 1, fps: 30, secrets: ["TEST_USER_PASSWORD"], ...settings };
  writeFileSync(join(folder, "films/settings.js"), `export default ${JSON.stringify(small)};\n`);
  writeFileSync(join(folder, `behaviour/steps/${name}.js`), `export const steps = [${steps.map(([step, body]) => `{ name: ${JSON.stringify(step)}, run: async (page) => { ${body} } }`).join(",\n")}];\n`);
  writeFileSync(
    join(folder, `films/${name}.js`),
    `import { steps } from "../behaviour/steps/${name}.js";\nexport default { title: "Test", description: "A test.", steps, words: ${JSON.stringify(words)} };\n`,
  );
}

export const film = (folder, args, env) => run(folder, "film", args, env);

/** Runs a program of bin/. It does not block, because this process is the live address. */
export function run(folder, name, args, env = {}) {
  return new Promise((done) => {
    const program = spawn(process.execPath, [join(folder, "bin", name), ...args], { cwd: folder, env: { ...process.env, ...env } });
    let output = "";
    for (const stream of [program.stdout, program.stderr]) stream.on("data", (data) => (output += data));
    program.on("close", (status) => done({ status, output }));
  });
}

/** Serves one page for each path, and gives the address. */
export async function site(pages) {
  const server = createServer((request, response) => {
    const body = pages[new URL(request.url, "http://localhost").pathname];
    response.writeHead(body === undefined ? 404 : 200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="en"><title>Test</title><body>${body ?? ""}</body></html>`);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  after(() => server.close());
  return `http://127.0.0.1:${server.address().port}/`;
}
