#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// SessionStart hook. In a repository whose INTENT.md nobody wrote yet, or whose intent is written and not planned, it tells
// the session to offer /build-intent. In every other case it says nothing.
//
// In a new factory it also says when repositories.toml has the facts of another repository: GitHub copies a template whole.
//
// It reads files and the address of `origin`, and no network. A fault of its own never reaches the session. A run in GitHub
// Actions has its task already, so the hook says nothing there.

const SAYS = {
  template:
    "This repository is a new factory: its INTENT.md still has the text of the template, so nothing says what to build. " +
    "Offer the person /build-intent. It takes one paragraph, shows what this factory can add for it and what that costs, asks once, and builds.",
  unplanned:
    "INTENT.md says what this repository is for, and nothing is planned: there is no PLAN_*.md, and NEXT.md has no row. " +
    "Offer the person /build-intent. It shows what this factory can add and what that costs, asks once, plans the intent and builds it.",
};
const factsOfAnother = (github, here) => ` Its repositories.toml has the facts of ${github}, and this repository is ${here}. /build-intent corrects that first, with one command.`;
const LATER = " When the person asked for something else, do that first.";

try {
  if (process.env.GITHUB_ACTIONS !== "true") {
    const { newFactory } = await import("../../lib/intent/intent.mjs");
    const { fileURLToPath } = await import("node:url");
    const root = fileURLToPath(new URL("../..", import.meta.url));
    let says = SAYS[newFactory(root)];
    if (says) {
      try {
        const { originOf, readRepositories } = await import("../../lib/repositories.mjs");
        const [here, { github }] = [originOf(root), readRepositories().supervisor];
        if (here && here.toLowerCase() !== github.toLowerCase()) says += factsOfAnother(github, here);
      } catch {
        // The offer does not need the facts.
      }
    }
    if (says) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: says + LATER } }));
  }
} catch {
  // A session starts with or without this sentence.
}
