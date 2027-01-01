// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Copies the files of the site to its bucket: what changed, and no more.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, relative, sep } from "node:path";
import { promisify } from "node:util";

const TYPES = {
  ".avif": "image/avif",
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".mjs": "text/javascript; charset=utf-8",
  ".mp4": "video/mp4",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".xml": "application/xml",
};
const DAY = 24 * 3600 * 1000;
// A page that a person has open asks for the hashed files of its own version, so they stay for a time after the version that had
// them. S3 knows when a file came, and not when it was last in use. So an empty object with this start and the name of the file
// says that: it is written by the first deploy that does not have the file.
const KEEP_DAYS = 30;
const RETIRED = ".retired/";
const VERSION = "version.txt";

export const typeOf = (name) => TYPES[extname(name).toLowerCase()] ?? "application/octet-stream";
export const cacheOf = (name, { hashed }) => (hashed.test(name) ? "public, max-age=31536000, immutable" : "public, max-age=0, must-revalidate");

// Each file of a folder: { key, path, md5 }. A file whose name starts with a dot is not for the public.
export function filesOf(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map(({ parentPath, name }) => join(parentPath, name))
    .map((path) => ({ path, key: relative(folder, path).split(sep).join("/") }))
    .filter(({ key }) => !key.split("/").some((word) => word.startsWith(".") && word !== ".well-known"))
    .map((file) => ({ ...file, md5: createHash("md5").update(readFileSync(file.path)).digest("hex") }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

// What to write, what to mark as retired and what to delete. The hashed files come first and the pages after them,
// so no page names a file that is not there. version.txt is the last one of all, so it never names a version that is not whole.
export function planOf(files, live, settings, now = Date.now()) {
  const there = new Map(live.map((object) => [object.Key, object]));
  const order = ({ key }) => (key === VERSION ? 3 : settings.hashed.test(key) ? 0 : key.endsWith(".html") ? 2 : 1);
  const write = files.filter(({ key, md5 }) => there.get(key)?.ETag.replaceAll('"', "") !== md5).sort((a, b) => order(a) - order(b));
  const wanted = new Set(files.map(({ key }) => key));
  const gone = live.map(({ Key }) => Key).filter((key) => !key.startsWith(RETIRED) && !wanted.has(key));
  const retired = gone.filter((key) => settings.hashed.test(key));
  const since = (key) => there.get(RETIRED + key)?.LastModified;
  const remove = gone.filter((key) => !retired.includes(key) || now - Date.parse(since(key)) > KEEP_DAYS * DAY);
  const mark = retired.filter((key) => !since(key)).map((key) => RETIRED + key);
  // A mark goes with its file, and when a version has the file again.
  const unmark = [...there.keys()].filter((key) => key.startsWith(RETIRED) && (!retired.includes(key.slice(RETIRED.length)) || remove.includes(key.slice(RETIRED.length))));
  return { write, mark, remove, unmark, order };
}

const s3Of = ({ env, region, bucket }) => async (command, ...words) => {
  const { stdout } = await promisify(execFile)("aws", ["s3api", command, "--bucket", bucket, ...words, "--region", region, "--output", "json"], { env, maxBuffer: 2 ** 28 });
  return stdout.trim() ? JSON.parse(stdout) : {};
};

async function each(list, work, atOnce = 8) {
  const left = [...list];
  await Promise.all(Array.from({ length: atOnce }, async () => { while (left.length > 0) await work(left.shift()); }));
}

// `version` is the commit that goes live. The address gives it at /version.txt, unless the site has a file of that name.
export async function copyFiles({ root, settings, version, ...target }) {
  const work = mkdtempSync(join(tmpdir(), "site-version-"));
  try {
    const own = filesOf(join(root, settings.files));
    if (!version || own.some(({ key }) => key === VERSION)) return await copy(own, settings, target);
    writeFileSync(join(work, VERSION), `${version}\n`);
    return await copy([...own, ...filesOf(work)], settings, target);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

async function copy(files, settings, target) {
  const s3 = s3Of(target);
  for (const needed of ["index.html", "404.html"]) if (!files.some(({ key }) => key === needed)) throw new Error(`${settings.files} has no ${needed}, so nothing was copied`);
  const { Contents = [] } = await s3("list-objects-v2");
  const { write, mark, remove, unmark, order } = planOf(files, Contents, settings);
  for (const step of [0, 1, 2, 3])
    await each(write.filter((file) => order(file) === step), ({ key, path }) => s3("put-object", "--key", key, "--body", path, "--content-type", typeOf(key), "--cache-control", cacheOf(key, settings)));
  await each(mark, (key) => s3("put-object", "--key", key));
  // The file goes before its mark, so a run that stops between them leaves no file that starts its time again.
  await each(remove, (key) => s3("delete-object", "--key", key));
  await each(unmark, (key) => s3("delete-object", "--key", key));
  return `${write.length} of ${files.length} files copied, ${remove.length} deleted`;
}

export async function emptyBucket(target) {
  const s3 = s3Of(target);
  const { Contents = [] } = await s3("list-objects-v2");
  await each(Contents, ({ Key }) => s3("delete-object", "--key", Key));
  return `${Contents.length} files deleted`;
}
