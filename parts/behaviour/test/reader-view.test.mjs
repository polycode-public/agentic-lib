// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The rules of the reader view, with no browser. reader-view-browser.test.mjs reads real pages.

import assert from "node:assert/strict";
import { test } from "node:test";
import { findingsOf, report, textFindings } from "../files/behaviour/lib/reader-view.js";

const kinds = (text, code = false) => textFindings([{ text, where: "p", code }]).map(({ kind }) => kind);

const FAULTS = [
  ["raw markup", "Your total <strong>today</strong>"],
  ["raw markup", "Fish &amp; chips"],
  ["raw markup", "Read **this** first"],
  ["stack trace", "Error: no\n    at handler (file:///var/task/app.js:12:7)"],
  ["stack trace", "Traceback (most recent call last):"],
  ["undefined", "Hello undefined"],
  ["NaN", "Total: £NaN"],
  ["[object Object]", "Address: [object Object]"],
  ["template placeholder", "Dear {{ name }}"],
  ["template placeholder", "Dear ${user.name}"],
];

for (const [kind, text] of FAULTS) {
  test(`finds ${kind}: ${text.split("\n")[0]}`, () => assert.deepEqual(kinds(text), [kind]));
}

test("passes ordinary text", () => {
  const text = "Fish & chips cost £4 < £5. Write to Sam <sam@example.org> at 12:30:05. Nanny, define it.";
  assert.deepEqual(kinds(text), []);
});

test("in code, keeps a stack trace and passes an example", () => {
  assert.deepEqual(kinds("<b>undefined</b>", true), []);
  assert.deepEqual(kinds("    at run (app.js:1:2)", true), ["stack trace"]);
});

test("passes a text that the caller allows, and no other", () => {
  const texts = [{ text: "The result is undefined for NaN", where: "p" }];
  assert.deepEqual(textFindings(texts, ["is undefined"]).map(({ kind }) => kind), ["NaN"]);
});

const reading = { texts: [], overflows: [], width: 375, scrollWidth: 900, widest: { text: "wide", where: "img" } };

test("sideways scroll is a fault on a phone alone", () => {
  assert.deepEqual(findingsOf(reading), []);
  assert.equal(findingsOf(reading, { phone: true })[0].kind, "sideways scroll");
});

test("the message says the text and where it is", () => {
  const findings = findingsOf({ ...reading, overflows: [{ text: "Long word", where: "h1", reason: "cut off by" }] });
  const message = report("http://localhost/", findings);
  assert.match(message, /overflow: "Long word" at h1 \(text cut off by its box\)/);
});
