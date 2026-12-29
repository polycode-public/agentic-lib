// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Reads the limits of the measures and the rows, and answers the findings: a measure that is past its limit in the
// two newest rows that have a value of it.

import { readFileSync } from "node:fs";

const REQUIRED = ["name", "measure", "rows", "limit", "direction", "unit", "title", "do", "shows"];
const OPTIONAL = ["of", "only", "droppedUntil", "reason"];
const CHOICES = { rows: ["daily", "wave-sets"], direction: ["over", "under"], only: ["running-set"] };
const HOUR = 3600000;

// Tables of strings, numbers and dates, which is all that the file holds.
export function parseLimits(text, file = "measures/limits.toml") {
  const limits = [];
  let current;
  for (const [index, line] of text.split("\n").entries()) {
    const own = line.trim();
    if (own === "" || own.startsWith("#")) continue;
    const table = own.match(/^\[([a-z0-9-]+)\]$/);
    const [, key, string, date, number] = own.match(/^([A-Za-z]+) = (?:"([^"\\]*)"|(\d{4}-\d{2}-\d{2})|(\d+(?:\.\d+)?))$/) ?? [];
    if (table) limits.push((current = { id: table[1] }));
    else if (key && current && [...REQUIRED, ...OPTIONAL].includes(key)) current[key] = number === undefined ? (string ?? date) : Number(number);
    else throw new Error(`${file}:${index + 1} is neither a table nor a value of a limit: ${own}`);
  }
  for (const limit of limits) {
    const wrong = (what) => new Error(`${file}: [${limit.id}] ${what}`);
    for (const key of REQUIRED) if (limit[key] === undefined) throw wrong(`has no ${key}`);
    for (const [key, choices] of Object.entries(CHOICES)) if (limit[key] !== undefined && !choices.includes(limit[key])) throw wrong(`${key} is one of ${choices.join(", ")}`);
    if (typeof limit.limit !== "number") throw wrong("limit is a number");
    if (limit.droppedUntil !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(limit.droppedUntil)) throw wrong("droppedUntil is a date");
    if (limit.droppedUntil !== undefined && !limit.reason) throw wrong("droppedUntil has no reason");
  }
  return limits;
}

export const readLimits = (file) => parseLimits(readFileSync(file, "utf8"), file);

const termsOf = (path) => path.split(" + ");
const pathsOf = ({ measure, of }) => [...termsOf(measure), ...(of ? termsOf(of) : [])];

// The repositories that `*` stands for, or one null for a limit that is not of each repository.
function subjectsOf(limit, rows) {
  if (!pathsOf(limit).some((path) => path.includes("*"))) return [null];
  return [...new Set(rows.flatMap((row) => Object.keys(row.repositories ?? {})))];
}

// One field of one row: its number, or `unknown` when the row says that the measure is not known, or neither when
// the row has no such number.
function fieldOf(row, path, repository) {
  const parts = path.split(".").map((part) => (part === "*" ? repository : part));
  const depth = parts[0] === "repositories" ? 3 : 2;
  const cell = parts.slice(0, depth).reduce((value, part) => value?.[part], row);
  if (!cell) return {};
  if (!("value" in cell)) return { unknown: true };
  return { found: parts.slice(depth).reduce((value, part) => value?.[part], cell.value) };
}

function sumOf(row, path, repository) {
  const fields = termsOf(path).map((term) => fieldOf(row, term, repository));
  if (fields.some(({ unknown }) => unknown)) return { unknown: true };
  if (fields.some(({ found }) => typeof found !== "number")) return {};
  return { number: fields.reduce((sum, { found }) => sum + found, 0) };
}

function valueOf(row, limit, repository) {
  const top = sumOf(row, limit.measure, repository);
  if (!limit.of || top.number === undefined) return top;
  const bottom = sumOf(row, limit.of, repository);
  // A share of no runs has no value: it is not a pass.
  if (!bottom.number) return { unknown: bottom.unknown };
  return { number: top.number / bottom.number };
}

// Whether a wave set ran on a day. No field of a daily row says it, so it comes from the rows of the sets: a set runs
// from its start to prod, and a set that was not on prod when it was read still ran at the time of the read.
export function setRanOn(day, sets) {
  const from = Date.parse(`${day}T00:00:00Z`);
  return sets.some(({ readAt, measures = {} }) => {
    const start = Date.parse(measures.startedAt?.value);
    const hours = measures.hoursToProd?.value;
    const end = hours === undefined ? Date.parse(readAt) : start + hours * HOUR;
    return start < from + 24 * HOUR && end > from;
  });
}

const timeOf = (row) => row.date ?? row.measures?.startedAt?.value ?? row.readAt;

// The two newest values of one series, newest last, with the rows that were passed over because the value is unknown.
// A day with no running set is passed over too, and it does not end the series.
function lastTwo(limit, rows, repository, sets) {
  const values = [];
  const skipped = [];
  for (const row of [...rows].sort((a, b) => timeOf(b).localeCompare(timeOf(a)))) {
    if (limit.only === "running-set" && !setRanOn(row.date, sets)) continue;
    const { number, unknown } = valueOf(row, limit, repository);
    const date = timeOf(row).slice(0, 10);
    const at = row.set ? { set: row.set, date } : { date };
    if (unknown) skipped.unshift(at);
    if (number !== undefined) values.unshift({ ...at, value: number });
    if (values.length === 2) return { values, skipped };
  }
  return null;
}

const isPast = ({ direction, limit }, value) => (direction === "over" ? value > limit : value < limit);

// `daily` and `waveSets` are lists of rows, or null when the file was not read. A limit that needs such a file is in
// `unjudged`, because no finding is not the same as not read.
export function findings(limits, { daily, waveSets }, now) {
  const today = now.toISOString().slice(0, 10);
  const list = [];
  const dropped = [];
  const unjudged = [];
  for (const limit of limits) {
    const rows = limit.rows === "daily" ? daily : waveSets;
    if (!rows || (limit.only === "running-set" && !waveSets)) {
      unjudged.push({ id: limit.id, name: limit.name });
      continue;
    }
    const subjects = subjectsOf(limit, rows).flatMap((repository) => {
      const series = lastTwo(limit, rows, repository, waveSets ?? []);
      return series && series.values.every(({ value }) => isPast(limit, value)) ? [{ repository, ...series }] : [];
    });
    if (subjects.length === 0) continue;
    const { id, name, unit, direction, title, shows, droppedUntil, reason } = limit;
    if (droppedUntil > today) dropped.push({ id, name, until: droppedUntil, reason });
    else list.push({ id, name, unit, direction, limit: limit.limit, title, do: limit.do, shows, subjects });
  }
  return { list, dropped, unjudged };
}

// The paths of the limits that no row has: a measure or a field that has another name now would never give a finding.
export function fieldsNotFound(limits, { daily, waveSets }) {
  return limits.flatMap((limit) => {
    const rows = (limit.rows === "daily" ? daily : waveSets) ?? [];
    const repositories = subjectsOf(limit, rows);
    return pathsOf(limit)
      .filter((path) => !rows.some((row) => repositories.some((repository) => fieldOf(row, path, repository).found !== undefined)))
      .map((path) => `[${limit.id}] ${path}`);
  });
}
