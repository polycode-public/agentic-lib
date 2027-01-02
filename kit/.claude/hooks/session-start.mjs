#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// SessionStart hook. In a repository whose INTENT.md nobody wrote yet, or whose intent is written and not planned, it tells
// the session to offer /build-intent. In every other case it says nothing.
//
// In a new factory it also says when repositories.toml has the facts of another repository: GitHub copies a template whole.
//
// A machine of claude.ai has Node 22 first on PATH, and the Node of `.nvmrc` beside it in /opt/node<major>. Then the hook puts that one first
// for each command of the session. It does this at each start, also after a compaction, and makes its offer at a new session alone.
//
// It reads files and the address of `origin`, and no network. A fault of its own never reaches the session. A run in GitHub
// Actions has its task already, so the hook says nothing there.

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SAYS = {
  template:
    "This repository is a new factory: its INTENT.md still has the text of the template, so nothing says what to build. " +
    "Offer the person /build-intent. It takes one paragraph, shows what this factory can add for it and what that costs, asks once, and builds.",
  unplanned:
    "INTENT.md says what this repository is for, and nothing is planned: there is no PLAN_*.md, and NEXT.md has no row. " +
    "Offer the person /build-intent. It shows what this factory can add and what that costs, asks once, plans the intent and builds it.",
};
const factsOfAnother = (github, here) => ` Its repositories.toml has the facts of ${github}, and this repository is ${here}. /build-intent corrects that first, with one command.`;
// The line of the shell that puts the Node of .nvmrc first, or null when it is first already or is not on the machine.
function pathLine(root) {
  const wanted = Number.parseInt(readFileSync(join(root, ".nvmrc"), "utf8").replace(/^v/, ""), 10);
  const folder = `/opt/node${wanted}/bin`;
  return Number.parseInt(process.versions.node, 10) < wanted && existsSync(join(folder, "node")) ? `export PATH="${folder}:$PATH"\n` : null;
}
const LATER = " When the person asked for something else, do that first.";

const root = fileURLToPath(new URL("../..", import.meta.url));
const file = process.env.CLAUDE_ENV_FILE;
try {
  const line = file && pathLine(root);
  if (line) appendFileSync(file, line);
} catch {
  // A repository with no .nvmrc says nothing of its Node.
}

// "startup", "resume", "clear" or "compact".
function sourceOf() {
  try {
    return JSON.parse(readFileSync(0, "utf8")).source;
  } catch {
    return undefined;
  }
}

try {
  if (process.env.GITHUB_ACTIONS !== "true" && !["resume", "compact"].includes(sourceOf())) {
    const { newFactory } = await import("../../lib/intent/intent.mjs");
    let says = SAYS[newFactory(root)];
    if (says) {
      try {
        const { otherOrigin, readRepositories } = await import("../../lib/repositories.mjs");
        const { supervisor } = readRepositories();
        const here = otherOrigin(supervisor);
        if (here) says += factsOfAnother(supervisor.github, here);
      } catch {
        // The offer does not need the facts.
      }
    }
    if (says) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: says + LATER } }));
  }
} catch {
  // A session starts with or without this sentence.
}
