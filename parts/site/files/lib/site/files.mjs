// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Copies the files of the site to its bucket: what changed, and no more.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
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
// A page that a person has open asks for the hashed files of its own version, so they stay for a time.
const KEEP_DAYS = 30;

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

// What to write and what to delete. The hashed files come first and the pages last, so no page names a file that is not there.
export function planOf(files, live, settings, now = Date.now()) {
  const there = new Map(live.map((object) => [object.Key, object]));
  const order = ({ key }) => (settings.hashed.test(key) ? 0 : key.endsWith(".html") ? 2 : 1);
  const write = files.filter(({ key, md5 }) => there.get(key)?.ETag.replaceAll('"', "") !== md5).sort((a, b) => order(a) - order(b));
  const wanted = new Set(files.map(({ key }) => key));
  const remove = live.filter(({ Key, LastModified }) => !wanted.has(Key) && (!settings.hashed.test(Key) || now - Date.parse(LastModified) > KEEP_DAYS * DAY)).map(({ Key }) => Key);
  return { write, remove, order };
}

const s3Of = ({ env, region, bucket }) => async (command, ...words) => {
  const { stdout } = await promisify(execFile)("aws", ["s3api", command, "--bucket", bucket, ...words, "--region", region, "--output", "json"], { env, maxBuffer: 2 ** 28 });
  return stdout.trim() ? JSON.parse(stdout) : {};
};

async function each(list, work, atOnce = 8) {
  const left = [...list];
  await Promise.all(Array.from({ length: atOnce }, async () => { while (left.length > 0) await work(left.shift()); }));
}

export async function copyFiles({ root, settings, ...target }) {
  const s3 = s3Of(target);
  const files = filesOf(join(root, settings.files));
  for (const needed of ["index.html", "404.html"]) if (!files.some(({ key }) => key === needed)) throw new Error(`${settings.files} has no ${needed}, so nothing was copied`);
  const { Contents = [] } = await s3("list-objects-v2");
  const { write, remove, order } = planOf(files, Contents, settings);
  for (const step of [0, 1, 2])
    await each(write.filter((file) => order(file) === step), ({ key, path }) => s3("put-object", "--key", key, "--body", path, "--content-type", typeOf(key), "--cache-control", cacheOf(key, settings)));
  await each(remove, (key) => s3("delete-object", "--key", key));
  return `${write.length} of ${files.length} files copied, ${remove.length} deleted`;
}

export async function emptyBucket(target) {
  const s3 = s3Of(target);
  const { Contents = [] } = await s3("list-objects-v2");
  await each(Contents, ({ Key }) => s3("delete-object", "--key", Key));
  return `${Contents.length} files deleted`;
}
