// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The commands of bin/documents. Each answers the text that it prints, or throws why it cannot.

import { parseArgs } from "node:util";
import { neverWritten } from "../measure/documents.mjs";
import { answerBrief, compareBrief, headerOf, pathsOf, titleOf, writeBrief } from "./briefs.mjs";
import { CHECKED, writeCheck } from "./checked.mjs";
import { MAIN, makeReader, withWorkers } from "./reads.mjs";

export const USAGE = `usage: bin/documents next
       bin/documents dead
       bin/documents brief write <repository> <document>
       bin/documents brief compare <repository> <document> --from <ref> [--wrong <numbers>]
       bin/documents brief answer <repository> <document> --from <ref>
       bin/documents checked <repository> <document> <commit>
       --no-fetch  reads origin/main as the last fetch left it`;

const list = (title, items) => (items.length ? [`${title} (${items.length}):`, ...items.map((item) => `  ${item}`)] : []);

async function next(reader, repositories) {
  const reads = await Promise.all(withWorkers(repositories).map(({ name }) => reader.read(name)));
  const [first] = reads.flatMap((read) => read.order.map((state) => ({ ...state, read }))).sort((a, b) => b.count - a.count || b.gone.length - a.gone.length);
  if (!first) return "no document is behind the files that it names";
  const { read, document, changed, gone } = first;
  const check = read.checked.get(document);
  return [
    `repository: ${read.name}`,
    `document: ${document}`,
    `main: ${read.sha}`,
    `checked at: ${check ? check.commit : "never"}`,
    ...list("files that changed", changed),
    ...list("gone references", gone),
  ].join("\n");
}

async function dead(reader, repositories) {
  const reads = await Promise.all(withWorkers(repositories).map(({ name }) => reader.read(name)));
  const lines = reads.flatMap(({ name, states }) => states.filter(({ document }) => neverWritten(document)).flatMap(({ document, gone }) => gone.map((path) => `${name} ${document}: ${path}`)));
  return lines.length ? lines.sort().join("\n") : "no dead reference";
}

async function documentOf(reader, repositories, name, document) {
  const names = withWorkers(repositories).map((repository) => repository.name);
  if (!names.includes(name)) throw new Error(`no repository "${name}" with workers (${names.join(", ")})`);
  await reader.fetched();
  if (!(await reader.documentsOf(name)).includes(document)) throw new Error(`${document} is not a document of ${name} on origin/main`);
  const why = neverWritten(document);
  if (why) throw new Error(`${document} is never written again (${why}): its dead references alone are checked`);
}

async function brief(reader, repositories, [step, name, document], values) {
  if (!["write", "compare", "answer"].includes(step)) throw new Error(USAGE);
  await documentOf(reader, repositories, name, document);
  const { text, questions } = pathsOf(document);
  if (step === "write") {
    const read = await reader.read(name);
    const old = await reader.show(name, read.sha, document);
    const named = read.states.find((state) => state.document === document)?.existing ?? [];
    const files = [...named].filter((file) => file !== document && !file.endsWith(".md")).sort();
    return writeBrief({ document, title: titleOf(old), header: headerOf(old), files });
  }
  if (!values.from) throw new Error(`brief ${step} needs --from <ref>, the worker's branch as fetched into the checkout of ${name}`);
  const newText = await reader.show(name, values.from, text);
  const questionsText = await reader.show(name, values.from, questions);
  if (step === "answer") return answerBrief({ document, newText, questionsText });
  const wrong = values.wrong ? values.wrong.split(",").map((number) => number.trim()) : [];
  return compareBrief({ document, oldText: await reader.show(name, MAIN, document), newText, questionsText, wrong });
}

async function checked(reader, repositories, [name, document, commit], here, now) {
  await documentOf(reader, repositories, name, document);
  const sha = (await reader.git(name)("rev-parse", "--verify", `${commit}^{commit}`)).trim();
  if (!(await reader.documentsOf(name, sha)).includes(document)) throw new Error(`${document} is not in ${commit}`);
  writeCheck(here, { repository: name, document, commit: sha, day: now.toISOString().slice(0, 10) });
  return `${CHECKED}: ${name} ${document} checked at ${sha}`;
}

export async function documentsCommand(argv, { run, here, repositories, now = new Date() }) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { from: { type: "string" }, wrong: { type: "string" }, "no-fetch": { type: "boolean" }, help: { type: "boolean" } } });
  if (values.help) return USAGE;
  const [command, ...operands] = positionals;
  const reader = makeReader({ run, here, repositories, fetch: !values["no-fetch"] });
  const operandsOf = { next: 0, dead: 0, brief: 3, checked: 3 };
  if (operands.length !== operandsOf[command]) throw new Error(USAGE);
  if (command === "next") return next(reader, repositories);
  if (command === "dead") return dead(reader, repositories);
  if (command === "brief") return brief(reader, repositories, operands, values);
  return checked(reader, repositories, operands, here, now);
}
