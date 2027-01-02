// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The budget of a model that runs with nobody there. The parts that start one use these words in one meaning:
//
//   run       the most that one run takes from the day and the month. It is taken whole before the run starts
//   headroom  the part of `run` that claude does not get. --max-budget-usd stops after the answer that passes it, so a run that may
//             take 1 dollar is told to stop before that
//   day       the most of a day, and `month` the most of a month. Both are of UTC
//
// A run whose cost nobody knows has taken its whole cap.

const isMoney = (value) => typeof value === "number" && Number.isFinite(value) && value > 0;
// Sums of dollars with no dust of binary fractions: 0.1 + 0.2 is 0.3 here.
export const dollars = (value) => Math.round(value * 1e6) / 1e6;

// Stops at caps that are no money, or that hold no run. `where` says to the person where they stand.
export function checkCaps(caps, where) {
  const names = ["run", "headroom", "day", ...("month" in caps ? ["month"] : [])];
  const wrong = names.filter((name) => !isMoney(caps[name]));
  if (wrong.length > 0) throw new Error(`${where}: ${wrong.join(", ")} must be dollars above 0`);
  if (caps.headroom >= caps.run) throw new Error(`${where}: a run of ${caps.run} dollars has ${caps.headroom} of headroom, so nothing is left for claude`);
  for (const period of names.slice(3).concat("day")) if (caps.run > caps[period]) throw new Error(`${where}: a run takes ${caps.run} dollars, and the ${period} has ${caps[period]}`);
}

// What --max-budget-usd gets.
export const stopOf = ({ run, headroom }) => dollars(run - headroom);

export const dayOf = (now) => new Date(now).toISOString().slice(0, 10);

// Why no run starts now, or null. `spent` is { day, month } in dollars, and a period that `caps` does not have is not asked.
export function fullPeriod(caps, spent) {
  const period = ["day", "month"].find((name) => name in caps && dollars(spent[name] + caps.run) > caps[name]);
  return period ? `${dollars(spent[period])} of ${caps[period]} dollars of the ${period} are taken, and a run takes ${caps.run}` : null;
}
