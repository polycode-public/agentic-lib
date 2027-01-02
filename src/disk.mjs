// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Reads and writes the files of the target repository.

import { createHash } from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { Refusal } from "./refusal.mjs";

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const isExecutable = (stat) => (stat.mode & 0o100) !== 0;

const statOf = (file) => {
  try {
    return lstatSync(file);
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
};

// The nearest folder above a path that exists must be a folder, and it must be inside the target.
function whyBlocked(target, path) {
  let folder = dirname(join(target, path));
  while (statOf(folder) === undefined) folder = dirname(folder);
  const real = realpathSync(folder);
  if (relative(realpathSync(target), real).split(sep)[0] === "..")
    return "its folder is a link that leads outside the repository";
  return lstatSync(real).isDirectory()
    ? undefined
    : `${relative(target, folder)} is a file, and a folder must be there`;
}

// The state of one path: absent, a file with its bytes, or blocked with the reason.
export function readState(target, path) {
  const file = join(target, path);
  let stat;
  try {
    const blocked = whyBlocked(target, path);
    if (blocked) return { blocked };
    stat = statOf(file);
  } catch (error) {
    if (error.code === "ENOTDIR") return { blocked: "a folder above it is a file" };
    if (error.code === "ENOENT") return { blocked: "a folder above it is a broken link" };
    if (error.code === "EACCES") return { blocked: "a folder above it cannot be read" };
    throw error;
  }
  if (stat === undefined) return { absent: true };
  if (!stat.isFile()) return { blocked: "it is a folder or a link, and a file must be there" };
  let bytes;
  try {
    bytes = readFileSync(file);
  } catch (error) {
    return { blocked: `it cannot be read (${error.code})` };
  }
  return { bytes, sha256: sha256(bytes), executable: isExecutable(stat) };
}

// Takes the folders above a path away while they are empty. A link to a folder is not a folder of ours.
function removeEmptyFolders(target, path) {
  for (let folder = dirname(path); folder !== "."; folder = dirname(folder)) {
    const place = join(target, folder);
    if (!lstatSync(place).isDirectory() || readdirSync(place).length > 0) return;
    rmdirSync(place);
  }
}

const canDo = (file, mode) => {
  try {
    accessSync(file, mode);
    return true;
  } catch {
    return false;
  }
};

// Why a path cannot change, if it cannot: a new text needs the right to write in the folder, because it comes there as a new
// file, and a file that is read-only is so for a reason.
function whyFixed(target, path) {
  const file = join(target, path);
  if (statOf(file) && !canDo(file, constants.W_OK)) return "it is read-only for you";
  let folder = dirname(file);
  while (statOf(folder) === undefined) folder = dirname(folder);
  return canDo(folder, constants.W_OK | constants.X_OK) ? undefined : "its folder is read-only for you";
}

// A new text is a new file that takes the place of the old one in one step, so a run that breaks off leaves the old text or
// the new one.
function put(file, bytes, mode) {
  const fresh = `${file}.agentic-lib-new`;
  try {
    writeFileSync(fresh, bytes);
    if (mode !== undefined) chmodSync(fresh, mode);
    renameSync(fresh, file);
  } catch (error) {
    rmSync(fresh, { force: true });
    throw error;
  }
}

function apply(target, { path, action, bytes, executable }) {
  const file = join(target, path);
  const old = statOf(file);
  if (action === "delete") {
    unlinkSync(file);
    removeEmptyFolders(target, path);
    return;
  }
  mkdirSync(dirname(file), { recursive: true });
  if (executable !== undefined) put(file, bytes, executable ? 0o755 : 0o644);
  else put(file, bytes, old && old.mode & 0o777);
}

// A write is { path, action, bytes, executable }. The action "delete" has no bytes. A write that gives no `executable`
// keeps the mode of the file. When one of them fails, those before it are taken back, and a refusal says so.
export function applyWrites(target, writes) {
  const fixed = writes.flatMap(({ path }) => {
    const why = whyFixed(target, path);
    return why ? [`${path}: ${why}`] : [];
  });
  if (fixed.length > 0) throw new Refusal("Nothing is written: a path cannot change.", fixed);
  const before = [];
  for (const write of writes) {
    const file = join(target, write.path);
    const stat = statOf(file);
    before.unshift({
      path: write.path,
      isNew: stat === undefined,
      bytes: stat?.isFile() && readFileSync(file),
      mode: stat && stat.mode & 0o777,
    });
    try {
      apply(target, write);
    } catch (error) {
      for (const { path, isNew, bytes, mode } of before) {
        if (bytes) {
          mkdirSync(dirname(join(target, path)), { recursive: true });
          put(join(target, path), bytes, mode);
        } else if (isNew && statOf(join(target, path))) apply(target, { path, action: "delete" });
      }
      throw new Refusal("Nothing is written: a write failed, and those before it are taken back.", [
        `${write.path}: ${error.message}`,
      ]);
    }
  }
}
