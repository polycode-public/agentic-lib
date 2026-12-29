// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Which repository the program works on, and which file of settings it reads.

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export const SETTINGS_FILE = ".github/github-settings.jsonc";

// The keys that the file can hold. A key that is not here is an error, so that a wrong spelling cannot pass.
const KEYS = {
  repository: [
    "allow_merge_commit",
    "allow_squash_merge",
    "allow_rebase_merge",
    "allow_auto_merge",
    "delete_branch_on_merge",
  ],
  actions: [
    "enabled",
    "allowed_actions",
    "github_owned_allowed",
    "verified_allowed",
    "patterns_allowed",
    "sha_pinning_required",
    "default_workflow_permissions",
    "can_approve_pull_request_reviews",
  ],
  security: [
    "secret_scanning",
    "secret_scanning_push_protection",
    "dependabot_alerts",
    "dependabot_security_updates",
    "pay_in_a_private_repository",
    "private_vulnerability_reporting",
  ],
  ruleset: [
    "name",
    "enforcement",
    "require_pull_request",
    "required_approvals",
    "required_checks",
    "block_force_push",
    "block_deletion",
    "admin_bypass",
  ],
  environments: null,
};

export function readSettings(file) {
  const text = readFileSync(file, "utf8").replace(/^\s*\/\/.*$/gm, "");
  let settings;
  try {
    settings = JSON.parse(text);
  } catch (error) {
    throw new Error(`${file} is not valid: ${error.message}`);
  }
  const unknown = Object.entries(settings).flatMap(([key, value]) => {
    if (!Object.hasOwn(KEYS, key)) return [key];
    if (key === "environments") {
      return Object.entries(value).flatMap(([name, environment]) =>
        Object.keys(environment)
          .filter((inner) => inner !== "branches")
          .map((inner) => `environments.${name}.${inner}`),
      );
    }
    return Object.keys(value)
      .filter((inner) => !KEYS[key].includes(inner))
      .map((inner) => `${key}.${inner}`);
  });
  if (unknown.length > 0) throw new Error(`${file} has unknown keys: ${unknown.join(", ")}`);
  if (settings.ruleset && !settings.ruleset.name) throw new Error(`${file}: ruleset has no name`);
  return settings;
}

// The tables of repositories.toml, which holds tables of string values alone.
function readTables(file) {
  const tables = {};
  if (!existsSync(file)) return tables;
  let current;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const table = line.trim().match(/^\[([a-z0-9-]+)\]$/);
    const value = line.trim().match(/^([a-z_]+) = "([^"\\]*)"$/);
    if (table) current = tables[table[1]] = {};
    else if (value && current) current[value[1]] = value[2];
  }
  return tables;
}

// The main checkout of a git worktree, and the folder itself when it is no worktree.
function mainCheckout(folder) {
  const link = join(folder, ".git");
  if (!existsSync(link) || statSync(link).isDirectory()) return folder;
  const main = readFileSync(link, "utf8").match(/^gitdir: (.+)\/\.git\/worktrees\/[^/\n]+\s*$/)?.[1];
  return main ? resolve(folder, main) : folder;
}

export function findTarget(here, name, gh) {
  const tables = readTables(join(here, "repositories.toml"));
  let folder = here;
  let github = tables.supervisor?.github;
  if (name !== undefined && name !== "supervisor") {
    const table = tables[name];
    if (!table?.github || !table.folder) {
      throw new Error(`repositories.toml has no table [${name}] with "github" and "folder"`);
    }
    github = table.github;
    folder = join(dirname(mainCheckout(here)), table.folder);
    if (!existsSync(folder)) throw new Error(`${folder} is not here. Clone ${github} there, then run this again.`);
  }
  // With no remote when the kit was laid, `github` is "local/<folder>". gh reads the remote that there is now.
  if (!github || github.startsWith("local/")) github = gh.get("repos/{owner}/{repo}").full_name;

  const own = join(folder, SETTINGS_FILE);
  const file = existsSync(own) ? own : join(here, SETTINGS_FILE);
  if (!existsSync(file)) throw new Error(`${file} is not here`);
  return { github, folder, file, settings: readSettings(file) };
}
