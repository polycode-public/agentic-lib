// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The program bin/film, which describes its use.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { filmFaults } from "./checks.mjs";
import { checkTools } from "./encode.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const USAGE = `usage: bin/film make <name> [--base-url <address>] [--commit <sha>] [--served-at <time>] [--out <folder>] [--voice]
       bin/film check <folder>
       bin/film tools`;
const load = async (path) => (await import(pathToFileURL(join(ROOT, path)).href)).default;

class Usage extends Error {}

function options() {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { "base-url": { type: "string" }, "commit": { type: "string" }, "served-at": { type: "string" }, "out": { type: "string" }, "voice": { type: "boolean" } },
    });
    const [command, subject, ...rest] = positionals;
    if (rest.length > 0 || !["make", "check", "tools"].includes(command)) throw new Error("give one command");
    if ((command === "tools") !== (subject === undefined)) throw new Error(`${command} needs ${command === "make" ? "the name of a film" : command === "check" ? "a folder" : "nothing more"}`);
    return { command, subject, ...values };
  } catch (error) {
    throw new Usage(error.message);
  }
}

function addressOf(text) {
  const url = URL.canParse(text) ? new URL(text) : undefined;
  if (!/^https?:$/.test(url?.protocol)) throw new Usage(`--base-url needs an address that starts with http:// or https://`);
  if (url.username || url.password) throw new Usage("--base-url holds a name or a password. Let a step sign in");
  return url.href;
}

function commitOfCheckout() {
  try {
    return execFileSync("git", ["-C", ROOT, "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

function report(folder) {
  const { faults, record } = filmFaults(folder);
  if (faults.length > 0) throw new Error([`${folder}: ${faults.length} faults`, ...faults.map((fault) => `  ${fault}`)].join("\n"));
  console.log(`${folder}: ${(record.durationMs / 1000).toFixed(1)} s, ${record.width}x${record.height}, ${record.fps} frames a second. No fault.`);
  for (const { still } of record.steps) console.log(`  ${still}`);
}

async function make({ subject: name, "base-url": base, commit = commitOfCheckout(), "served-at": servedAt, out = join(ROOT, "target/film"), voice = false }) {
  // The name goes in paths, so it holds nothing that a path reads.
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name) || name === "settings") throw new Usage(`"${name}" is no name of a film: use small letters, digits and hyphens`);
  if (commit !== null && !/^[0-9a-f]{7,64}$/.test(commit)) throw new Usage("--commit needs the id of a commit");
  if (servedAt !== undefined && (!commit || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(servedAt))) throw new Usage("--served-at needs a time such as 2027-01-31T09:15:00Z, and a commit");
  if (!existsSync(join(ROOT, "films", `${name}.js`))) throw new Error(`There is no films/${name}.js`);
  const address = base && addressOf(base);
  checkTools();
  // These need Playwright, and the commands check and tools do not.
  const { record } = await import("./record.mjs");
  const { startServer } = await import("./server.mjs");
  const server = address ? undefined : await startServer(await load("behaviour/settings.js"), ROOT);
  try {
    const folder = await record({
      name,
      film: await load(`films/${name}.js`),
      settings: await load("films/settings.js"),
      address: address ?? server.address,
      commit,
      servedAt,
      out: resolve(out),
      voice,
    });
    report(folder);
  } finally {
    server?.stop();
  }
}

try {
  const { command, ...rest } = options();
  if (command === "make") await make(rest);
  if (command === "check") report(resolve(rest.subject));
  if (command === "tools") console.log(checkTools());
} catch (error) {
  console.error(error instanceof Usage ? `bin/film: ${error.message}\n${USAGE}` : error.message);
  process.exitCode = error instanceof Usage ? 2 : 1;
}
