// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The kit, this part and the part tick at the paths of a repository, because a start by a push uses programs of both.

import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
export const LAID = mkdtempSync(join(tmpdir(), "cloud-workers-"));
after(() => rmSync(LAID, { recursive: true, force: true }));
for (const from of ["../../../kit", "../../tick/files", "../files"]) cpSync(at(from), LAID, { recursive: true });
