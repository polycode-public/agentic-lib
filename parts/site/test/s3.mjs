// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// `aws s3api` on a folder: s3.mjs <folder> <command> <options>. Each object has a file beside it with what S3 knows of it, so that
// eight programs can write at the same time. `calls.txt` has a line for each write. Only the role that publishes may come in.

import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [base, command, ...words] = process.argv.slice(2);
const option = (name) => words[words.indexOf(name) + 1];
const bucket = join(base, "s3", option("--bucket"));
mkdirSync(bucket, { recursive: true });
const place = (key) => join(bucket, encodeURIComponent(key));

if (!/-publish$/.test(process.env.AWS_SECRET_ACCESS_KEY)) {
  console.error("An error occurred (AccessDenied)");
  process.exit(254);
}
if (command === "list-objects-v2") {
  const Contents = readdirSync(bucket).filter((name) => name.endsWith(".json~")).map((name) => JSON.parse(readFileSync(join(bucket, name), "utf8")));
  if (Contents.length > 0) console.log(JSON.stringify({ Contents }));
} else if (command === "put-object") {
  // S3 makes an empty object when there is no body.
  const body = words.includes("--body") ? readFileSync(option("--body")) : "";
  const Key = option("--key");
  writeFileSync(place(Key), body);
  writeFileSync(`${place(Key)}.json~`, JSON.stringify({ Key, ETag: `"${createHash("md5").update(body).digest("hex")}"`, LastModified: new Date().toISOString(), type: option("--content-type"), cache: option("--cache-control") }));
  appendFileSync(join(base, "calls.txt"), `put ${Key}\n`);
} else if (command === "delete-object") {
  for (const path of [place(option("--key")), `${place(option("--key"))}.json~`]) rmSync(path);
  appendFileSync(join(base, "calls.txt"), `delete ${option("--key")}\n`);
} else {
  console.error(`the test world does not know: s3api ${command}`);
  process.exit(254);
}
