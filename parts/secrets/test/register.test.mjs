// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { dateOf, dayOf, readRegister, stateOf } from "../files/lib/secrets/register.mjs";
import { FILES, newWorld, table } from "./world.mjs";

const TODAY = dayOf("2026-06-01");
const faultsOf = (text) => readRegister(text, TODAY).faults;

test("the register that the part lays has no secret and no fault, and its example is sound", () => {
  const laid = readFileSync(join(FILES, "secrets.toml"), "utf8");
  assert.deepEqual(readRegister(laid, TODAY), { secrets: [], faults: [] });
  const example = laid.slice(laid.indexOf("# [DEPLOY")).replace(/^# ?/gm, "");
  const { secrets, faults } = readRegister(example, TODAY);
  assert.deepEqual(faults, []);
  assert.equal(secrets[0].steps.length, 4);
});

test("comments, a name in quotes and each optional key are read", () => {
  const text = `# a comment\n["app/prod/pay"] # the shop\n${table("X", { held: "secrets-manager", where: "eu-west-2", expires_on: "2026-12-01", notice_days: 5 }).split("\n").slice(1).join("\n")}`;
  const { secrets, faults } = readRegister(text.replaceAll("\n", "\r\n"), TODAY);
  assert.deepEqual(faults, []);
  assert.equal(secrets[0].name, "app/prod/pay");
  assert.equal(secrets[0].notice_days, 5);
});

const FAULTS = {
  "a key is missing": [table("A", { opens: undefined }), "secrets.toml:1: A: opens is missing"],
  "an empty text": [table("A", { replaced_by: " " }), "A: replaced_by must say who replaces it"],
  "an unknown place": [table("A", { held: "chat" }), "A: held must be one of github-repository"],
  "a place with no name": [table("A", { held: "github-environment" }), "A: where is missing: github-environment needs it"],
  "a period of zero": [table("A", { every_days: 0 }), "A: every_days must be a whole number of days"],
  "a period in words": [table("A", { every_days: "often" }), "A: every_days must be a whole number of days"],
  "a date that does not exist": [table("A", { replaced_on: "2026-02-30" }), "A: replaced_on must be a date"],
  "a date after today": [table("A", { replaced_on: "2026-06-02" }), "A: replaced_on is after today"],
  "a wrong end": [table("A", { expires_on: "soon" }), "A: expires_on must be a date"],
  "no way to replace it": [table("A", { page: undefined }), "A: steps or page is missing"],
  "steps with no text": [table("A", { steps: [] }), "A: steps must be a list of texts"],
  "a page that is no address": [table("A", { page: "the page" }), "A: page must be an address"],
  "a name that GitHub refuses": [table("app/key"), "app/key: the name is not one that GitHub takes"],
  "two tables of one name": [table("A") + table("A"), "there are two tables A"],
  "a key two times": [`${table("A")}opens = "b"\n`, "A has opens two times"],
  "a key before a table": ['opens = "b"\n', "secrets.toml:1: a key stands before the first table"],
  "a list that does not end": [`${table("A", { page: undefined })}steps = [\n  "one",\n`, "A: steps is not a string, a whole number or a list of strings"],
};
for (const [name, [text, fault]] of Object.entries(FAULTS)) {
  test(`${name} is a fault`, () => assert.ok(faultsOf(text).join("\n").includes(fault), faultsOf(text).join("\n")));
}

test("a value in the register is a fault, and no message repeats it", (t) => {
  const world = newWorld(t);
  const value = ["not", "for", "a", "log"].join("-");
  world.write("secrets.toml", `${table("A")}value = "${value}"\n${value}\nopens = ${value}\n`);
  for (const command of ["check", "due"]) {
    const { status, out } = world.secrets(command);
    assert.equal(status, 1);
    assert.match(out, /A has a key that the register does not know/);
    assert.match(out, /neither a table nor a key/);
    assert.ok(!out.includes(value), out);
  }
});

test("a secret is due from its notice, on the nearer of its two dates, and late the day after", () => {
  const state = (values, date) => {
    const { state, due } = stateOf(readRegister(table("A", values), dayOf("2027-01-01")).secrets[0], dayOf(date));
    return [state, due && dateOf(due)];
  };
  assert.deepEqual(state({}, "2026-03-01"), ["good", "2026-04-01"]);
  assert.deepEqual(state({}, "2026-03-02"), ["due", "2026-04-01"]);
  assert.deepEqual(state({}, "2026-04-01"), ["due", "2026-04-01"]);
  assert.deepEqual(state({}, "2026-04-02"), ["late", "2026-04-01"]);
  assert.deepEqual(state({ expires_on: "2026-02-01" }, "2026-02-02"), ["late", "2026-02-01"]);
  assert.deepEqual(state({ every_days: 9 }, "2026-01-06"), ["good", "2026-01-10"]);
  assert.deepEqual(state({ every_days: 9 }, "2026-01-07"), ["due", "2026-01-10"]);
  assert.deepEqual(state({ notice_days: 60 }, "2026-01-31"), ["due", "2026-04-01"]);
  assert.deepEqual(state({ replaced_on: "unknown" }, "2026-01-01"), ["late", undefined]);
});

test("due prints what is due on a date, the first date first", (t) => {
  const world = newWorld(t);
  world.write("secrets.toml", table("SOON", { every_days: 100 }) + table("GOOD", { every_days: 300 }) + table("LATE", { every_days: 60 }) + table("NOBODY", { replaced_on: "unknown" }));
  assert.deepEqual(world.secrets("due", "--on", "2026-04-01").out.trim().split("\n"), [
    "late  NOBODY  last date unknown  the maintainer",
    "late  LATE  2026-03-02  the maintainer",
    "due   SOON  2026-04-11  the maintainer",
  ]);
  world.write("secrets.toml", table("GOOD"));
  assert.equal(world.secrets("due", "--on", "2026-01-02").out, "Nothing is due on 2026-01-02.\n");
});

test("a wrong use ends with 2 and says how to use it", (t) => {
  const world = newWorld(t);
  for (const args of [[], ["put"], ["toString"], ["due", "--on", "tomorrow"], ["check", "--value", "x"]]) {
    const { status, out } = world.secrets(...args);
    assert.equal(status, 2, args.join(" "));
    assert.match(out, /usage: bin\/secrets check/);
  }
});
