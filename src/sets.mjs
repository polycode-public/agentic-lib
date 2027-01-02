// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// A set is a named group of files that the command lays: the kit (kit/ with kit/kit.toml), or one part
// (parts/<name>/files/ with parts/<name>/part.toml). src/README.md describes the two TOML files.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { parse } from "smol-toml";
import { isExecutable } from "./disk.mjs";
import { MERGES } from "./merge/index.mjs";
import { ROOT } from "./package.mjs";
import { Refusal } from "./refusal.mjs";

export const KIT = "kit";
export const PARTS = join(ROOT, "parts");

// The keys of the two files. A key that is not here is an error, so that a wrong spelling cannot pass.
const LAY_KEYS = ["once", "verbatim", "merge", "rename", "from"];
const KIT_KEYS = [...LAY_KEYS, "leave"];
const PART_KEYS = [...LAY_KEYS, "summary", "suits", "proof", "requires", "needs", "examples"];
const NEED_KEYS = ["accounts", "secrets", "tools", "cost", "person"];
const TEXTS = ["summary", "proof", "cost"];

// npm leaves these names out of a package, and a .gitignore in a folder of this repository acts on that folder.
const UNSAFE = [".gitignore", ".npmignore", ".npmrc"];

const defect = (where, message) => new Refusal(`Defect in the package, ${where}: ${message}`);

// Every file under a folder, as paths with "/". A path of one file gives that file, with the empty path.
function filesUnder(folder) {
  if (statSync(folder).isFile()) return [""];
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== ".DS_Store")
    .map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1))
    .map((path) => path.replaceAll("\\", "/"))
    .sort();
}

const isLeft = (path, leave) => leave.some((entry) => (entry.endsWith("/") ? path.startsWith(entry) : path === entry));

function refuseUnknown(where, table, keys) {
  const unknown = Object.keys(table).filter((key) => !keys.includes(key));
  if (unknown.length > 0) throw defect(where, `unknown keys ${unknown.join(", ")}`);
}

function readDeclaration(file, keys) {
  const where = file.slice(ROOT.length + 1);
  let declared;
  try {
    declared = parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw defect(where, error.message);
  }
  refuseUnknown(where, declared, keys);
  for (const [path, by] of Object.entries(declared.merge ?? {})) {
    if (!Object.hasOwn(MERGES, by))
      throw defect(where, `${path} has no merge "${by}". Use ${Object.keys(MERGES).join(" or ")}.`);
  }
  return declared;
}

// The files of a set as [path in the target, source file]: those of its folder, then those of [from].
function sourcesOf(folder, { leave = [], rename = {}, from = {} }, where) {
  const renames = new Map(Object.entries(rename));
  const own = existsSync(folder) ? filesUnder(folder).filter((path) => !isLeft(path, leave)) : [];
  const unsafe = own.find((path) => UNSAFE.includes(basename(path)));
  if (unsafe) throw defect(where, `${unsafe} does not reach npm. Give it a name with no dot, and a line in [rename].`);
  const lost = [...renames.keys()].find((path) => !own.includes(path));
  if (lost) throw defect(where, `[rename] names ${lost}, and has no file for it`);
  const elsewhere = Object.entries(from).flatMap(([path, source]) => {
    if (!existsSync(join(ROOT, source))) throw defect(where, `${source} does not exist`);
    return filesUnder(join(ROOT, source)).map((below) => [join(path, below), join(ROOT, source, below)]);
  });
  return [...own.map((path) => [renames.get(path) ?? path, join(folder, path)]), ...elsewhere];
}

function readSet(name, folder, declared, where) {
  const { once = [], verbatim = [], merge = {} } = declared;
  const files = new Map();
  for (const [path, source] of sourcesOf(folder, declared, where)) {
    if (files.has(path)) throw defect(where, `two files go to ${path}`);
    const executable = isExecutable(statSync(source));
    files.set(path, {
      path,
      source,
      set: name,
      once: once.includes(path),
      verbatim: verbatim.includes(path),
      executable,
    });
  }
  const lost = [...once, ...verbatim].find((path) => !files.has(path));
  if (lost) throw defect(where, `it names ${lost}, and has no file for it`);
  return { name, merge, files };
}

export function readKit() {
  const folder = join(ROOT, "kit");
  const declared = readDeclaration(join(folder, "kit.toml"), KIT_KEYS);
  return readSet(KIT, folder, { ...declared, leave: ["kit.toml", ...(declared.leave ?? [])] }, "kit/kit.toml");
}

export const partNames = () =>
  (existsSync(PARTS) ? readdirSync(PARTS) : []).filter((name) => existsSync(join(PARTS, name, "part.toml"))).sort();

// What a session reads to choose a part. A key that is absent stays absent here: tests/parts.test.js names it.
function readChoice({ summary, suits = [], proof, requires = [], needs = {}, examples = [], once = [] }, where) {
  refuseUnknown(`${where} [needs]`, needs, NEED_KEYS);
  const isText = (value) => typeof value === "string" && value.trim() !== "";
  for (const [key, value] of Object.entries({ summary, suits, proof, requires, examples, ...needs })) {
    if (value === undefined || (TEXTS.includes(key) ? isText(value) : Array.isArray(value) && value.every(isText)))
      continue;
    throw defect(where, `${key} must be ${TEXTS.includes(key) ? "a text" : "a list of texts"}, and none is empty`);
  }
  // `update` lays a file again when it is gone, but for a `once` file.
  const kept = examples.find((path) => !once.includes(path));
  if (kept) throw defect(where, `the example ${kept} is not in \`once\``);
  return { summary, suits, proof, requires, needs, examples };
}

export function readPart(name) {
  if (!partNames().includes(name))
    throw new Refusal(`There is no part "${name}". The parts are: ${partNames().join(", ") || "none"}.`);
  const where = `parts/${name}/part.toml`;
  const declared = readDeclaration(join(PARTS, name, "part.toml"), PART_KEYS);
  return { ...readSet(name, join(PARTS, name, "files"), declared, where), ...readChoice(declared, where) };
}

function mergesOf(sets) {
  const merges = new Map();
  for (const { merge, name } of sets) {
    for (const [path, by] of Object.entries(merge)) {
      if ((merges.get(path) ?? by) !== by) throw defect(name, `${path} has two ways to merge`);
      merges.set(path, by);
    }
  }
  return merges;
}

// The sets as one: a map from each path to the files that go to it, and how. A path of a [merge] table takes one
// fragment from each set. Two sets cannot have one other path, but for a `once` file, where the first set wins.
export function combine(sets) {
  const merges = mergesOf(sets);
  const entries = new Map();
  for (const file of sets.flatMap(({ files }) => [...files.values()])) {
    const { path } = file;
    const before = entries.get(path);
    if (merges.has(path)) {
      const fragments = [...(before?.fragments ?? []), file];
      entries.set(path, { path, kind: "merge", by: merges.get(path), fragments });
    } else if (!before) entries.set(path, { ...file, kind: file.once ? "once" : "whole" });
    else if (before.kind !== "once" || !file.once) throw defect(file.set, `${path} is also in ${before.set}`);
  }
  return entries;
}
