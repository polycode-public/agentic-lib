// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The screenshots that a review of the look reads, by page and step. The accessibility checks leave each step in a folder
// accessibility-<journey or page>, light and dark at both widths, and at 320 px. This puts the pictures of one step together
// and names a picture that is not there, so that a review does not pass a view that nobody saw.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// The end of the name of each picture, after the name of the step.
export const VIEWS = {
  "laptop, light": "",
  "phone, light": "-phone",
  "laptop, dark": "-dark-desktop",
  "phone, dark": "-dark-phone",
  "320 px": "-zoom",
};
// The picture of the text spacing is a proof of the accessibility checks, and no view of a person.
const OTHER = /-spacing\.png$/;

// The name of the step that the files of one number have. A step can have a name such as "Call by phone", so the end of one
// file does not say it: the name is the one that fits each file.
const stepOf = (files) => {
  const ends = Object.values(VIEWS);
  const names = files.flatMap((file) => ends.filter((end) => file.endsWith(end)).map((end) => file.slice(0, file.length - end.length)));
  const fits = names.filter((name) => files.every((file) => ends.includes(file.slice(name.length)) && file.startsWith(name)));
  return fits.sort((a, b) => b.length - a.length)[0] ?? files.sort((a, b) => a.length - b.length)[0];
};

// [{ page, step, pictures: { <view>: <path> }, missing: [<view>] }], in the order of the steps.
export function sheetsOf(folder) {
  const pages = readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory() && /^accessibility-/.test(entry.name));
  return pages.flatMap(({ name: page }) => {
    const names = readdirSync(join(folder, page)).filter((file) => /^\d\d-.*\.png$/.test(file) && !OTHER.test(file)).map((file) => file.slice(0, -4));
    return Object.entries(Object.groupBy(names, (name) => name.slice(0, 2))).sort(([a], [b]) => a.localeCompare(b)).map(([, files]) => {
      const step = stepOf(files);
      const pictures = Object.fromEntries(Object.entries(VIEWS).filter(([, end]) => files.includes(step + end)).map(([view, end]) => [view, join(folder, page, `${step}${end}.png`)]));
      return { page, step, pictures, missing: Object.keys(VIEWS).filter((view) => !pictures[view]) };
    });
  });
}

// The width of a PNG, in its points. Playwright makes the picture of a whole page as wide as the page, so a picture that is
// wider than its screen shows a page that scrolls to the side.
export const widthOf = (file) => readFileSync(file).readUInt32BE(16);
