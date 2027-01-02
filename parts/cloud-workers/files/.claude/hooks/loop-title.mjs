#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// UserPromptSubmit hook. `/collab-loop <wave set>` names the session "<wave set> · <roadmap> · <repository>", so that the
// operator finds it in a list of sessions. A skill cannot run /rename, and this output has the same effect:
// https://code.claude.com/docs/en/hooks. The roadmap is that of the first plan that the set names and that has one. The
// repository is the folder of the set's first wave, or this one. With no wave set, the title is "<default roadmap> · <this
// repository>". A word that is not there is left out.
//
// A title that a person chose stays: only one that this hook gives is replaced. A fault of its own never stops the prompt.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { HERE, readRepositories } from "../../lib/repositories.mjs";
import { parsePlan, parseWaveSet, readBoard } from "../../lib/state/board.mjs";

const COMMAND = /^\s*\/collab-loop(?:[ \t]+([a-z]+))?\s*$/;
const DOT = " · ";
// A word that two of the three share stands one time.
const titleOf = (...words) => [...new Set(words.filter(Boolean))].join(DOT);

// A document that is not there, or that has a fault, costs its own word of the title alone.
const attempt = (read) => {
  try {
    return read();
  } catch {
    return null;
  }
};

const repositoriesOf = (root) => readRepositories(join(root, "repositories.toml"));

// The title for a prompt, or null when the prompt starts no loop or names a set that has no plan.
export function titleFor(prompt, root = HERE) {
  const match = prompt.match(COMMAND);
  if (!match) return null;
  const [, set] = match;
  const repositories = repositoriesOf(root);
  const here = repositories.supervisor.folder;
  if (!set) return titleOf(attempt(() => readBoard(root).defaultRoadmap), here);
  const file = `WAVE_SET_${set.toUpperCase()}.md`;
  const text = attempt(() => readFileSync(join(root, file), "utf8"));
  if (text === null) return null;
  const plans = text.match(/PLAN_[A-Z0-9_]+\.md/g) ?? [];
  const roadmap = plans.map((plan) => attempt(() => parsePlan(plan, readFileSync(join(root, plan), "utf8"), []).roadmap)).find(Boolean);
  return titleOf(set, roadmap, repositories[parseWaveSet(file, text).waves[0]?.repository]?.folder ?? here);
}

// Whether the session may get a title: it has none, or one of the form above, which ends with the folder of a repository.
export function isOurs(title, root = HERE) {
  if (!title) return true;
  const repositories = repositoriesOf(root);
  const words = title.split(DOT);
  if (words.length === 1) return title === repositories.supervisor.folder;
  return words.length <= 3 && Object.values(repositories).some(({ folder }) => folder === words.at(-1));
}

if (existsSync(process.argv[1] ?? "") && import.meta.filename === realpathSync(process.argv[1])) {
  try {
    const { prompt = "", session_title: now } = JSON.parse(readFileSync(0, "utf8"));
    const title = titleFor(prompt);
    if (title && title !== now && isOurs(now)) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", sessionTitle: title } }));
  } catch {
    // The prompt goes on without a title.
  }
}
