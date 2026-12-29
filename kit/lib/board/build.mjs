// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Puts the page together: one HTML file with its style, its code and a copy of the state inside.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const source = (name) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), name), "utf8");

const IMPORT = /^import (\{[^}]*\}) from "(\.[^"]+)";$/gm;
const EXPORT = /^export (?=(?:const|(?:async )?function) (\w+))/gm;

// The modules become one script, so the page asks for no other file. Each one keeps its own scope, and an import takes
// its names from the module that has them. A module comes after those that it imports.
export function pageScript() {
  const names = new Map();
  const parts = [];
  const inScope = (path) => source(path).replace(IMPORT, (_, wanted, from) => `const ${wanted} = ${add(join(dirname(path), from))};`);
  function add(path) {
    if (names.has(path)) return names.get(path);
    const text = inScope(path);
    const name = `MODULE_${names.size + 1}`;
    names.set(path, name);
    const given = [...text.matchAll(EXPORT)].map(([, one]) => one);
    parts.push(`const ${name} = (() => {\n${text.replace(EXPORT, "")}\nreturn { ${given.join(", ")} };\n})();`);
    return name;
  }
  const page = inScope("render.mjs");
  return [...parts, page].join("\n");
}

// Inside a script element only "<" can end the element early, and JSON can write it another way.
export const inScript = (value) => JSON.stringify(value).replaceAll("<", "\\u003c");

export function buildPage(state) {
  const script = pageScript();
  const parts = { HASH: `sha256-${createHash("sha256").update(script).digest("base64")}`, STYLE: source("page.css"), COPY: inScript(state), SCRIPT: script };
  return source("page.html").replace(/%(HASH|STYLE|COPY|SCRIPT)%/g, (_, name) => parts[name]);
}

export function writePage(folder, state) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "index.html"), buildPage(state));
  writeFileSync(join(folder, "state.json"), `${JSON.stringify(state)}\n`);
}
