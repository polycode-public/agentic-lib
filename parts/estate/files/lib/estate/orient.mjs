// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The text of a skill orient-<name>, from the template orient.md, the repository's table and the documents of its checkout.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { boardElsewhere } from "../state/board.mjs";

// The documents that a repository can have, in the order in which a session reads them.
const DOCUMENTS = [
  ["CLAUDE.md", "whole. Its rules on code, tests, deploys and wording hold there."],
  ["AGENTS.md", "whole, when `CLAUDE.md` does not hold the same."],
  ["INTENT.md", "what the repository is for."],
  ["README.md", "how it is built, run and used."],
  ["CONTRIBUTING.md", "before a pull request."],
  ["NEXT.md", "its own open work, before new work there."],
];

const TO_MAIN = { docs: "Markdown and `.claude/**` alone. Everything else goes by a pull request", all: "every file" };

function factsOf({ name, check, deploy, site, direct_to_main: direct, visibility, archived, own_merge_gate: gate }) {
  return [
    archived === "yes" && "GitHub holds it read-only. No push lands until the operator unarchives it.",
    check && `\`bin/in ${name} ${check}\` proves a change.`,
    deploy && `\`${deploy}\` puts \`main\` live${site ? ` at ${site}` : ""}. Read whether a push to \`main\` starts it, also for a document.`,
    !deploy && site && `It serves ${site}.`,
    `What goes to \`main\` with no pull request: ${TO_MAIN[direct] ?? "nothing"}.`,
    visibility === "public" && "It is public. No commit, issue or pull request there names a secret, a security finding or a person's data.",
    gate === "yes" && "It has a merge gate of its own, which a session in the cloud cannot run.",
  ].filter(Boolean);
}

// A repository whose board is here has a NEXT.md that only says so.
const isToRead = (path, file) => existsSync(join(path, file)) && !(file === "NEXT.md" && boardElsewhere(readFileSync(join(path, file), "utf8")));

export function orientSkill(template, repository, about) {
  const { name, folder, github, path } = repository;
  const sentence = about.trim().replace(/\s+/g, " ").replace(/\.$/, "");
  const found = DOCUMENTS.filter(([file]) => isToRead(path, file));
  const values = {
    name,
    folder,
    github,
    about: `${sentence}.`,
    // A quoted string of YAML is a string of JSON.
    description: JSON.stringify(`Read before any change, test, workflow or plan in ../${folder} (${sentence}): which of that repository's documents to read before that work, from a session that starts in this repository.`),
    documents: found.length ? found.map(([file, why], index) => `${index + 1}. \`../${folder}/${file}\`: ${why}`).join("\n") : "The checkout has no document of its own. Read its files, and write what a session needs here.",
    facts: factsOf(repository).map((fact) => `- ${fact}`).join("\n"),
  };
  return template.replace(/<(name|folder|github|about|description|documents|facts)>/g, (_, key) => values[key]);
}
