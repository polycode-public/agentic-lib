// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The switch and the caps of the headless runs. They are variables of the repository, in dollars. Several repositories can share one
// limit of a month: the variable HEADLESS_SHARES of their organisation has the limit and the share of each, and each one reads its own.

import { checkCaps } from "../agent/budget.mjs";

export const SWITCH = "HEADLESS";
export const CAPS = { run: "HEADLESS_USD_RUN", day: "HEADLESS_USD_DAY", month: "HEADLESS_USD_MONTH" };
export const SHARES = "HEADLESS_SHARES";
export const DAILY = "HEADLESS_DAILY";
export const ACCEPTED = "HEADLESS_LEDGER";
export const ROLE = "AWS_HEADLESS_ROLE_ARN";
export const SECRET = "ANTHROPIC_API_KEY";

// Provisional: nobody has measured yet what a real task costs. So no run takes them by itself, and a person sets each one.
export const PROVISIONAL = { run: 1, day: 5, month: 50 };
const words = (caps) => Object.entries(caps).map(([name, value]) => `--${name} ${value}`).join(" ");
export const ON = `bin/headless on ${words(PROVISIONAL)}`;

const moneyOf = (text) => (/^\d+(\.\d+)?$/.test(text ?? "") ? Number(text) : NaN);

// The share of this repository, or null when no limit is shared. `shares` is {"limit": 50, "shares": {"<name>": 20}}.
function shareOf(text, repository) {
  if (!text) return null;
  const name = repository.split("/")[1];
  let limit, shares;
  try {
    ({ limit, shares } = JSON.parse(text));
  } catch {
    throw new Error(`${SHARES} is no JSON`);
  }
  const all = Object.values(shares ?? {});
  if (![limit, ...all].every((value) => typeof value === "number" && value > 0)) throw new Error(`${SHARES} must be {"limit": <dollars>, "shares": {"<repository>": <dollars>}}`);
  const sum = all.reduce((total, share) => total + share, 0);
  if (sum > limit) throw new Error(`${SHARES}: the shares are ${sum} dollars, and the limit is ${limit}`);
  if (!Object.hasOwn(shares, name)) throw new Error(`${SHARES} has no share for ${name}`);
  return shares[name];
}

// { run, headroom, day, month } from the variables. Stops with everything that is missing: the switch and the caps.
export function readCaps({ variables, settings, repository }) {
  const unset = Object.values(CAPS).filter((name) => !variables[name]);
  const isOn = variables[SWITCH] === "on";
  if (!isOn || unset.length > 0) {
    const caps = unset.length > 0 ? `not set: ${unset.join(", ")}` : "set";
    throw new Error(`no run starts. The switch, the repository variable ${SWITCH}, is ${isOn ? "on" : "not on"}. The three caps are ${caps}. A person sets both: ${ON} (these caps are provisional)`);
  }
  const caps = Object.fromEntries(Object.entries(CAPS).map(([name, variable]) => [name, moneyOf(variables[variable])]));
  const share = shareOf(variables[SHARES], repository);
  const all = { ...caps, headroom: settings.headroom, month: share === null ? caps.month : Math.min(caps.month, share) };
  checkCaps(all, "the caps of the headless runs");
  return all;
}
