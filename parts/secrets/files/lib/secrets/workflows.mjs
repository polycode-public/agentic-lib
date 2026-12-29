// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Compares the names of the register with the names that the workflows read as ${{ secrets.NAME }}.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isInGithub } from "./register.mjs";

const FOLDER = ".github/workflows";
const BY_NAME = /(?<![\w.-])secrets\s*(?:\.\s*([A-Za-z_]\w*)|\[\s*'([^']+)'\s*\])/gi;
// GitHub makes this one for each run.
const OWN = "GITHUB_TOKEN";

// The secrets that a called workflow declares with `required: false`. It works with none of them.
export function optionalIn(text) {
  const declared = /^([ \t]+)([A-Za-z_]\w*):[ \t]*\r?\n(?:\1[ \t]+(?!required:)\S.*\r?\n)*\1[ \t]+required:[ \t]*false\b/gm;
  const block = text.match(/^([ \t]+)secrets:[ \t]*\r?\n((?:(?:\1[ \t]+.*|[ \t]*)\r?\n)*)/m)?.[2] ?? "";
  return new Set([...block.matchAll(declared)].map(([, , name]) => name.toUpperCase()));
}

// The names in one workflow, in capitals because GitHub does not tell the case apart, and whether it also passes
// secrets that it does not name (`secrets: inherit`, `toJSON(secrets)`, `secrets[matrix.name]`).
export function namesIn(text) {
  const names = new Set();
  const code = text.split(/\r?\n/).filter((line) => !/^\s*#/.test(line)).join("\n");
  let unnamed = /^\s*secrets:\s*inherit\s*(#.*)?$/m.test(code);
  for (const [, expression] of code.matchAll(/\$\{\{([\s\S]*?)\}\}/g)) {
    const rest = expression.replace(BY_NAME, (whole, dotted, quoted) => {
      names.add((dotted ?? quoted).toUpperCase());
      return "";
    });
    unnamed ||= /(?<![\w.-])secrets\b/i.test(rest.replace(/'[^']*'/g, ""));
  }
  names.delete(OWN);
  return { names, unnamed };
}

// `missing` is used and not in the register. It is `optional` when each workflow that uses it says so. `unused` is in the register and in no workflow. `unnamed` is the workflows
// that pass secrets with no name, which the comparison cannot see.
export function compare(root, secrets) {
  const folder = join(root, FOLDER);
  const files = existsSync(folder) ? readdirSync(folder).filter((name) => /\.ya?ml$/.test(name)).sort() : [];
  const used = new Map();
  const unnamed = [];
  const needed = new Set();
  for (const file of files) {
    const text = readFileSync(join(folder, file), "utf8");
    const found = namesIn(text);
    const optional = optionalIn(text);
    if (found.unnamed) unnamed.push(`${FOLDER}/${file}`);
    for (const name of found.names) {
      used.set(name, [...(used.get(name) ?? []), `${FOLDER}/${file}`]);
      if (!optional.has(name)) needed.add(name);
    }
  }
  const registered = secrets.filter(isInGithub);
  const names = new Set(registered.map(({ name }) => name.toUpperCase()));
  return {
    missing: [...used].filter(([name]) => !names.has(name)).map(([name, where]) => ({ name, where, optional: !needed.has(name) })),
    unused: registered.map(({ name }) => name).filter((name) => !used.has(name.toUpperCase())),
    unnamed,
  };
}
