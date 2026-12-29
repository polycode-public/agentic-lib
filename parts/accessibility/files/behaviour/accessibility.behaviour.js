// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The accessibility of each page: after each step of each journey, and on each page of accessibility/settings.js.
// The checks are in lib/accessibility.js. Change accessibility/settings.js, and not this file.

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "@playwright/test";
import byHand from "./accessibility/by-hand.js";
import settings from "./accessibility/settings.js";
import { casesOf, checkSteps } from "./lib/accessibility.js";
import { readClaims, statementFaults } from "./lib/accessibility-statement.js";

const { known, statement } = settings;
// One worker runs the tests of this file one after the other. So two journeys that open one page check it one time.
const seen = new Set();
const timeFor = (steps) => 30_000 * (steps.length + 1);

for (const { name, steps } of await casesOf(settings)) {
  test(`accessibility of ${name}`, async ({ page }, testInfo) => {
    test.setTimeout(timeFor(steps));
    await checkSteps(page, testInfo, steps, { seen, known });
  });
}

test("accessibility statement", async ({ page }, testInfo) => {
  test.skip(!existsSync(statement.file), "There is no statement yet: run node scripts/accessibility.mjs statement");
  test.setTimeout(timeFor([1]));
  const open = { name: "Open the statement", run: () => page.goto(pathToFileURL(resolve(statement.file)).href) };
  await checkSteps(page, testInfo, [open], { seen, known });
  const faults = statementFaults(await page.evaluate(readClaims), byHand);
  if (faults.length > 0) throw new Error(["The statement says another thing than by-hand.js:", ...faults].join("\n  "));
});
