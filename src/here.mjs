// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// `update --here`: a repository that was made from a template, or that got another name or owner, has old facts in
// repositories.toml. The owner and the name come from the remote `origin`, and GitHub says who can see it. Nobody is asked.

import { spawnSync } from "node:child_process";
import { readState } from "./disk.mjs";
import { FACTS_FILE, parseFacts } from "./facts.mjs";
import { originOf } from "./git.mjs";
import { Refusal } from "./refusal.mjs";

// What a part names after `folder`, outside the repository. A new name there does not move the old thing, and the part
// would look for a thing that is not there. tests/here.test.js finds a part that uses the fact and is not here.
export const NAMED_BY_FOLDER = {
  "aws": "the stacks and the roles in the AWS account",
  "cloud-workers": "the role that gives a cloud worker its credentials, and the sessions of the workers",
  "deploy": "the parameter that holds the last good version of each stage",
  "headless": "the role that calls the model on Amazon Bedrock",
  "operation": "the role that reads the alarms, and the causes by which its issues are found",
  "relay": "the stack, the namespace of the signatures and the key file of the relay",
  "site": "the stack of the site, with its bucket, its firewall and the topic of the cost",
};

// The deploy role of the part aws trusts main of one repository by its name on GitHub, and bin/aws-setup changes no role that
// has the tag of another one. A copy of a template must not take the role of the template, so the person says which it is.
const roleNotes = (before, github) => [
  `${FACTS_FILE}: the deploy role in the AWS account trusts ${before ?? "another repository"}, so AWS refuses a deploy of ${github}:`,
  `  When this is that repository with a new name, give its role the new name, then run bin/aws-setup again:`,
  `    aws iam tag-role --role-name <the role that bin/aws-setup names> --tags Key=repository,Value=${github}`,
  `  When this is another repository, such as a copy of a template, run bin/aws-setup or /onboard for a role of its own.`,
];

// What GitHub says of a repository: its name there, which is another one than in `origin` after a rename, and who can see
// it. Each is undefined when GitHub does not answer. An internal repository is not public.
function askGitHub(github) {
  const args = ["api", `repos/${github}`, "--jq", ".full_name, .visibility"];
  const { status, stdout } = spawnSync("gh", args, { encoding: "utf8", timeout: 20_000 });
  const lines = status === 0 ? stdout.trim().split("\n") : [];
  const visibility = lines.find((line) => ["public", "private", "internal"].includes(line));
  return {
    name: lines.find((line) => /^[\w.-]+\/[\w.-]+$/.test(line)),
    visibility: visibility === "internal" ? "private" : visibility,
  };
}

// Sets one value of [supervisor], and keeps each other character. An absent key goes under the name of the table.
function setFact(text, [key, value]) {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => /^\s*\[supervisor\]/.test(line));
  const after = lines.findIndex((line, index) => index > start && /^\s*\[/.test(line));
  const line = new RegExp(`^(\\s*${key}\\s*=\\s*)(?:"[^"]*"|'[^']*')`);
  const at = lines.findIndex((one, index) => index > start && (after === -1 || index < after) && line.test(one));
  if (at === -1) lines.splice(start + 1, 0, `${key} = "${value}"${lines[start].endsWith("\r") ? "\r" : ""}`);
  else lines[at] = lines[at].replace(line, (_whole, before) => `${before}"${value}"`);
  return lines.join("\n");
}

// The new text of repositories.toml, and a line for each fact that changes or that stays for a reason. `parts` are those of
// the repository. With `folder`, the name of the folder changes also when a part names things after it.
export function factsHere(target, { parts, folder = false }) {
  const state = readState(target, FACTS_FILE);
  if (!state.bytes) throw new Refusal(`${FACTS_FILE}: ${state.blocked ?? "missing, so there is no fact to correct"}`);
  const old = state.bytes.toString("utf8");
  const before = parseFacts(old);
  const origin = originOf(target);
  if (!origin)
    throw new Refusal(
      `The repository has no remote "origin" that gives an owner and a name. Add it with git remote add origin <address>, then run the command again.`,
    );

  const { name, visibility } = askGitHub(origin);
  const github = name ?? origin;
  const isOther = github.toLowerCase() !== before.get("github")?.toLowerCase();
  const facts = new Map([["github", github]]);
  const notes = [];

  const here = github.split("/")[1];
  const named = parts.filter((part) => Object.hasOwn(NAMED_BY_FOLDER, part));
  if (folder || named.length === 0 || before.get("folder") === here) facts.set("folder", here);
  else {
    notes.push(
      `${FACTS_FILE}: folder stays ${before.get("folder")}, because these parts name things after it:`,
      ...named.map((part) => `  ${part}: ${NAMED_BY_FOLDER[part]}`),
      `  When none of them exists yet, as in a new repository, run update --here --folder. Else keep the name.`,
    );
  }

  // "public" keeps the private documents out of git, so it is right for a repository that nobody knows.
  const known = visibility ?? (isOther ? "public" : before.get("visibility"));
  if (known) facts.set("visibility", known);
  if (!visibility)
    notes.push(`${FACTS_FILE}: GitHub did not say who can see ${github}, so visibility is ${known ?? "absent"}`);

  const changed = [...facts].filter(([key, value]) => before.get(key) !== value);
  notes.unshift(
    ...changed.map(([key, value]) => `${FACTS_FILE}: ${key} is ${value}, and was ${before.get(key) ?? "absent"}`),
  );
  if (parts.includes("aws") && changed.some(([key]) => key === "github"))
    notes.push(...roleNotes(before.get("github"), github));
  return { text: changed.reduce(setFact, old), notes };
}
