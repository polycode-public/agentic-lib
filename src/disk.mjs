// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Reads and writes the files of the target repository.

import { createHash } from "node:crypto";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";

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
    throw error;
  }
  if (stat === undefined) return { absent: true };
  if (!stat.isFile()) return { blocked: "it is a folder or a link, and a file must be there" };
  const bytes = readFileSync(file);
  return { bytes, sha256: sha256(bytes), executable: isExecutable(stat) };
}

function removeEmptyFolders(target, path) {
  for (let folder = dirname(path); folder !== "."; folder = dirname(folder)) {
    if (readdirSync(join(target, folder)).length > 0) return;
    rmdirSync(join(target, folder));
  }
}

// A write is { path, action, bytes, executable }. The action "delete" has no bytes. A write that gives no `executable`
// keeps the mode of the file.
export function applyWrites(target, writes) {
  for (const { path, action, bytes, executable } of writes) {
    const file = join(target, path);
    if (action === "delete") {
      unlinkSync(file);
      removeEmptyFolders(target, path);
      continue;
    }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    if (executable !== undefined) chmodSync(file, executable ? 0o755 : 0o644);
  }
}
