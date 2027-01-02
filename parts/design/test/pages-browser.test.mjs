// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The example page of the part behaviour, in a browser: as it is, and with two seeded faults. It needs the Chromium of
// Playwright. Where that is absent, the tests are skipped:
//   node --test parts/design/test/pages-browser.test.mjs

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
let skip = false;
try {
  const { chromium } = await import("@playwright/test");
  await (await chromium.launch()).close();
} catch (error) {
  skip = `no browser: ${error.message.split("\n")[0]}`;
}
const work = mkdtempSync(join(tmpdir(), "design-"));
after(() => rmSync(work, { recursive: true, force: true }));

const freePort = () =>
  new Promise((done) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });

// Lays the three parts, runs the accessibility checks and lists the pictures.
async function review(name, style = "") {
  const folder = join(work, name);
  for (const part of ["behaviour", "accessibility", "design"]) cpSync(at(`../../${part}/files`), folder, { recursive: true });
  cpSync(at("../../behaviour/files/package.json"), join(folder, "package.json"));
  symlinkSync(at("../../../node_modules"), join(folder, "node_modules"));
  const edit = (path, from, to) => writeFileSync(join(folder, path), readFileSync(join(folder, path), "utf8").replace(from, () => to));
  edit("behaviour/settings.js", "port: 3000", `port: ${await freePort()}`);
  edit("site/index.html", "</style>", `${style}</style>`);
  const env = { ...process.env };
  for (const key of ["NODE_TEST_CONTEXT", "BASE_URL", "CI"]) delete env[key];
  const run = (...args) => spawnSync(process.execPath, args, { cwd: folder, env, encoding: "utf8" });
  const checks = run("node_modules/@playwright/test/cli.js", "test", "--config", "playwright.config.js", "accessibility");
  return { status: checks.status, checks: checks.stdout + checks.stderr, list: run("scripts/visual-review.mjs", "01-open-the-contact").stdout, empty: run("scripts/visual-review.mjs", "nowhere") };
}

test("the example page passes the checks, and each view has a picture as wide as its screen", { skip }, async () => {
  const { status, checks, list, empty } = await review("good");
  assert.equal(status, 0, checks);
  assert.deepEqual([...list.matchAll(/^ {2}(.+?) +(\d+) px wide/gm)].map(([, view, width]) => [view, Number(width)]), [["laptop, light", 1280], ["phone, light", 375], ["laptop, dark", 1280], ["phone, dark", 375], ["320 px", 320]]);
  assert.doesNotMatch(list, /not taken/);
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /no screenshot of nowhere/);
});

test("text that is too wide at 320 px and text that is too pale are found", { skip }, async () => {
  const { status, checks, list } = await review("faults", "h1 { white-space: nowrap; width: 24rem } main > p { color: #b8b8b8 }");
  assert.equal(status, 1);
  assert.match(checks, /reflow \(WCAG 1\.4\.10/);
  assert.match(checks, /color-contrast \(WCAG 1\.4\.3/);
  // How wide the picture is depends on the font of the machine: 400 px on one, and 406 px on the runner of GitHub.
  const [, width] = list.match(/320 px +(\d+) px wide/) ?? [];
  assert.ok(Number(width) > 320, list);
});
