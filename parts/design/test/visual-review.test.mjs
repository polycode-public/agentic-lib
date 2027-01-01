// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The list of the screenshots, and the two documents, with no browser.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { VIEWS, sheetsOf, widthOf } from "../files/behaviour/lib/visual-review.js";

const work = mkdtempSync(join(tmpdir(), "visual-review-"));
after(() => rmSync(work, { recursive: true, force: true }));
const read = (path) => readFileSync(new URL(`../files/${path}`, import.meta.url), "utf8");

function folderOf(files) {
  const folder = mkdtempSync(join(work, "shots-"));
  for (const file of files) {
    mkdirSync(join(folder, file, ".."), { recursive: true });
    writeFileSync(join(folder, file), "");
  }
  return folder;
}
const all = (step) => [...Object.values(VIEWS), "-spacing"].map((end) => `${step}${end}.png`);

test("each step has its five views, in the order of the steps, and other folders are left out", () => {
  const folder = folderOf([...all("accessibility-a/02-send"), ...all("accessibility-a/01-open"), "a-person-sends/01-open.png"]);
  const sheets = sheetsOf(folder);
  assert.deepEqual(sheets.map(({ page, step, missing }) => [page, step, missing]), [["accessibility-a", "01-open", []], ["accessibility-a", "02-send", []]]);
  assert.equal(sheets[0].pictures["phone, dark"], join(folder, "accessibility-a", "01-open-dark-phone.png"));
});

test("a view with no picture is named", () => {
  const [sheet] = sheetsOf(folderOf(["accessibility-a/01-open.png", "accessibility-a/01-open-phone.png"]));
  assert.deepEqual(sheet.missing, ["laptop, dark", "phone, dark", "320 px"]);
});

test("a step whose own name ends like a view keeps its name", () => {
  const [full, short] = sheetsOf(folderOf([...all("accessibility-a/01-call-by-phone"), "accessibility-a/02-zoom.png", "accessibility-a/02-zoom-phone.png"]));
  assert.deepEqual([full.step, full.missing], ["01-call-by-phone", []]);
  assert.equal(short.step, "02-zoom");
  assert.deepEqual(Object.keys(short.pictures), ["laptop, light", "phone, light"]);
});

test("the width is that of the PNG", () => {
  const file = join(work, "one.png");
  const head = Buffer.alloc(24);
  head.writeUInt32BE(400, 16);
  writeFileSync(file, head);
  assert.equal(widthOf(file), 400);
});

test("each skill that the order names is in this part or in the part accessibility", () => {
  const table = read(".claude/skills/design/SKILL.md").match(/^\| 1\. [^]*?\n\n/m)[0];
  const names = [...table.matchAll(/`\/([a-z-]+)`/g)].map(([, name]) => name);
  assert.deepEqual(names, ["frontend-design", "ui-ux-pro-max", "visual-review", "accessibility"]);
  for (const name of names) assert.match(read(`${name === "accessibility" ? "../../accessibility/files/" : ""}.claude/skills/${name}/SKILL.md`), new RegExp(`^name: ${name}$`, "m"));
});

test("the order is direction, components, review, accessibility", () => {
  const headings = [...read(".claude/skills/design/SKILL.md").matchAll(/^## \d\. (.+)$/gm)].map(([, name]) => name);
  assert.deepEqual(headings, ["The direction", "The components", "The review", "Accessibility"]);
});
