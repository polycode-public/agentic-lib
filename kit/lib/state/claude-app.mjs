// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Which repositories the Claude GitHub App can reach, as far as GitHub lets the person read it. GitHub has no list for that. The installation
// says whether the app has each repository of the organisation, and the audit log of an organisation on GitHub Enterprise Cloud names each
// repository that somebody gave to the app or took from it. Only an owner of the organisation reads the two, and the log answers for the last three months.
// https://docs.github.com/en/enterprise-cloud@latest/organizations/keeping-your-organization-secure/managing-security-settings-for-your-organization/audit-log-events-for-your-organization
//
//   node lib/state/claude-app.mjs <owner/name>...
//
// It prints one line for each: has, lacks or unknown, then the repository and how that is known. "unknown" is no answer: ask the person.

import { existsSync, realpathSync } from "node:fs";
import { makeRun } from "./run.mjs";

const NAME = /^[\w.-]+\/[\w.-]+$/;
const day = (time) => new Date(time).toISOString().slice(0, 16).replace("T", " ");

// The newest word of the audit log on each name: { <name in small letters>: { at, has } }. An entry has the name alone, or with its owner.
function lastWords(entries) {
  const words = {};
  for (const { at, has, names } of entries.sort((a, b) => a.at - b.at)) for (const name of names) words[name.split("/").at(-1).toLowerCase()] = { at, has };
  return words;
}

const ACTIONS = { repositories_added: true, repositories_removed: false };
async function readLog(run, owner) {
  const read = async ([action, has]) => {
    const phrase = encodeURIComponent(`action:integration_installation.${action}`);
    const lines = await run("gh", ["api", "--paginate", `orgs/${owner}/audit-log?phrase=${phrase}&per_page=100`, "--jq", `.[] | select(.integration == "Claude") | {at: (.["@timestamp"] // .created_at), names: .${action}_names}`], { seconds: 60 });
    return lines.split("\n").filter(Boolean).map((line) => ({ ...JSON.parse(line), has }));
  };
  const entries = (await Promise.all(Object.entries(ACTIONS).map(read))).flat();
  if (entries.some(({ at, names }) => !Number.isFinite(at) || !Array.isArray(names))) throw new Error("the audit log has an entry of another form");
  return entries;
}

// Answers { <owner/name>: { answer: "has" | "lacks" | "unknown", why } }.
export async function readClaudeApp(run, repositories) {
  const found = {};
  const say = (github, answer, why) => (found[github] = { answer, why });
  const owners = Object.groupBy(repositories, (github) => {
    if (!NAME.test(github)) throw new Error(`not the name of a repository: ${github}`);
    return github.split("/")[0];
  });
  for (const [owner, list] of Object.entries(owners)) {
    const all = (answer, why) => list.forEach((github) => say(github, answer, why));
    let app;
    try {
      const text = await run("gh", ["api", `orgs/${owner}/installations?per_page=100`, "--jq", '.installations[] | select(.app_slug == "claude") | {repository_selection, suspended_at, created_at}']);
      app = text.trim() ? JSON.parse(text.trim().split("\n")[0]) : null;
    } catch (error) {
      all("unknown", `GitHub does not say what ${owner} gave the app: ${error.message}`);
      continue;
    }
    if (!app) all("lacks", `${owner} has not installed the app`);
    else if (app.suspended_at) all("lacks", `${owner} suspended the app`);
    else if (app.repository_selection === "all") all("has", `${owner} gave the app all its repositories`);
    else {
      try {
        const entries = await readLog(run, owner);
        // What came before the app was installed again is of the earlier installation.
        const words = lastWords(entries.filter(({ at }) => at >= Date.parse(app.created_at)));
        for (const github of list) {
          const word = words[github.split("/")[1].toLowerCase()];
          if (!word) say(github, "unknown", "the audit log does not name it");
          else if (!word.has) say(github, "lacks", `taken from the app on ${day(word.at)}, by the audit log`);
          else {
            // A repository that was deleted and made again has the name, and the app does not have it.
            const made = Date.parse((await run("gh", ["api", `repos/${github}`, "--jq", ".created_at"])).trim());
            say(github, made <= word.at ? "has" : "unknown", made <= word.at ? `given to the app on ${day(word.at)}, by the audit log` : "the audit log names an earlier repository of this name");
          }
        }
      } catch (error) {
        for (const github of list) if (!found[github]) say(github, "unknown", `the audit log of ${owner} was not read: ${error.message}`);
      }
    }
  }
  return found;
}

// Node gives the module its real path, and keeps a symbolic link in argv.
if (existsSync(process.argv[1] ?? "") && import.meta.filename === realpathSync(process.argv[1])) {
  const found = await readClaudeApp(makeRun(), process.argv.slice(2));
  for (const [github, { answer, why }] of Object.entries(found)) console.log(`${answer} ${github}: ${why}`);
}
