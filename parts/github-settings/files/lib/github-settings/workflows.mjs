// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// What the workflows and actions of a checkout use: secrets, variables and actions of other repositories.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

function yamlFiles(folder) {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true })
    .map(String)
    .filter((path) => /\.ya?ml$/.test(path))
    .sort()
    .map((path) => join(folder, path));
}

export function readWorkflows(checkout) {
  const files = ["workflows", "actions"].flatMap((name) => yamlFiles(join(checkout, ".github", name)));
  const secrets = new Map();
  const variables = new Map();
  const uses = [];
  for (const file of files) {
    const where = relative(checkout, file);
    const lines = readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"));
    for (const line of lines) {
      // `if:` reads a variable with no ${{ }}. A secret is always in one, and secrets.toml is the name of a file.
      const expressions = [...line.matchAll(/\$\{\{(.*?)\}\}/g)].map(([, text]) => text).join(" ");
      const names = [
        ...expressions.matchAll(/(?<![\w.-])(secrets)\.([A-Za-z_][A-Za-z0-9_]*)/g),
        ...line.matchAll(/(?<![\w.-])(vars)\.([A-Za-z_][A-Za-z0-9_]*)/g),
      ];
      for (const [, context, name] of names) {
        if (name === "GITHUB_TOKEN") continue;
        const map = context === "secrets" ? secrets : variables;
        map.set(name, (map.get(name) ?? new Set()).add(where));
      }
      const action = line.match(/^\s*(?:-\s+)?uses:\s*["']?([^\s"'#]+)/)?.[1];
      if (action && !action.startsWith("./") && !action.startsWith("docker://")) uses.push({ action, where });
    }
  }
  return { secrets, variables, uses };
}

const matches = (pattern, action) => {
  const parts = pattern.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^${parts.join(".*")}$`).test(action);
};

// What the settings of Actions would stop.
export function actionWarnings(uses, actions, owner) {
  const warnings = new Set();
  for (const { action, where } of uses) {
    const [name, reference = ""] = action.split("@");
    const from = name.split("/")[0];
    const reusable = /\.ya?ml$/.test(name);
    const allowed =
      actions.allowed_actions !== "selected" ||
      from === owner ||
      (actions.github_owned_allowed && ["actions", "github"].includes(from)) ||
      (actions.patterns_allowed ?? []).some((pattern) => matches(pattern, action));
    if (!allowed) warnings.add(`${where} uses ${action}, and no entry of the file allows it`);
    if (actions.sha_pinning_required && !reusable && !/^[0-9a-f]{40}$/.test(reference)) {
      warnings.add(`${where} uses ${action}, which is not pinned by commit`);
    }
  }
  return [...warnings];
}
