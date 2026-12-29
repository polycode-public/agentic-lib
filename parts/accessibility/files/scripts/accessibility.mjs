#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The accessibility checks that a person must do, and the statement.
//   node scripts/accessibility.mjs open            prints each check that is not done or is too old
//   node scripts/accessibility.mjs open --check    the same, and ends with 1 when there is one
//   node scripts/accessibility.mjs statement       writes the statement from the last run of npm run test:behaviour
// It reads behaviour/accessibility/ and never writes there: only a person marks a check as done.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isOpen, readByHand } from "../behaviour/lib/accessibility-by-hand.js";
import { intoPage, knownOf, MARKS, questionsOf, readResults, writeStatement } from "../behaviour/lib/accessibility-statement.js";

const RESULTS = "target/behaviour/results.json";
const RUN = "npm run test:behaviour -- accessibility";
const fileOf = async (name) => (await import(pathToFileURL(resolve(`behaviour/accessibility/${name}.js`)).href)).default;
const lastRun = () => (existsSync(RESULTS) ? readResults(JSON.parse(readFileSync(RESULTS, "utf8")), "accessibility") : { cases: new Map() });

async function open(settings, byHand, isCheck) {
  const run = lastRun();
  const questions = questionsOf(run);
  const checks = readByHand(byHand, { questions: questions.length });
  const left = checks.filter(isOpen);
  console.log(`${left.length} of ${checks.length} checks by a person are open. The steps: .claude/skills/accessibility/by-hand.md`);
  for (const { id, title, date, isOld, gap } of left) {
    console.log(`  ${id}: ${title}. ${isOld ? `Too old: ${date}` : `Not done${gap ? `, because ${gap}` : ""}`}`);
  }
  if (questions.length > 0) console.log("Questions of the tools. Look at each element:");
  for (const { rule, element, page, problem } of questions) console.log(`  ${rule} at ${element} on "${page}": ${problem}`);
  if (run.cases.size === 0) console.log(`The questions of the tools are not known, because the last run has no accessibility test. Run ${RUN}`);
  if (!Object.values(settings.statement.contact).some(Boolean)) console.log("The statement has no contact. A person gives it in behaviour/accessibility/settings.js");
  if (isCheck && left.length > 0) process.exitCode = 1;
}

async function statement(settings, byHand) {
  const { casesOf } = await import("../behaviour/lib/accessibility.js");
  const run = lastRun();
  const missing = (await casesOf(settings)).map(({ name }) => name).filter((name) => !run.cases.get(name)?.complete);
  if (missing.length > 0 || run.cases.size === 0) {
    throw new Error(`The last run did not check, or did not finish: ${missing.join(", ") || "any page"}. Run ${RUN}`);
  }
  const { file } = settings.statement;
  const { html, status, open: left, problems, hasContact } = writeStatement({ run, byHand, settings });
  const page = intoPage(html, existsSync(file) ? readFileSync(file, "utf8") : undefined);
  if (!page) throw new Error(`${file} does not have the two marks between which the statement goes:\n${MARKS.join("\n")}`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, page);
  console.log(`Wrote ${file}: ${status} compliant, ${problems.length} problem(s), ${left.length} check(s) not done.`);
  const found = knownOf(run);
  for (const { rule, element } of settings.known) {
    if (!found.some((finding) => finding.rule === rule && (!element || element === finding.element))) {
      console.log(`Known and not found any more: ${rule} at ${element}. Take it out of behaviour/accessibility/settings.js`);
    }
  }
  if (!hasContact) console.log("It has no contact. A person gives it in behaviour/accessibility/settings.js. Do not publish the page before that.");
}

const [command, option] = process.argv.slice(2);
if (!(command === "open" && [undefined, "--check"].includes(option)) && !(command === "statement" && !option)) {
  console.error("Usage: accessibility.mjs open [--check] | statement");
  process.exit(2);
}
try {
  const [settings, byHand] = [await fileOf("settings"), await fileOf("by-hand")];
  await (command === "open" ? open(settings, byHand, option === "--check") : statement(settings, byHand));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
