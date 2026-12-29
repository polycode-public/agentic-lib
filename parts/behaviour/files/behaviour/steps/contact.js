// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The steps of the journey "send a message". Each is a name that a person understands and what the person does.
// A test runs them, and another program can run the same list. Replace them with the steps of this project.

import { expect } from "@playwright/test";

export const sendAMessage = [
  {
    name: "Open the contact form",
    // "./" keeps the path of a BASE_URL such as https://example.org/app/
    run: async (page) => {
      await page.goto("./");
      await expect(page.getByRole("heading", { level: 1, name: "Send us a message" })).toBeVisible();
    },
  },
  {
    name: "Write the message",
    run: async (page) => {
      await page.getByLabel("Your name").fill("Sam Example");
      await page.getByLabel("Your message").fill("The kettle in the kitchen does not switch off.");
    },
  },
  {
    name: "Send the message",
    run: async (page) => {
      await page.getByRole("button", { name: "Send message" }).click();
      await expect(page.getByRole("status")).toHaveText("Thank you, Sam Example. We have your message.");
    },
  },
];
