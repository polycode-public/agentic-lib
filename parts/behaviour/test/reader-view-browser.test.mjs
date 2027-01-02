// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The reader view on real pages: one seeded fault on each, and pages with none. These tests need the Chromium of
// Playwright. Where it is absent, they are skipped. Run them on a machine that has it:
//   node --test parts/behaviour/test/reader-view-browser.test.mjs

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { assertReaderView, readerViewFindings } from "../files/behaviour/lib/reader-view.js";

let browser;
let skip = false;
try {
  const { chromium } = await import("@playwright/test");
  browser = await chromium.launch();
} catch (error) {
  skip = `no browser: ${error.message.split("\n")[0]}`;
}
after(() => browser?.close());

const html = (body) =>
  `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><title>Test</title></head>
<body>${body}</body></html>`;

async function findings(body) {
  const page = await browser.newPage();
  await page.setContent(html(body));
  const found = await readerViewFindings(page);
  await page.close();
  return found;
}

const SEEDED = [
  ["raw markup", "<p>Use &lt;br&gt; here</p>"],
  ["stack trace", "<pre>Error: no\n    at run (app.js:1:2)</pre>"],
  ["undefined", "<p>Hello <span>undefined</span></p>"],
  ["NaN", '<label>Total <input value="NaN"></label>'],
  ["[object Object]", "<ul><li>[object Object]</li></ul>"],
  ["template placeholder", "<h1>Dear {{ name }}</h1>"],
  ["overflow", '<div style="width:80px"><span style="white-space:nowrap">A long line of text here</span></div>'],
  ["overflow", '<div style="height:20px;overflow:hidden"><p style="margin:0">one<br>two<br>three</p></div>'],
  ["overflow", '<button style="width:60px;overflow:hidden;white-space:nowrap">Send the message now</button>'],
  ["sideways scroll", '<div style="width:600px">wide block</div>'],
];

for (const [kind, body] of SEEDED) {
  test(`a page with ${kind} fails: ${body.slice(0, 40)}`, { skip }, async () => {
    const found = await findings(body);
    assert.deepEqual([...new Set(found.map((finding) => finding.kind))], [kind], JSON.stringify(found));
    assert.ok(found[0].text && found[0].where);
  });
}

test("a page with no fault passes", { skip }, async () => {
  const body = `<main><h1>Fine</h1><p>Text with <a href="#">a link</a> and <code>undefined</code>.</p>
<div style="width:80px;overflow:auto"><pre>a long line of code that scrolls</pre></div>
<div style="width:80px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">a long shortened title</div>
<span style="position:absolute;width:1px;height:1px;overflow:hidden">for screen readers</span>
<a style="position:absolute;left:-9999px" href="#">Skip to the text</a>
<p data-reader-view="ignore">NaN</p><p style="display:none">undefined</p>
<h2 style="line-height:1">Tight lines, gjpq</h2><input type="password" value="undefined"></main>`;
  assert.deepEqual(await findings(body), []);
});

test("the example page passes, at both widths, also after a long name", { skip }, async () => {
  const server = spawn(process.execPath, [fileURLToPath(new URL("../files/site/server.js", import.meta.url))], {
    env: { ...process.env, PORT: "0" },
  });
  try {
    const address = await new Promise((done) => server.stdout.once("data", (data) => done(String(data).trim())));
    const page = await browser.newPage();
    await page.goto(address);
    await assertReaderView(page);
    await page.getByLabel("Your name").fill("Sam".repeat(30));
    await page.getByLabel("Your message").fill("Hello");
    await page.getByRole("button", { name: "Send message" }).click();
    await assertReaderView(page);
    await page.close();
  } finally {
    server.kill();
  }
});
