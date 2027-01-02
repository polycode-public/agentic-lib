// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The program bin/merge, which describes its use.

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { otherOrigin, readRepositories, saysOther } from "../repositories.mjs";
import { answerOf, linesOf, mergePull, openOnce, ownGate, pass, pullGates, pullOf, readAll, stop, tipGate } from "../state/merge.mjs";
import { makeRun } from "../state/run.mjs";

const USAGE = "usage: bin/merge gates <number> | merge <number> | find <branch> | open --head <branch> --title <text> [--body <text> | --body-file <file>] [--draft]  [--repo <name>]";
const end = (code, message) => {
  (code === 0 ? console.log : console.error)(code === 0 ? message : `bin/merge: ${message}`);
  process.exit(code);
};

const text = { type: "string" };
let options;
try {
  options = parseArgs({ allowPositionals: true, options: { "repo": { ...text, default: "supervisor" }, "head": text, "title": text, "body": text, "body-file": text, "draft": { type: "boolean", default: false } } });
} catch (error) {
  end(2, error.message);
}
const { values, positionals } = options;
const [verb, number, ...rest] = positionals;
const opens = verb === "open";
const what = verb === "find" ? /^[\w][\w./-]*$/ : /^[1-9][0-9]*$/;
const given = ["head", "title", "body", "body-file"].filter((name) => values[name] !== undefined);
if (rest.length || !["gates", "merge", "find", "open"].includes(verb)) end(2, USAGE);
if (opens ? number || !values.head || !values.title || (values.body !== undefined && values["body-file"] !== undefined) : !what.test(number ?? "") || given.length || values.draft) end(2, USAGE);

const repositories = readRepositories();
if (!Object.hasOwn(repositories, values.repo)) end(2, `no repository "${values.repo}" in repositories.toml (${Object.keys(repositories).join(", ")})`);
const repository = repositories[values.repo];
const { github, name, archived } = repository;
const run = makeRun();

// A write to a repository that origin does not name can reach the template that this one is a copy of. A repository with a new name has
// the old one in origin, and GitHub answers for the two with one name.
const other = otherOrigin(repository);
if (other) {
  const known = ["open", "merge"].includes(verb) ? await run("gh", ["api", `repos/${other}`, "--jq", ".full_name"], { seconds: 40 }).then((name) => name.trim(), () => null) : undefined;
  if (known !== undefined && known?.toLowerCase() !== github.toLowerCase()) end(2, `${verb} did nothing. ${saysOther(github, other)}`);
  if (known === undefined) console.error(`bin/merge: ${saysOther(github, other)}`);
}

async function readPull() {
  const pull = JSON.parse(await run("gh", ["api", `repos/${github}/pulls/${number}`], { seconds: 40 }));
  if (pull.merged) end(0, `pull request ${number} was merged before: ${pull.html_url}`);
  const { ref: branch, sha: head, repo } = pull.head;
  const gates = await readAll({
    "repository": () => (archived === "yes" ? stop(`${name} is archived, and GitHub holds it read-only`) : pass(github)),
    "own merge gate": () => ownGate(repository),
    "branch tip": () => tipGate(run, github, { branch, from: repo?.full_name, head }),
    ...pullGates(run, github, { number, head, branch }),
  });
  return { head, gates, answer: answerOf(gates) };
}

const VERBS = {
  async gates() {
    const { gates, answer } = await readPull();
    console.log(`${answer}\n${linesOf(gates)}`);
    process.exit(answer === "pass" ? 0 : 3);
  },
  async merge() {
    const { head, gates, answer } = await readPull();
    if (answer !== "pass") end(3, `${answer}, so nothing merged\n${linesOf(gates)}`);
    const sha = await mergePull(run, github, { number, head });
    end(0, `merged pull request ${number}, head ${head}, as ${sha}\n${linesOf(gates)}`);
  },
  async find() {
    const pull = await pullOf(run, github, number);
    end(0, pull ? `pull request ${pull.number} of ${number} is ${pull.state}: ${pull.url}` : `none: no pull request of ${github} has the branch ${number}`);
  },
  async open() {
    const body = values["body-file"] === undefined ? (values.body ?? "") : readFileSync(values["body-file"], "utf8");
    const pull = await openOnce(run, github, { branch: values.head, title: values.title, body, draft: values.draft });
    end(0, `pull request ${pull.number} is ${pull.opened ? "open now" : `${pull.state} already`}: ${pull.url}`);
  },
};

try {
  await VERBS[verb]();
} catch (error) {
  end(1, `${verb}: ${error.message}`);
}
