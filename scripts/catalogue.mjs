// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Writes parts/README.md, the catalogue of the parts, from their part.toml. Run it after a change to a manifest.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { packageCatalogue } from "../src/catalogue.mjs";
import { PARTS } from "../src/sets.mjs";

writeFileSync(join(PARTS, "README.md"), packageCatalogue());
console.log("parts/README.md is written.");
