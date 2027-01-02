// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The files of this part and of the parts that it requires, laid together as `agentic-lib add site` lays them.

import { cpSync, existsSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));

export const folder = mkdtempSync(join(tmpdir(), "site-"));
cpSync(at("../../../kit/lib"), join(folder, "lib"), { recursive: true });
for (const part of ["behaviour", "aws", "deploy", "site"]) cpSync(at(`../../${part}/files`), folder, { recursive: true });
// package.json has fragments of two parts. The tests need its type alone.
cpSync(at("../../behaviour/files/package.json"), join(folder, "package.json"));
symlinkSync(at("../../../node_modules"), join(folder, "node_modules"));
after(() => existsSync(folder) && rmSync(folder, { recursive: true, force: true }));

export const load = (path) => import(pathToFileURL(join(folder, path)).href);
