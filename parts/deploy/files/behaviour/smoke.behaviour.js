// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The smoke journey: a deploy is good when it passes on the live address. The steps are in steps/smoke.js.

import { test } from "@playwright/test";
import { runSteps } from "./lib/steps.js";
import { openTheAddress } from "./steps/smoke.js";

test("the address answers", async ({ page }, testInfo) => {
  await runSteps(page, testInfo, openTheAddress);
});
