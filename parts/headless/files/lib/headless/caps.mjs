// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The switch and the caps of the headless runs. They are variables of the repository, in dollars. Several repositories can share one
// limit of a month: the variable HEADLESS_SHARES of their organisation has the limit and the share of each, and each one reads its own.

import { checkCaps, dollars } from "../agent/budget.mjs";

export const SWITCH = "HEADLESS";
export const CAPS = { run: "HEADLESS_USD_RUN", day: "HEADLESS_USD_DAY", month: "HEADLESS_USD_MONTH" };
export const SHARES = "HEADLESS_SHARES";
export const DAILY = "HEADLESS_DAILY";
export const ACCEPTED = "HEADLESS_LEDGER";
export const FOR = "HEADLESS_FOR";
export const ROLE = "AWS_HEADLESS_ROLE_ARN";
export const SECRET = "ANTHROPIC_API_KEY";

// Provisional: nobody has measured yet what a real task costs. So no run takes them by itself, and a person sets each one.
export const PROVISIONAL = { run: 1, day: 5, month: 50 };
const words = (caps) => Object.entries(caps).map(([name, value]) => `--${name} ${value}`).join(" ");
export const ON = `bin/headless on ${words(PROVISIONAL)}`;

const SWITCH_ON = "bin/headless on, which keeps the caps that are set";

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
  if (all.length === 0 || ![limit, ...all].every((value) => typeof value === "number" && value > 0)) throw new Error(`${SHARES} must be {"limit": <dollars>, "shares": {"<repository>": <dollars>}}`);
  const sum = dollars(all.reduce((total, share) => total + share, 0));
  if (sum > limit) throw new Error(`${SHARES}: the shares are ${sum} dollars, and the limit is ${limit}`);
  if (!Object.hasOwn(shares, name)) throw new Error(`${SHARES} has no share for ${name}`);
  return shares[name];
}

// For whom a person switched the runs on: the number of the owner of the repository, and whether a limit is shared. A repository that gets
// another owner takes its schedule, its caps and its key along, and it loses the variables of the organisation before, such as the shares.
export const forOf = (owner, variables) => `${owner}${variables[SHARES] ? " shared" : ""}`;

// Stops when it was switched on for another owner, and when the shared limit of then is gone. A share that comes later only takes away.
export function checkFor(owner, variables) {
  const [before, shared] = (variables[FOR] ?? "").split(" ");
  const again = `Then a person switches it on again: ${SWITCH_ON}`;
  if (before !== String(owner)) throw new Error(`no run starts. ${before ? "The repository had another owner when a person switched it on" : "Nobody switched it on by bin/headless on"}. Look at the caps, at ${DAILY} and whose key it is. ${again}`);
  if (shared && !variables[SHARES]) throw new Error(`no run starts. A limit was shared when a person switched it on, and this repository does not see ${SHARES} now. The owner of the organisation lets it see the variable. Or when nothing is shared any more: ${SWITCH_ON}`);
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
  try {
    checkCaps(all, "the caps of the headless runs");
  } catch (error) {
    const set = Object.values(CAPS).map((name) => `${name} is ${JSON.stringify(variables[name])}`).join(", ");
    throw new Error(`no run starts. ${error.message}. ${set}${share === null ? "" : `, and the share of the month is ${share}`}. A cap is a number such as 5 or 0.5. The headroom is in headless/settings.mjs. A person sets the three caps: ${ON} (these are provisional)`, { cause: error });
  }
  return all;
}
