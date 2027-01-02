#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Polycode Limited
// validate-workflows.js — Validate GitHub Actions workflow files
//
// Loads all .yml files from .github/workflows/, seeds/workflows/ and the workflows that the kit and the parts lay, or from
// the folders that the command line names, parses them (stripping GHA expressions), and checks required fields. An action or a reusable workflow of another
// owner must be at a commit, with its version in a comment: a tag can move to other code.

import { readFileSync, readdirSync, existsSync } from "fs";
import { join } from "path";
import yaml from "js-yaml";

const ROOT = join(import.meta.dirname, "..");

const named = process.argv.slice(2);
const laid = readdirSync(join(ROOT, "parts")).map((part) => `parts/${part}/files/.github/workflows`);
const OWN = [".github/workflows", "seeds/workflows", "kit/.github/workflows", ...laid].map((dir) => join(ROOT, dir));
const WORKFLOW_DIRS = named.length > 0 ? named : OWN;
const OWNER = "polycode-public";

function stripForYaml(content) {
  const inQuotes = (_line, key, command) => `${key}'${command.replaceAll("'", "''")}'`;
  return content.replace(/\$\{\{[^}]*\}\}/g, "x").replace(/^([ \t]*run:[ \t]*)(?!['"|>])([^\n]*:[^\n]*)$/gm, inQuotes); // eslint-disable-line sonarjs/super-linear-regex
}

// What is wrong with the version of each action that the jobs use.
function pinFaults(jobs, content) {
  const used = Object.values(jobs ?? {}).flatMap((job) => [job.uses, ...(job.steps ?? []).map(({ uses }) => uses)]);
  return [...new Set(used)].flatMap((uses) => {
    if (!uses || uses.startsWith("./") || uses.startsWith(`${OWNER}/`)) return [];
    if (uses.startsWith("docker://")) return /@sha256:[0-9a-f]{64}$/.test(uses) ? [] : [`${uses} has no digest`];
    if (!/@[0-9a-f]{40}$/.test(uses)) return [`${uses} is not at a commit`];
    const lines = content.split("\n").filter((line) => line.includes(uses));
    return lines.every((line) => /# v\d/.test(line)) ? [] : [`${uses} has no version in a comment`];
  });
}

let errors = 0;
let checked = 0;

for (const dir of WORKFLOW_DIRS) {
  if (!existsSync(dir)) continue;

  const files = readdirSync(dir).filter((f) => f.endsWith(".yml"));
  for (const file of files) {
    const filepath = join(dir, file);
    const content = readFileSync(filepath, "utf8");
    checked++;

    try {
      const doc = yaml.load(stripForYaml(content));

      if (!doc.name) {
        console.error(`ERROR: ${filepath}: missing 'name' field`);
        errors++;
      }

      // js-yaml parses bare `on:` as `true:` (YAML spec)
      if (!doc.on && !doc.true) {
        console.error(`ERROR: ${filepath}: missing 'on' trigger`);
        errors++;
      }

      if (!doc.jobs) {
        console.error(`ERROR: ${filepath}: missing 'jobs' field`);
        errors++;
      }

      for (const fault of pinFaults(doc.jobs, content)) {
        console.error(`ERROR: ${filepath}: ${fault}`);
        errors++;
      }
    } catch (err) {
      console.error(`ERROR: ${filepath}: YAML parse error: ${err.message}`);
      errors++;
    }
  }
}

console.log(`Checked ${checked} workflow files, ${errors} error(s)`);
if (errors > 0) {
  process.exit(1);
}
