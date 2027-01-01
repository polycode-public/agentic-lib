// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The major version of this package. package.json is the one place that says it. A workflow cannot read it where it names a
// tag, so the tests compare each name with it.

import { readFileSync } from "fs";
import { join } from "path";

const { version } = JSON.parse(readFileSync(join(import.meta.dirname, "../package.json"), "utf8"));
export const MAJOR = version.split(".")[0];
