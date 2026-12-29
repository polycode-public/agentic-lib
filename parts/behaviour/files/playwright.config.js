// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The behaviour tests: one suite with one base address. The project's own values are in behaviour/settings.js.
//   npm run test:behaviour                                  starts the local server and tests it
//   BASE_URL=https://example.org/ npm run test:behaviour    tests that address, and starts nothing

import { defineConfig } from "@playwright/test";
import settings from "./behaviour/settings.js";

const CI = Boolean(process.env.CI);
const address = process.env.BASE_URL || `http://127.0.0.1:${settings.port}/`;

// A trace holds each value that a test types, and CI uploads it. So a run that types a password records no trace.
// The environment variable is a second guard, for a project that gave CI a password and did not set the switch.
const typesSecrets = settings.usesPassword || Boolean(process.env.TEST_USER_PASSWORD);

export default defineConfig({
  testDir: "behaviour",
  testMatch: "**/*.behaviour.js",
  outputDir: "target/behaviour/results",
  // A test.only that stays in a file hides each other test.
  forbidOnly: CI,
  // A retry in CI shows a test that fails only sometimes as "flaky". On the laptop it fails at once.
  retries: CI ? 1 : 0,
  reporter: [
    ["list"],
    ["html", { outputFolder: "target/behaviour/report", open: "never" }],
    // scripts/behaviour-shard.mjs reads the times from this file.
    ["json", { outputFile: "target/behaviour/results.json" }],
  ],
  use: {
    baseURL: address,
    screenshot: "on",
    video: "retain-on-failure",
    trace: typesSecrets ? "off" : "retain-on-failure",
  },
  webServer: process.env.BASE_URL
    ? undefined
    : {
        command: settings.command,
        url: address,
        env: { PORT: String(settings.port) },
        // A server that is already on the port can be another program. Stop it, or give its address in BASE_URL.
        reuseExistingServer: false,
      },
});
