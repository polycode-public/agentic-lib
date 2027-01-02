// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The one meaning of a budget, for each part that starts a model with nobody there.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkCaps, dayOf, fullPeriod, stopOf } from "../../lib/agent/budget.mjs";

const CAPS = { run: 1, headroom: 0.4, day: 5, month: 50 };

test("caps that are no money, or that hold no run, are refused with their name", () => {
  checkCaps(CAPS, "here");
  checkCaps({ run: 1, headroom: 0.4, day: 1 }, "here");
  for (const [change, problem] of [[{ run: 0 }, /run must be dollars/], [{ day: NaN }, /day must be/], [{ month: "50" }, /month must be/], [{ headroom: undefined }, /headroom must be/], [{ headroom: 1 }, /nothing is left for claude/], [{ day: 0.5 }, /the day has 0\.5/], [{ month: 0.5 }, /the month has 0\.5/]]) assert.throws(() => checkCaps({ ...CAPS, ...change }, "here"), problem);
});

test("claude is told to stop before the cap of a run", () => assert.equal(stopOf(CAPS), 0.6));

test("a run starts when its whole cap fits in the day and in the month", () => {
  assert.equal(fullPeriod(CAPS, { day: 4, month: 49 }), null);
  // 0.1 three times is a little more than 0.3 in binary fractions.
  assert.equal(fullPeriod({ run: 0.1, day: 0.3 }, { day: 0.1 + 0.1 }), null);
  assert.match(fullPeriod(CAPS, { day: 4.01, month: 10 }), /4\.01 of 5 dollars of the day/);
  assert.match(fullPeriod(CAPS, { day: 0, month: 49.5 }), /49\.5 of 50 dollars of the month/);
});

test("a day is of UTC", () => assert.equal(dayOf(Date.parse("2030-01-31T23:59:59-02:00")), "2030-02-01"));
