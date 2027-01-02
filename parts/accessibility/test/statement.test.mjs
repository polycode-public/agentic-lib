// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The checks by a person, the statement and the program, with no browser.

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { folder, load } from "./world.mjs";

const { casesOf, goesBack, report, splitKnown } = await load("behaviour/lib/accessibility.js");
const { BY_HAND, isOpen, OPEN_QUESTIONS, readByHand } = await load("behaviour/lib/accessibility-by-hand.js");
const { intoPage, MARKS, readResults, statementFaults, writeStatement } = await load("behaviour/lib/accessibility-statement.js");
const { default: byHand } = await load("behaviour/accessibility/by-hand.js");
const { default: settings } = await load("behaviour/accessibility/settings.js");

const DAY = "2026-12-29";
const done = { result: "pass", date: "2026-12-01", person: "the maintainer", used: "NVDA 2026.3", notes: "" };
const allDone = { olderThanDays: 365, checks: Object.fromEntries(Object.keys(BY_HAND).map((id) => [id, done])) };
const finding = { rule: "color-contrast", criterion: "1.4.3", element: ".hint", problem: "contrast of 2.1", fix: "x", views: ["phone, dark"] };
const state = (more = {}) => ({ address: "http://127.0.0.1:3000/", title: "Send us a <message>", step: "Open", findings: [], known: [], undecided: [], ...more });

// The report of Playwright's "json" reporter, with one attempt for each list of states.
const results = (cases) => ({
  stats: { startTime: `${DAY}T10:00:00.000Z` },
  suites: [
    {
      file: "accessibility.behaviour.js",
      specs: Object.entries(cases).map(([name, attempts]) => ({
        title: `accessibility of ${name}`,
        tests: [
          {
            results: attempts.map((states) => ({
              attachments: [
                {
                  name: "accessibility",
                  body: Buffer.from(JSON.stringify({ complete: states.length > 0, base: "http://127.0.0.1:3000/", version: "4.14.1", states })).toString("base64"),
                },
              ],
            })),
          },
        ],
      })),
    },
  ],
});
const runOf = (cases) => readResults(results(cases), "accessibility");
const write = (cases, hand = byHand, own = {}) => writeStatement({ run: runOf(cases), byHand: hand, settings: { ...settings, ...own }, day: DAY });
// What readClaims() gives in the page.
const claimsOf = (html) => ({
  status: /data-accessibility-statement="(\w+)"/.exec(html)[1],
  checks: [...html.matchAll(/data-check="(.*?)" data-result="(.*?)" data-date="(.*?)"/g)].map(([, id, result, date]) => ({ id, result, date })),
});

test("each check by a person starts as not done", () => {
  assert.deepEqual(Object.keys(byHand.checks), [...Object.keys(BY_HAND), OPEN_QUESTIONS]);
  const checks = readByHand(byHand, { questions: 1, day: DAY });
  assert.ok(checks.every(({ result, gap }) => result === "not done" && !gap));
});

test("a result with no date, person or note does not count, and a deleted check is not done", () => {
  const state = (record) => readByHand({ olderThanDays: 365, checks: { "voice-control": record } }, { day: DAY }).find(({ id }) => id === "voice-control");
  assert.match(state({ ...done, date: "" }).gap, /no date/);
  assert.match(state({ ...done, date: "2026-02-30" }).gap, /no date/);
  assert.match(state({ ...done, date: "2027-01-01" }).gap, /after today/);
  assert.match(state({ ...done, person: " " }).gap, /who did it/);
  assert.match(state({ ...done, result: "fail" }).gap, /what fails/);
  assert.match(state({ ...done, result: "done" }).gap, /not "not done"/);
  assert.equal(state(undefined).result, "not done");
  assert.equal(isOpen(state(done)), false);
  assert.equal(isOpen(state({ ...done, date: "2025-12-29" })), false);
  assert.equal(isOpen(state({ ...done, date: "2025-12-28" })), true);
});

test("a person looks again when the tools have more questions", () => {
  const at = (count) => readByHand({ olderThanDays: 365, checks: { [OPEN_QUESTIONS]: { ...done, questions: 2 } } }, { questions: count, day: DAY }).at(-1);
  assert.equal(at(2).result, "pass");
  assert.match(at(3).gap, /looked at 2/);
});

test("the statement says partially, and names each check that nobody did", () => {
  const { html, status, open } = write({ "page ./": [[state()]] });
  assert.equal(status, "partially");
  assert.equal(open.length, Object.keys(BY_HAND).length);
  assert.match(html, /is partially compliant with .* because of the checks below that are not done\./);
  assert.match(html, /The screen reader NVDA on Windows, with Chrome, Firefox or Edge: not done/);
  assert.match(html, /We have not given a contact/);
  assert.match(html, /Send us a &#60;message&#62; \(\/\)/);
  assert.match(html, /zoom in up to 400%/);
});

test("the statement says fully only when all is done and nothing fails", () => {
  const cases = { "page ./": [[state()]] };
  const { html, status } = write(cases, allDone);
  assert.equal(status, "fully");
  assert.doesNotMatch(html, /What we have not checked/);
  const old = { ...allDone, checks: { ...allDone.checks, "voice-control": { ...done, date: "2025-01-01" } } };
  assert.match(write(cases, old).html, /because of the checks below[\s\S]*last done on <time datetime="2025-01-01">/);
  const failed = { ...allDone, checks: { ...allDone.checks, "voice-control": { ...done, result: "fail", notes: "The menu does not open by voice." } } };
  assert.equal(write(cases, failed).status, "partially");
  assert.match(write(cases, failed).html, /The menu does not open by voice\. We found this in/);
  assert.equal(write(cases, allDone, { leaveOut: ["shop: pay"] }).status, "partially");
  const question = { "page ./": [[state({ undecided: [finding] })]] };
  assert.equal(write(question, allDone).status, "partially");
  assert.match(write(question, allDone).html, /A look at the 1 question\(s\)/);
  assert.doesNotMatch(write(question, allDone).html, /with the contrast/);
});

test("a fault is in the statement, also when only the first attempt found it, and what a person cannot do is not claimed", () => {
  const { html, status } = write({ "page ./": [[state({ findings: [finding] })], [state()]] }, allDone);
  assert.equal(status, "partially");
  assert.match(html, /cannot read this text\. This fails WCAG 2\.2 success criterion 1\.4\.3 \(Contrast \(Minimum\)\)\. Where: Send us a &#60;message&#62;\./);
  assert.doesNotMatch(html, /with the contrast that/);
});

test("a known problem passes the checks and stays in the statement with its plan", () => {
  const known = [{ rule: "color-contrast", element: ".hint", problem: "The hints are too pale.", plan: "We fix this in March 2027." }];
  assert.deepEqual(splitKnown([finding, { ...finding, element: "p" }], known), { open: [{ ...finding, element: "p" }], known: [finding] });
  const { html, status } = write({ "page ./": [[state({ known: [finding] })]] }, allDone, { known });
  assert.equal(status, "partially");
  assert.match(html, /The hints are too pale\. This fails WCAG 2\.2 success criterion 1\.4\.3 .* We fix this in March 2027\./);
});

test("the contact of the settings is in the statement", () => {
  const statement = { ...settings.statement, website: "Example", organisation: "Example Ltd", contact: { email: "help@example.org", phone: "", page: "/contact" }, answerDays: 5 };
  const { html, hasContact } = write({ "page ./": [[state()]] }, byHand, { statement });
  assert.equal(hasContact, true);
  for (const text of ["statement for Example<", "run by Example Ltd.", 'href="mailto:help@example.org"', 'href="/contact"', "We answer in 5 days."]) assert.ok(html.includes(text), text);
});

test("a statement that claims more than by-hand.js is a fault", () => {
  const cases = { "page ./": [[state()]] };
  const { html } = write(cases, allDone);
  assert.deepEqual(statementFaults(claimsOf(html), allDone), []);
  const faults = statementFaults(claimsOf(html), byHand);
  assert.equal(faults.length, Object.keys(BY_HAND).length + 1);
  assert.match(faults[0], /screen-reader-nvda: the statement says pass on 2026-12-01, and the file says not done/);
  assert.match(faults.at(-1), /It says "fully"/);
  assert.match(statementFaults(undefined, byHand)[0], /no part that the program wrote/);
  const claims = claimsOf(write(cases).html);
  assert.deepEqual(statementFaults(claims, byHand), []);
  claims.checks.pop();
  assert.match(statementFaults(claims, byHand)[0], /each-criterion: the statement says nothing/);
});

test("the statement goes between its marks, and the rest of the page stays", () => {
  const page = `<header>Own</header>\n${MARKS[0]}\nold\n${MARKS[1]}\n<footer>Own</footer>`;
  assert.equal(intoPage("new", page), page.replace("old", "new"));
  assert.equal(intoPage("new", "<p>No marks</p>"), undefined);
  assert.match(intoPage("new"), /<title>Accessibility statement<\/title>[\s\S]*new/);
});

test("Tab goes back when the next control is above in the column, or before in the row", () => {
  const at = (left, top, more) => ({ box: { left, top, right: left + 100, bottom: top + 20 }, ...more });
  assert.equal(goesBack(at(0, 0), at(200, 0)), false);
  assert.equal(goesBack(at(0, 0), at(0, 40)), false);
  assert.equal(goesBack(at(200, 0), at(0, 40)), false);
  assert.equal(goesBack(at(0, 400), at(200, 0)), false, "the top of the next column");
  assert.equal(goesBack(at(200, 0), at(0, 0)), true);
  assert.equal(goesBack(at(0, 40), at(0, 0)), true);
  assert.equal(goesBack(at(200, 0, { rightToLeft: true }), at(0, 0)), false);
  assert.equal(goesBack(at(0, 0, { rightToLeft: true }), at(200, 0)), true);
});

test("the report names the page, the element, the rule, the view and what a person loses", () => {
  assert.equal(report([state()]), "");
  const text = report([state({ findings: [finding] })]);
  for (const part of ["http://127.0.0.1:3000/", '"Open"', "color-contrast (WCAG 1.4.3 Contrast (Minimum)) at .hint", "contrast of 2.1 [phone, dark]", "cannot read this text"]) {
    assert.ok(text.includes(part), text);
  }
});

test("the cases are the journeys of behaviour/steps and the pages of the settings", async () => {
  const names = async (own) => (await casesOf({ ...settings, ...own })).map(({ name }) => name);
  assert.deepEqual(await names({}), ["contact: send a message", "page ./"]);
  assert.deepEqual(await names({ leaveOut: ["contact: send a message"], pages: [] }), []);
  await assert.rejects(names({ leaveOut: ["contact"] }), /The journeys are: contact: send a message/);
});

test("the program prints what is open, and writes the statement from a whole run only", () => {
  const run = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ["scripts/accessibility.mjs", ...args], { cwd: folder, encoding: "utf8" });
    return { status, out: stdout + stderr };
  };
  const file = join(folder, settings.statement.file);
  const save = (cases) => {
    mkdirSync(join(folder, "target/behaviour"), { recursive: true });
    writeFileSync(join(folder, "target/behaviour/results.json"), JSON.stringify(results(cases)));
  };
  assert.equal(run().status, 2);
  const open = run("open");
  assert.equal(open.status, 0);
  assert.match(open.out, /^9 of 9 checks by a person are open/);
  assert.match(open.out, /voice-control: .*Not done/);
  assert.match(open.out, /The statement has no contact/);
  assert.equal(run("open", "--check").status, 1);

  assert.match(run("statement").out, /did not check, or did not finish: contact: send a message, page \.\//);
  save({ "contact: send a message": [[state()]], "page ./": [[]] });
  assert.match(run("statement").out, /did not finish: page \.\/\. Run/);
  assert.equal(existsSync(file), false);
  save({ "contact: send a message": [[state()]], "page ./": [[state({ undecided: [finding] })]] });
  assert.match(run("open").out, /10 of 10[\s\S]*color-contrast at \.hint on "Send us a <message>"/);
  const written = run("statement");
  assert.equal(written.status, 0, written.out);
  assert.match(written.out, /partially compliant, 0 problem\(s\), 10 check\(s\) not done\.\nIt has no contact/);
  assert.match(readFileSync(file, "utf8"), /data-check="open-questions" data-result="not done"/);
  writeFileSync(file, "<p>My own page</p>");
  assert.match(run("statement").out, /does not have the two marks/);
  rmSync(file);
});
