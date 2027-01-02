// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The checks on real pages: one seeded fault on each, and pages with none. These tests need the Chromium of
// Playwright. Where it is absent, they are skipped. Run them on a machine that has it:
//   node --test parts/accessibility/test/pages-browser.test.mjs

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { after, test } from "node:test";
import { folder, load } from "./world.mjs";

let browser;
let checkPage;
let report;
let stateOfPage;
let skip = false;
try {
  const { chromium } = await import("@playwright/test");
  browser = await chromium.launch();
  ({ checkPage, report } = await load("behaviour/lib/accessibility.js"));
  ({ stateOfPage } = await load("behaviour/lib/accessibility-page.js"));
} catch (error) {
  skip = `no browser: ${error.message.split("\n")[0]}`;
}
after(() => browser?.close());

const html = (body) => `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Test</title>
<style>:root { color-scheme: light dark } body { margin: 16px; font: 16px/1.5 Arial, sans-serif } a, button { font: inherit }
.row { display: flex; gap: 40px } .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%) }</style></head>
<body><main><h1>Test</h1>${body}</main></body></html>`;

async function open(body) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.setContent(html(body));
  return page;
}
async function check(body) {
  const page = await open(body);
  const result = await checkPage(page);
  await page.context().close();
  return result;
}

// Two lines of eight digits, which have one width in each font, in a box of 9.5 digits. So the box holds them on each machine, and with the
// space of the check a line holds four digits. The line height of 2 keeps the high letters of some fonts inside their own line, because
// axe gives no answer where the text leaves it.
const TWO_LINES = "0000 0000 0000 0000";

// The rule, the element, a word of the view, and the page.
const SEEDED = [
  ["color-contrast", "#x", "light", '<p id="x" style="color: light-dark(#bbb, #fff)">Pale text</p>'],
  ["color-contrast", "#x", "dark", '<p id="x" style="color: light-dark(#000, #333)">Text for the light scheme alone</p>'],
  ["color-contrast", "#x", "phone", '<style>@media (max-width: 400px) { p { color: #bbb; background: #fff; line-height: 2 } }</style><p id="x">Pale on a phone</p>'],
  ["image-alt", "#x", "desktop", '<img id="x" src="data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=" width="50" height="50">'],
  ["label", "#x", "desktop", '<input id="x">'],
  ["target-size", "#x", "phone", '<style>.s { width: 16px; height: 16px; padding: 0; border: 0; float: left }</style><button id="x" class="s">a</button><button class="s">b</button>'],
  ["text-spacing", "#x", "phone", `<p id="x" style="width: 9.5ch; height: 48px; overflow: hidden; margin: 0">${TWO_LINES}</p>`],
  ["text-spacing", "#y", "desktop", `<div style="width: 9.5ch; height: 48px">${TWO_LINES}</div><div id="y">The next words</div>`],
  ["reflow", "#x", "zoom", '<p id="x" style="width: 350px; margin-left: -16px">A block that is wider than the screen at 400%</p>'],
  ["reflow", "#x", "zoom", '<div id="x" tabindex="0" style="overflow-x: auto"><p style="width: 340px">Long lines in a box that a person must scroll to the side for each line</p></div>'],
  ["reflow", "#x", "zoom", '<div style="overflow-x: hidden"><p id="x" style="width: 340px">Long lines in a box that hides their end, and nobody can bring it into view</p></div>'],
  ["keyboard-reach", "#x", "desktop", '<div id="x" role="button">Save</div>'],
  ["keyboard-reach", "#x", "desktop", '<div id="x" onclick="void 0">Save</div>'],
  ["keyboard-reach", "#x", "desktop", '<span id="x" style="cursor: pointer">Save</span>'],
  ["keyboard-reach", "#x", "desktop", '<button id="x" tabindex="-1">Save</button>'],
  ["keyboard-trap", "#x", "desktop", '<button>One</button> <button id="x" onkeydown="event.preventDefault()">Two</button> <button>Three</button>'],
  ["keyboard-trap", "#x", "desktop", '<button id="a">One</button> <button id="x" onblur="setTimeout(() => a.focus())" onkeydown="if (event.key === \'Tab\') { event.preventDefault(); a.focus() }">Two</button> <button>Three</button>'],
  ["focus-order", "#x", "desktop", '<div class="row" style="flex-direction: row-reverse; justify-content: flex-end"><button>Second</button><button id="x">First</button></div>'],
  ["focus-order", "#x", "desktop", '<button>One</button> <button id="x" tabindex="1">Two</button>'],
  ["focus-visible", "#x", "light", '<a id="x" href="#t" style="outline: none">A link</a>'],
  ["focus-visible", "#x", "dark", '<style>a:focus-visible { outline: 3px solid light-dark(#000, #121212) } a { color: light-dark(#00e, #9cf) }</style><a id="x" href="#t">A link</a>'],
  ["focus-covered", "#x", "desktop", '<div style="position: fixed; inset: 0 0 auto; height: 200px; background: Canvas">A bar</div><a id="x" href="#t">A link</a><p style="margin-top: 200px">Text</p>'],
];

for (const [rule, element, view, body] of SEEDED) {
  test(`${rule}: ${body.slice(0, 60)}`, { skip }, async () => {
    const { findings } = await check(body);
    assert.deepEqual([...new Set(findings.map((finding) => finding.rule))], [rule], JSON.stringify(findings, null, 1));
    const [finding] = findings;
    assert.equal(finding.element, element);
    assert.match(finding.views.join(), new RegExp(view));
    const text = report([{ address: "/page", step: "Open", findings }]);
    for (const part of ["/page", rule, element, `WCAG ${finding.criterion}`, "What a person loses: A"]) assert.ok(text.includes(part), text);
  });
}

test("a page with good solutions passes, and stays as it was", { skip }, async () => {
  const page = await open(`<style>
  .skip { position: absolute; left: -999px } .skip:focus { left: 0; top: 0 }
  .box input { position: absolute; opacity: 0; width: 24px; height: 24px } .box input:focus-visible + span { outline: 3px solid }
  .short { width: 90px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis }
</style>
<a class="skip" href="#text">Go to the text</a>
<p id="text">Text with <a href="#a">a link</a> and <a href="#b">a second link</a> in it.<span class="sr">For screen readers</span></p>
<p class="short">A long title that is shortened on purpose</p>
<div tabindex="0" style="overflow-x: auto"><table><tr>${"<th>A column</th>".repeat(12)}</tr><tr>${"<td>1</td>".repeat(12)}</tr></table></div>
<div tabindex="0" style="overflow-x: auto; display: flex">${'<p style="flex: 0 0 200px">A card that fits the screen</p>'.repeat(6)}</div>
<fieldset><legend>Size</legend><label><input type="radio" name="s"> Small</label> <label><input type="radio" name="s"> Large</label></fieldset>
<div role="tablist"><button role="tab" aria-selected="true">One</button> <button role="tab" aria-selected="false" tabindex="-1">Two</button></div>
<label class="box"><input type="checkbox"><span>I agree</span></label>
<p><label>Day <input type="date"></label></p>
<div onclick="void 0" style="cursor: pointer"><a href="#card">A card with a link</a></div>
<details><summary>More</summary><button>Inside</button></details>
<div class="row"><div><button>Left, top</button><p>Text</p><button>Left, low</button></div><div><button>Right, top</button></div></div>
<label>Name <input id="name" style="outline: none"></label>`);
  await page.locator("#name").fill("Sam");
  const before = await page.evaluate(stateOfPage);
  const { findings } = await checkPage(page);
  assert.deepEqual(findings, []);
  assert.equal(await page.evaluate(stateOfPage), before);
  assert.deepEqual(page.viewportSize(), { width: 1280, height: 720 });
  assert.deepEqual(
    await page.evaluate(() => [document.activeElement.id, document.activeElement.value, matchMedia("(prefers-color-scheme: dark)").matches, "__accessibility" in window, scrollY]),
    ["name", "Sam", false, false, 0],
  );
  await page.context().close();
});

test("an open modal window is the page, and what is in a shadow root counts", { skip }, async () => {
  const modal = '<button>Behind</button><dialog id="d" aria-label="Ask"><button>Yes</button> <button>No</button></dialog><script>d.showModal()</script>';
  assert.deepEqual((await check(modal)).findings, []);
  const shadow = '<div id="h"></div><script>h.attachShadow({ mode: "open" }).innerHTML = \'<button style="outline: none">Save</button>\'</script>';
  const { findings } = await check(shadow);
  assert.deepEqual(findings.map(({ rule, element }) => [rule, element]), [["focus-visible", "#h >> button"]]);
});

test("a question that axe cannot answer is not a fault, and is not lost", { skip }, async () => {
  const { findings, undecided } = await check('<p id="x" style="background: linear-gradient(#fff, #000); color: #777">Text on a picture</p>');
  assert.deepEqual(findings, []);
  assert.deepEqual(undecided.map(({ rule, element }) => [rule, element]), [["color-contrast", "#x"]]);
});

test("the example page of the part behaviour passes, also after the message is sent", { skip }, async () => {
  const server = spawn(process.execPath, [join(folder, "site/server.js")], { env: { ...process.env, PORT: "0" } });
  try {
    const address = await new Promise((done) => server.stdout.once("data", (data) => done(String(data).trim())));
    const page = await (await browser.newContext({ baseURL: address })).newPage();
    const { sendAMessage } = await load("behaviour/steps/contact.js");
    for (const { run } of sendAMessage) await run(page);
    const { findings, undecided } = await checkPage(page);
    assert.deepEqual([findings, undecided], [[], []]);
    await page.context().close();
  } finally {
    server.kill();
  }
});
