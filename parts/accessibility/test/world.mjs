// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The files of this part and of `behaviour`, laid together as `agentic-lib add accessibility` lays them.

import { cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));

export const folder = mkdtempSync(join(tmpdir(), "accessibility-"));
cpSync(at("../../behaviour/files"), folder, { recursive: true });
cpSync(at("../files"), folder, { recursive: true });
// package.json has fragments of both parts. The tests need its type alone.
cpSync(at("../../behaviour/files/package.json"), join(folder, "package.json"));
symlinkSync(at("../../../node_modules"), join(folder, "node_modules"));
after(() => rmSync(folder, { recursive: true, force: true }));

export const load = (path) => import(pathToFileURL(join(folder, path)).href);
