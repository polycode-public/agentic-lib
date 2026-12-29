// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// One journey: a person sends a message. The steps are in steps/contact.js.

import { test } from "@playwright/test";
import { runSteps } from "./lib/steps.js";
import { sendAMessage } from "./steps/contact.js";

test("a person sends a message", async ({ page }, testInfo) => {
  await runSteps(page, testInfo, sendAMessage);
});
