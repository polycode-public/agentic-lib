// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Runs named steps. A step is { name, run(page) }, so that a film or another program can call the same steps.

import { join } from "node:path";
import { test } from "@playwright/test";
import { assertReaderView, PHONE } from "./reader-view.js";

export const SCREENSHOTS = "target/behaviour/screenshots";

export const slug = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

// The names sort in the order of the steps: 01-open-the-form.
export const stepFile = (number, name) => `${String(number).padStart(2, "0")}-${slug(name)}`;

// The page has loaded, its fonts are there and it has painted. A step waits for its own content with expect().
export async function ready(page) {
  await page.waitForLoadState("load");
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
}

// Each step: run it, wait, take a screenshot at the desktop width and at the phone width, then read the page as
// a person reads it. `readerView: false` leaves out the last check, `allow` gives texts that are correct.
export async function runSteps(page, testInfo, steps, { readerView = true, allow = [] } = {}) {
  const attempt = testInfo.retry ? `-retry${testInfo.retry}` : "";
  const folder = join(SCREENSHOTS, `${slug(testInfo.titlePath.slice(1).join(" "))}${attempt}`);
  for (const [index, { name, run }] of steps.entries()) {
    await test.step(name, async () => {
      await run(page);
      await ready(page);
      const file = join(folder, stepFile(index + 1, name));
      await page.screenshot({ path: `${file}.png`, fullPage: true });
      const desktop = page.viewportSize();
      await page.setViewportSize(PHONE);
      await page.screenshot({ path: `${file}-phone.png`, fullPage: true });
      await page.setViewportSize(desktop);
      if (readerView) await assertReaderView(page, { allow });
    });
  }
}
