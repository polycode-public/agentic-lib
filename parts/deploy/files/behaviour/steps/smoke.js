// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The smallest smoke journey: the address answers, and a person sees text. Replace it with the one thing that the system must
// always do, because a fault that this journey does not see stays live.

import { expect } from "@playwright/test";

export const openTheAddress = [
  {
    name: "Open the address",
    run: async (page) => {
      const response = await page.goto("./");
      expect(response.status()).toBe(200);
      await expect(page.locator("body")).toHaveText(/\S/);
    },
  },
];
