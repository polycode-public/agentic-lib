// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The facts of an estate are the values of the table [supervisor] in the target's repositories.toml. A file of the kit
// or of a part holds {{name}} where two estates differ.
// {{kit_version}} is the version of the package that runs, and repositories.toml cannot change it. `${{ name }}` of a GitHub workflow is not a fact.

import { basename } from "node:path";
import { parse } from "smol-toml";
import { originOf } from "./git.mjs";
import { VERSION } from "./package.mjs";
import { Refusal } from "./refusal.mjs";

export const FACTS_FILE = "repositories.toml";
const TABLE = "supervisor";
const FACT = /(?<!\$)\{\{([a-z][a-z0-9_]*)\}\}/g;

export function parseFacts(text) {
  let table;
  try {
    table = parse(text)[TABLE];
  } catch (error) {
    throw new Refusal(`${FACTS_FILE} is not valid TOML: ${error.message}`);
  }
  const values = Object.entries(table ?? {}).filter(([, value]) =>
    ["string", "number", "bigint", "boolean"].includes(typeof value),
  );
  return new Map(values.map(([name, value]) => [name, String(value)]));
}

// Fills the facts, and keeps each fact that has no value with the files that need it.
export class Filler {
  missing = new Map();

  constructor(values) {
    this.values = new Map([...values, ["kit_version", VERSION]]);
  }

  fill(bytes, path) {
    if (!bytes.includes("{{") || bytes.includes(0)) return bytes;
    const text = bytes.toString("utf8").replace(FACT, (whole, name) => {
      if (this.values.has(name)) return this.values.get(name);
      this.missing.set(name, (this.missing.get(name) ?? new Set()).add(path));
      return whole;
    });
    return Buffer.from(text);
  }

  causes() {
    return [...this.missing].map(
      ([name, paths]) =>
        `${FACTS_FILE}: the fact "${name}" is missing from [${TABLE}]. It is in ${[...paths].join(", ")}`,
    );
  }
}

// A repository with no repositories.toml gets the kit's template of it. These two values are known without the file.
export function firstFacts(target) {
  const folder = basename(target);
  return new Map([
    ["folder", folder],
    ["github", originOf(target) ?? `local/${folder}`],
  ]);
}
