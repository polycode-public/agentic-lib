// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The program bin/orient, which describes its use.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { orientSkill } from "../estate/orient.mjs";
import { HERE, readRepositories } from "../repositories.mjs";

const USAGE = 'usage: bin/orient <name> --about "<what the repository is, in one sentence>"';
const stop = (message, code = 1) => {
  console.error(`bin/orient: ${message}`);
  process.exit(code);
};

let options;
try {
  options = parseArgs({ allowPositionals: true, options: { about: { type: "string" } } });
} catch (error) {
  stop(`${error.message}\n${USAGE}`, 2);
}
const { values, positionals } = options;
const [name, ...rest] = positionals;
if (!name || rest.length || !values.about?.trim()) stop(USAGE, 2);

const repositories = readRepositories();
const repository = Object.hasOwn(repositories, name) ? repositories[name] : stop(`${name} is not in repositories.toml (${Object.keys(repositories).join(", ")})`);
if (name === "supervisor") stop("a session that starts here reads the CLAUDE.md of this repository, so it needs no skill for it");
if (!existsSync(repository.path)) stop(`there is no checkout of ${repository.github} at ${repository.path}`);

const file = `.claude/skills/orient-${name}/SKILL.md`;
if (existsSync(join(HERE, file))) stop(`${file} is here, and it is yours: edit it`);
const text = orientSkill(readFileSync(join(HERE, "lib/estate/orient.md"), "utf8"), repository, values.about);
mkdirSync(dirname(join(HERE, file)), { recursive: true });
writeFileSync(join(HERE, file), text);
console.log(`${file}: read ${repository.path}, and complete its last section`);
