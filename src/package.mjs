// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The package that runs: its folder and its version.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const VERSION = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;
