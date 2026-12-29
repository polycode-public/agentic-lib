// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The files of measured rows. A row is one line of JSON, and a measure in it is { value } or { unknown: cause }.

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const known = (value) => (value === null || value === undefined ? { unknown: "no source gave a value" } : { value });
export const unknown = (cause) => ({ unknown: cause });

// The measure that `read` gives, or unknown with the cause of its failure.
export async function measured(read) {
  try {
    return known(await read());
  } catch (error) {
    return unknown(error.message);
  }
}

export const rowsOf = (file) =>
  existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];

// Writes the whole file again, by way of a second file, so that a reader never sees a part of it.
function rewrite(file, rows) {
  writeFileSync(`${file}.${process.pid}`, rows.map((row) => `${JSON.stringify(row)}\n`).join(""));
  renameSync(`${file}.${process.pid}`, file);
}

// The one change that a row in a file takes: one field that the row has gets a value that no program can read.
export function setField(file, date, name, value) {
  const rows = rowsOf(file);
  const row = rows.find((other) => other.date === date);
  if (!row) throw new Error(`there is no row of ${date}`);
  if (!Object.hasOwn(row.measures, name)) throw new Error(`the row of ${date} has no field ${name}`);
  if (value === null || value === undefined) throw new Error("there is no value");
  row.measures[name] = { value, by: "field" };
  rewrite(file, rows);
}

// Adds a row at the end. A row that has the same key stays as it is, unless `replace` is true. A field that
// `setField` set stays in a row that is written again.
export function writeRow(file, row, { key, replace = false }) {
  const rows = rowsOf(file);
  const index = rows.findIndex((other) => other[key] === row[key]);
  if (index >= 0 && !replace) return "kept";
  mkdirSync(dirname(file), { recursive: true });
  if (index < 0) {
    appendFileSync(file, `${JSON.stringify(row)}\n`);
    return "added";
  }
  const set = Object.entries(rows[index].measures ?? {}).filter(([, measure]) => measure.by === "field");
  rows[index] = set.length ? { ...row, measures: { ...row.measures, ...Object.fromEntries(set) } } : row;
  rewrite(file, rows);
  return "replaced";
}
