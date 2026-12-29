// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The accessibility statement, from the last run of the behaviour tests and from by-hand.js. Its form is that of the
// sample statement of GOV.UK, https://www.gov.uk/government/publications/sample-accessibility-statement
// It contains public sector information licensed under the Open Government Licence v3.0.

import { criterionName, lossOf } from "./accessibility-criteria.js";
import { isOpen, readByHand, today } from "./accessibility-by-hand.js";

const NAME = /^accessibility of (.*)$/;
const START = "<!-- accessibility statement: scripts/accessibility.mjs writes from here -->";
const END = "<!-- accessibility statement: to here -->";

// The accessibility results of Playwright's "json" report: the cases by name, each with the states that it checked. A
// fault of one attempt counts, also when the next attempt passes.
export function readResults(results, attachment) {
  const run = { date: results.stats.startTime.slice(0, 10), cases: new Map() };
  const read = (suite) => {
    for (const spec of suite.specs ?? []) {
      const name = NAME.exec(spec.title)?.[1];
      if (!name || !suite.file.endsWith("accessibility.behaviour.js")) continue;
      const attempts = spec.tests
        .flatMap((test) => test.results)
        .flatMap(({ attachments = [] }) => attachments.filter((item) => item.name === attachment))
        .map(({ body }) => JSON.parse(Buffer.from(body, "base64").toString("utf8")));
      run.cases.set(name, { complete: attempts.at(-1)?.complete ?? false, states: attempts.flatMap(({ states }) => states) });
      for (const { base, version } of attempts) {
        run.base ??= base;
        run.version ??= version;
      }
    }
    for (const inner of suite.suites ?? []) read(inner);
  };
  for (const suite of results.suites ?? []) read(suite);
  return run;
}

// Each finding one time, with the titles of the pages that have it.
function gather(run, kind) {
  const found = new Map();
  for (const { states } of run.cases.values()) {
    for (const { title, address, [kind]: list } of states) {
      for (const finding of list) {
        const key = `${finding.rule}|${finding.element}|${address}`;
        found.set(key, { ...finding, page: title || address });
      }
    }
  }
  return [...found.values()];
}
export const questionsOf = (run) => gather(run, "undecided");
export const knownOf = (run) => gather(run, "known");

const escape = (text) => String(text).replace(/[&<>"]/g, (mark) => `&#${mark.charCodeAt(0)};`);
const longDate = (date) => new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(new Date(date));
const time = (date) => `<time datetime="${date}">${longDate(date)}</time>`;
const list = (items) => (items.length ? `<ul>\n${items.map((item) => `  ${item.startsWith("<li") ? item : `<li>${item}</li>`}`).join("\n")}\n</ul>` : "");
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const fails = (criterion) =>
  criterion ? `This fails WCAG 2.2 success criterion ${escape(criterion)} (${escape(criterionName(criterion) || "see WCAG 2.2")}).` : "";

// What a person can do, said only when no page has a problem with one of the rules.
const CAN = [
  [["reflow"], "zoom in up to 400% with no text off the side of the screen"],
  [["text-spacing", "avoid-inline-spacing"], "put more space between lines, words and letters, and lose no text"],
  [["color-contrast"], "read the text in light colours and in dark colours, with the contrast that the standard asks for"],
  [["keyboard-reach", "keyboard-trap", "focus-order", "scrollable-region-focusable"], "go to each link, button and field with a keyboard, and leave it again"],
  [["focus-visible", "focus-covered"], "see which link, button or field has the focus of the keyboard"],
  [["target-size"], "press each button and link with a finger or an unsteady hand, because each has enough size or space"],
];

function problemsOf(run, settings, checks) {
  const rows = new Map();
  for (const finding of gather(run, "findings")) {
    const row = rows.get(finding.rule) ?? { text: `${lossOf(finding.criterion)} ${fails(finding.criterion)}`, pages: new Set() };
    row.pages.add(finding.page);
    rows.set(finding.rule, row);
  }
  const found = [...rows.values()].map(({ text, pages }) => `${text} Where: ${escape([...pages].join(", "))}.`);
  const seen = knownOf(run);
  const known = settings.known.flatMap(({ rule, element, problem, plan }) => {
    const match = seen.find((finding) => finding.rule === rule && (!element || finding.element === element));
    return match ? [[escape(problem || lossOf(match.criterion)), fails(match.criterion), escape(plan ?? "")].filter(Boolean).join(" ")] : [];
  });
  const byPeople = checks.filter(({ result }) => result === "fail").map(({ notes, title }) => `${escape(notes)} We found this in ${escape(title)}.`);
  return [...found, ...known, ...byPeople];
}

function contactOf({ contact, answerDays }) {
  const ways = [
    contact.email && `email <a href="mailto:${escape(contact.email)}">${escape(contact.email)}</a>`,
    contact.phone && `call ${escape(contact.phone)}`,
    contact.page && `use <a href="${escape(contact.page)}">our contact page</a>`,
  ].filter(Boolean);
  if (ways.length === 0) return "<p>We have not given a contact for accessibility yet.</p>";
  return `<p>Tell us if you find a problem that is not on this page, or if you need the information in another form, such as large print, easy read, an audio recording or braille:</p>
${list(ways)}${answerDays ? `\n<p>We answer in ${answerDays} days.</p>` : ""}`;
}

const line = ({ id, result, date }, text) => `<li data-check="${escape(id)}" data-result="${result}" data-date="${date}">${text}</li>`;

// The statement as HTML, with what it claims. `run` is from readResults(), and `byHand` and `settings` are the files.
export function writeStatement({ run, byHand, settings, day = today() }) {
  const { statement, leaveOut } = settings;
  const questions = questionsOf(run);
  const checks = readByHand(byHand, { questions: questions.length, day });
  const problems = problemsOf(run, settings, checks);
  const open = checks.filter(isOpen);
  const status = problems.length + open.length + leaveOut.length === 0 ? "fully" : "partially";
  const broken = new Set([...gather(run, "findings"), ...knownOf(run), ...questions].map(({ rule }) => rule));
  const can = CAN.filter(([rules]) => !rules.some((rule) => broken.has(rule))).map(([, text]) => text);
  const pages = new Map([...run.cases.values()].flatMap(({ states }) => states.map(({ address, title }) => [address, title])));
  const website = escape(statement.website);
  const causes = [problems.length && "the problems below", (open.length || leaveOut.length) && "the checks below that are not done"].filter(Boolean).join(" and ");
  const standard = '<a href="https://www.w3.org/TR/WCAG22/">Web Content Accessibility Guidelines version 2.2</a> AA standard';
  const isLocal = !run.base || /\/\/(localhost|127\.|\[::1\])/.test(run.base);

  const parts = [
    `<h1>Accessibility statement for ${website}</h1>`,
    `<p>This accessibility statement applies to ${website}.${statement.organisation ? ` This website is run by ${escape(statement.organisation)}.` : ""} We want as many people as possible to be able to use it.</p>`,
    can.length ? `<p>The tools that we used found that on the pages below you can:</p>\n${list(can)}` : "",
    `<h2>How accessible this website is</h2>`,
    status === "fully"
      ? `<p>This website is fully compliant with the ${standard}.</p>`
      : `<p>This website is partially compliant with the ${standard}, because of ${causes}.</p>`,
    `<h3>What does not pass</h3>`,
    problems.length ? list(problems) : "<p>The checks that we did found no problem.</p>",
    open.length + leaveOut.length ? `<h3>What we have not checked</h3>\n<p>Nobody has done these checks${open.some(({ isOld }) => isOld) ? ", or they are out of date" : ""}. So we do not know if they find a problem:</p>` : "",
    list([
      ...open.map((check) => line(check, `${escape(capital(check.title))}: ${check.isOld ? `last done on ${time(check.date)}` : "not done"}`)),
      ...leaveOut.map((name) => `The pages of the journey "${escape(name)}": not done`),
    ]),
    `<h2>Feedback and contact information</h2>`,
    contactOf(statement),
    `<h2>How we tested this website</h2>`,
    `<p>This website was last tested on ${time(run.date)} against the WCAG 2.2 AA standard${isLocal ? ", on a copy that is not at the public address" : ` at ${escape(run.base)}`}.</p>`,
    `<p>Automated tools tested each page in light and in dark colours, on a wide screen and on a phone: axe-core ${escape(run.version ?? "")}, and our own checks of text spacing, of 400% zoom and of the keyboard. A tool finds only a part of the problems.</p>`,
    `<p>The pages that the tools tested:</p>`,
    list([...new Set([...pages].map(([address, title]) => `${escape(title || "A page with no title")} (${escape(new URL(address).pathname)})`))]),
    checks.some((check) => !isOpen(check)) ? "<p>People did these checks:</p>" : "",
    list(checks.filter((check) => !isOpen(check)).map((check) => line(check, `${escape(capital(check.title))}: ${check.result === "pass" ? "no problem found" : "a problem found"}, on ${time(check.date)}${check.used ? `, with ${escape(check.used)}` : ""}`))),
    `<h2>Preparation of this accessibility statement</h2>`,
    `<p>This statement was prepared on ${time(day)}, from the results of the tests.</p>`,
  ];
  const html = `<div data-accessibility-statement="${status}">\n${parts.filter(Boolean).join("\n")}\n</div>`;
  return { html, status, open, problems, hasContact: Object.values(statement.contact).some(Boolean) };
}

const PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Accessibility statement</title>
    <link rel="icon" href="data:," />
    <style>
      :root {
        color-scheme: light dark;
        --page: #ffffff;
        --text: #1a1a1a;
        --link: #00522a;
        --focus: #8a5a00;
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --page: #121212;
          --text: #ededed;
          --link: #8fd9a8;
          --focus: #ffd166;
        }
      }
      body {
        margin: 0;
        background: var(--page);
        color: var(--text);
        font: 1.125rem/1.5 system-ui, sans-serif;
        overflow-wrap: anywhere;
      }
      main {
        max-width: 42rem;
        margin: 0 auto;
        padding: 1.5rem 1rem;
      }
      h1,
      h2,
      h3 {
        line-height: 1.25;
      }
      h2 {
        margin-top: 2.5rem;
      }
      li {
        margin-bottom: 0.5rem;
      }
      a {
        color: var(--link);
      }
      :focus-visible {
        outline: 3px solid var(--focus);
        outline-offset: 2px;
      }
    </style>
  </head>
  <body>
    <main>
${START}
${END}
    </main>
  </body>
</html>
`;

// Puts the statement between the two marks. So a page that has its own header, footer and style keeps them.
export function intoPage(html, page = PAGE) {
  const [start, end] = [page.indexOf(START), page.indexOf(END)];
  if (start < 0 || end < start) return undefined;
  return `${page.slice(0, start + START.length)}\n${html}\n${page.slice(end)}`;
}
export const MARKS = [START, END];

// Runs in the page: what the statement says.
export function readClaims() {
  const root = document.querySelector("[data-accessibility-statement]");
  if (!root) return undefined;
  const checks = [...root.querySelectorAll("[data-check]")].map(({ dataset }) => ({ id: dataset.check, result: dataset.result, date: dataset.date }));
  return { status: root.dataset.accessibilityStatement, checks };
}

// Where the statement claims another thing than by-hand.js. The age of a check does not count here: a statement that was
// true stays green, and `scripts/accessibility.mjs open` names what is old.
export function statementFaults(claims, byHand) {
  const again = "Run node scripts/accessibility.mjs statement.";
  if (!claims) return [`It has no part that the program wrote. ${again}`];
  const questions = claims.checks.some(({ id }) => id === "open-questions") ? 1 : 0;
  const checks = readByHand(byHand, { questions });
  const faults = checks.flatMap(({ id, result, date }) => {
    const claim = claims.checks.find((check) => check.id === id);
    if (claim?.result === result && claim.date === date) return [];
    const said = claim ? `${claim.result}${claim.date && ` on ${claim.date}`}` : "nothing";
    return [`${id}: the statement says ${said}, and the file says ${result}${date && ` on ${date}`}. ${again}`];
  });
  if (claims.status === "fully" && checks.some(({ result }) => result !== "pass")) faults.push(`It says "fully", and a check is not done or fails. ${again}`);
  return faults;
}
