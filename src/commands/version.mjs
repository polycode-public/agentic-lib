// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import { VERSION } from "../package.mjs";

export const help = [["version", "Show the version"]];

export function run() {
  console.log(VERSION);
}
