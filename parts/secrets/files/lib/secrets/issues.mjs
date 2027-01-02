// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// One issue on GitHub for each secret that is due or late. The label finds the issues, because a person who is not a
// member of the repository cannot set one. The list is by label and not by search, because the search of GitHub is
// some minutes behind, and a second run would then open a second issue.

import { spawnSync } from "node:child_process";
import { dateOf, stateOf } from "./register.mjs";

export const LABEL = "secret-rotation";
export const titleOf = ({ name }) => `Replace the secret ${name}`;
const LATE = "**Late.**";

export function bodyOf(secret, { state, due }) {
  const { name, opens, held, where, replaced_by: by, every_days: every, page, steps = [] } = secret;
  const when = due === undefined ? "Nobody recorded when it was last replaced." : state === "late" ? `It was due on ${dateOf(due)}.` : `Replace it before ${dateOf(due)}.`;
  return [
    `${state === "late" ? `${LATE} ` : ""}${when}`,
    "",
    `- Opens: ${opens}`,
    `- Held in: ${held}${where ? `, ${where}` : ""}`,
    `- Replaced by: ${by}, every ${every} days`,
    ...(page ? [`- Page: ${page}`] : []),
    ...(steps.length > 0 ? ["", ...steps.map((step, index) => `${index + 1}. ${step}`)] : []),
    "",
    `The skill \`key-rotation\` goes through the steps. When the new secret works, set \`replaced_on\` of \`${name}\` in \`secrets.toml\`. The workflow \`secrets-register\` then closes this issue.`,
    "",
    "Never write the value of a secret here.",
  ].join("\n");
}

const same = (one, two) => one.replaceAll("\r\n", "\n").trim() === two.replaceAll("\r\n", "\n").trim();

// What to do on GitHub, from the register and the open issues with the label.
export function planOf(secrets, open, day) {
  const steps = [];
  const wanted = new Map(secrets.map((secret) => [titleOf(secret), { secret, ...stateOf(secret, day) }]));
  const kept = new Set();
  for (const { number, title, body } of [...open].sort((one, two) => one.number - two.number)) {
    const due = wanted.get(title);
    // Another title is a person's own issue with the same label.
    if (!due && !title.startsWith(titleOf({ name: "" }))) continue;
    if (!due) steps.push({ do: "close", number, title, text: "This secret is no longer in the register." });
    else if (due.state === "good") steps.push({ do: "close", number, title, text: `The register records a replacement on ${due.secret.replaced_on}. The next one is due on ${dateOf(due.due)}.` });
    else if (kept.has(title)) steps.push({ do: "close", number, title, text: "An older issue has this secret." });
    else {
      kept.add(title);
      const text = bodyOf(due.secret, due);
      if (!same(text, body)) steps.push({ do: "edit", number, title, text });
      if (due.state === "late" && !body.startsWith(LATE)) steps.push({ do: "comment", number, title, text: "This secret is late now." });
    }
  }
  for (const [title, due] of wanted) {
    if (due.state !== "good" && !kept.has(title)) steps.push({ do: "create", title, text: bodyOf(due.secret, due) });
  }
  return steps;
}

export function gh(args, input = "") {
  const { status, stdout, stderr, error } = spawnSync("gh", args, { input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (error) throw new Error(`gh did not start: ${error.message}`);
  if (status !== 0) throw new Error(`gh ${args.slice(0, 2).join(" ")} failed: ${stderr.trim()}`);
  return stdout;
}

// By REST, because a cloud session gets a 403 from `gh issue list`, and `bin/secrets issues --dry-run` is for a session too. The
// writes below are the workflow's. GitHub puts pull requests in this list. An issue that is opened meanwhile moves the others down, so
// one can come on two pages.
export function openIssues() {
  const all = new Map();
  for (let page = 1; ; page++) {
    const more = JSON.parse(gh(["api", `repos/{owner}/{repo}/issues?labels=${LABEL}&state=open&per_page=100&page=${page}`]));
    for (const one of more) all.set(one.number, one);
    if (more.length < 100) return [...all.values()].filter((one) => !one.pull_request).map(({ number, title, body }) => ({ number, title, body: body ?? "" }));
  }
}

const ACTIONS = {
  create: ({ title, text }) => gh(["issue", "create", "--title", title, "--label", LABEL, "--body-file", "-"], text),
  edit: ({ number, text }) => gh(["issue", "edit", String(number), "--body-file", "-"], text),
  comment: ({ number, text }) => gh(["issue", "comment", String(number), "--body-file", "-"], text),
  close: ({ number, text }) => gh(["issue", "close", String(number), "--comment", text]),
};

export function apply(steps) {
  if (steps.some((step) => step.do === "create")) gh(["label", "create", LABEL, "--color", "D93F0B", "--description", "A secret is due for replacement", "--force"]);
  for (const step of steps) ACTIONS[step.do](step);
}
