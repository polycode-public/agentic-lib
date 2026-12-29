// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Reads secrets.toml. It takes the small part of TOML that the file needs: tables, strings with no backslash, whole
// numbers, and lists of strings. A fault gives the line and never its text, because the text can be a value.

const DAY = 24 * 60 * 60 * 1000;
export const NOTICE_DAYS = 30;

const GITHUB = ["github-repository", "github-environment", "github-organization"];
export const HELD = [...GITHUB, "secrets-manager", "parameter-store", "other"];
const REQUIRED = ["opens", "held", "replaced_by", "every_days", "replaced_on"];
const NUMBERS = ["every_days", "notice_days"];
const KEYS = [...REQUIRED, "where", "expires_on", "notice_days", "page", "steps"];

export const isInGithub = ({ held }) => GITHUB.includes(held);

const STRING = '"[^"\\\\]*"';
const HEADER = new RegExp(`^\\[(?:([A-Za-z0-9_-]+)|"([^"\\\\]+)")\\]\\s*(?:#.*)?$`);
const ENTRY = /^([A-Za-z0-9_-]+)\s*=\s*(.*)$/;
const TEXT = new RegExp(`^(${STRING})\\s*(?:#.*)?$`);
const NUMBER = /^(\d+)\s*(?:#.*)?$/;
const LIST = new RegExp(`^\\[\\s*((?:${STRING}\\s*,\\s*)*(?:${STRING})?)\\s*\\]\\s*(?:#.*)?$`);
const strings = (text) => [...text.matchAll(new RegExp(STRING, "g"))].map(([quoted]) => quoted.slice(1, -1));

function valueOf(text) {
  if (TEXT.test(text)) return text.match(TEXT)[1].slice(1, -1);
  if (NUMBER.test(text)) return Number(text.match(NUMBER)[1]);
  if (LIST.test(text)) return strings(text.match(LIST)[1]);
  return undefined;
}

// Gives the tables as { name, line, ...keys }, and the faults of the text.
function parse(source) {
  const secrets = [];
  const faults = [];
  const fault = (line, text) => faults.push(`secrets.toml:${line}: ${text}`);
  const lines = source.split(/\r?\n/).map((text) => text.trim());
  let current;
  for (let index = 0; index < lines.length; index += 1) {
    const line = index + 1;
    let text = lines[index];
    if (text === "" || text.startsWith("#")) continue;
    const header = text.match(HEADER);
    if (header) {
      current = { name: header[1] ?? header[2], line };
      if (secrets.some(({ name }) => name === current.name)) fault(line, `there are two tables ${current.name}`);
      secrets.push(current);
      continue;
    }
    const entry = text.match(ENTRY);
    if (!entry) {
      fault(line, "this is neither a table nor a key with its value");
      continue;
    }
    // A list can stand on several lines, one string on each, with a comment on a line of its own.
    if (entry[2].startsWith("[")) {
      while (!LIST.test(entry[2]) && index + 1 < lines.length && /^(".*|\].*|#.*|)$/.test(lines[index + 1])) {
        index += 1;
        text = lines[index];
        if (!text.startsWith("#")) entry[2] += ` ${text}`;
      }
    }
    const value = valueOf(entry[2]);
    if (!current) fault(line, "a key stands before the first table");
    else if (!KEYS.includes(entry[1])) fault(line, `${current.name} has a key that the register does not know. The keys are ${KEYS.join(", ")}`);
    else if (Object.hasOwn(current, entry[1])) fault(line, `${current.name} has ${entry[1]} two times`);
    else if (value === undefined) fault(line, `${current.name}: ${entry[1]} is not a string, a whole number or a list of strings`);
    else current[entry[1]] = value;
  }
  return { secrets, faults };
}

// The day of a date YYYY-MM-DD as a count of days, or undefined when there is no such date.
export function dayOf(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  const time = Date.parse(`${date}T00:00:00Z`);
  return Number.isNaN(time) || dateOf(time / DAY) !== date ? undefined : time / DAY;
}
export const dateOf = (day) => new Date(day * DAY).toISOString().slice(0, 10);

const isText = (value) => typeof value === "string" && value.trim() !== "";

function shapeFaults(secret, today) {
  const { name, held, where, page, steps, replaced_on: replaced, expires_on: expires } = secret;
  const faults = REQUIRED.filter((key) => !Object.hasOwn(secret, key)).map((key) => `${key} is missing`);
  const wrong = (key, is, text) => Object.hasOwn(secret, key) && !is && faults.push(`${key} ${text}`);
  wrong("opens", isText(secret.opens), "must say what the secret opens");
  wrong("replaced_by", isText(secret.replaced_by), "must say who replaces it");
  wrong("held", HELD.includes(held), `must be one of ${HELD.join(", ")}`);
  for (const key of NUMBERS) wrong(key, Number.isInteger(secret[key]) && secret[key] > 0, "must be a whole number of days, 1 or more");
  wrong("replaced_on", replaced === "unknown" || dayOf(replaced) !== undefined, 'must be a date YYYY-MM-DD, or "unknown"');
  wrong("replaced_on", !(dayOf(replaced) > today), "is after today");
  wrong("expires_on", dayOf(expires) !== undefined, "must be a date YYYY-MM-DD");
  wrong("where", isText(where), "must name the place");
  wrong("page", typeof page === "string" && page.startsWith("https://"), "must be an address that starts with https://");
  wrong("steps", Array.isArray(steps) && steps.length > 0 && steps.every(isText), "must be a list of texts, and none is empty");
  if (HELD.includes(held) && held !== "github-repository" && where === undefined) faults.push(`where is missing: ${held} needs it`);
  if (page === undefined && steps === undefined) faults.push("steps or page is missing: say how a person replaces it");
  if (isInGithub(secret) && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) faults.push("the name is not one that GitHub takes");
  if (!/^[\w./-]+$/.test(name)) faults.push("the name has a character that is not a letter, a digit or one of _ . / -");
  return faults.map((text) => `secrets.toml:${secret.line}: ${name}: ${text}`);
}

// The secrets of the register, and its faults. `today` is a count of days.
export function readRegister(source, today) {
  const { secrets, faults } = parse(source);
  return { secrets, faults: [...faults, ...secrets.flatMap((secret) => shapeFaults(secret, today))] };
}

// When a secret is due, and its state on a day: "late", "due" (inside the notice) or "good". `due` is undefined when
// nobody knows the last date, and the secret is then late.
export function stateOf(secret, day) {
  const { every_days: every, notice_days: notice = Math.min(NOTICE_DAYS, Math.floor(every / 3)) } = secret;
  if (secret.replaced_on === "unknown") return { state: "late" };
  const due = Math.min(dayOf(secret.replaced_on) + every, dayOf(secret.expires_on) ?? Infinity);
  if (day > due) return { state: "late", due };
  return { state: day >= due - notice ? "due" : "good", due };
}
