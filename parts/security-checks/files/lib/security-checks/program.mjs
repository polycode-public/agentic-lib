// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The program bin/security-checks, which describes its use.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { codeFindings, installTools, isJavaScript, TOOLS } from "./code.mjs";
import { auditFindings, LEVELS, licenceFindings } from "./dependencies.mjs";
import { personalFindings } from "./personal.mjs";
import { isAction, isWorkflow, workflowFindings } from "./workflows.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const SETTINGS = "security-checks.json";
const NOT_OURS = /(^|\/)(node_modules|vendor|dist|build|coverage|cdk\.out|target)\/|\.(min|bundle)\.js$/;

function files() {
  const { status, stdout, stderr } = spawnSync("git", ["-C", ROOT, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (status !== 0) throw new Error(`git ls-files: ${stderr.trim()}`);
  // An action in .github/actions/build/ is no build output.
  return stdout.split("\0").filter((file) => file && (file.startsWith(".github/") || !NOT_OURS.test(file)) && existsSync(join(ROOT, file)));
}

const isTexts = (value) => Array.isArray(value) && value.every((item) => typeof item === "string" && item !== "");

export function readSettings(source) {
  const { audit_level: level = "high", licences = [], tag_allowed: tagAllowed = [], allow = [], ...rest } = source === undefined ? {} : JSON.parse(source);
  const faults = Object.keys(rest).filter((key) => !key.startsWith("_")).map((key) => `there is no setting ${key}`);
  if (!LEVELS.includes(level)) faults.push(`audit_level must be one of ${LEVELS.join(", ")}`);
  if (!isTexts(licences)) faults.push("licences must be a list of names");
  if (!isTexts(tagAllowed)) faults.push("tag_allowed must be a list of owner/repository");
  for (const [index, entry] of (Array.isArray(allow) ? allow : []).entries()) {
    const at = `allow, entry ${index + 1}`;
    if (!Object.hasOwn(CHECKS, entry.check)) faults.push(`${at}: check must be one of ${Object.keys(CHECKS).join(", ")}`);
    if (!entry.what && !entry.where) faults.push(`${at}: give what, where or both`);
    if (typeof entry.reason !== "string" || entry.reason.trim() === "") faults.push(`${at}: give a reason`);
  }
  if (!Array.isArray(allow)) faults.push("allow must be a list");
  return { level, licences, tagAllowed, allow: Array.isArray(allow) ? allow : [], faults };
}

// `where` is a file, or the start of a path when it ends with "*". `what` is the word that the finding gives.
export function isAllowed(check, finding, allow) {
  return allow.some(
    (entry) =>
      entry.check === check &&
      (!entry.what || entry.what === finding.what) &&
      (!entry.where || (entry.where.endsWith("*") ? finding.file.startsWith(entry.where.slice(0, -1)) : finding.file === entry.where)),
  );
}

const CHECKS = {
  workflows({ all, settings }) {
    const read = all.filter((file) => isWorkflow(file) || isAction(file));
    const findings = read.flatMap((file) => workflowFindings(file, readFileSync(join(ROOT, file), "utf8"), settings));
    return { findings, summary: `${read.length} workflows and actions` };
  },
  code: ({ all }) => codeFindings(ROOT, all),
  audit: ({ all, settings }) => auditFindings(ROOT, all, settings.level),
  licences: ({ all, settings }) => licenceFindings(ROOT, all, settings.licences),
  personal: ({ all, base }) => personalFindings(ROOT, all, base),
};

async function run(names, base) {
  const settings = readSettings(existsSync(join(ROOT, SETTINGS)) ? readFileSync(join(ROOT, SETTINGS), "utf8") : undefined);
  if (settings.faults.length > 0) throw new Error(settings.faults.map((fault) => `${SETTINGS}: ${fault}`).join("\n"));
  const all = files();
  let failed = 0;
  for (const name of names) {
    let result;
    try {
      result = await CHECKS[name]({ all, settings, base });
    } catch (error) {
      result = { findings: [{ file: "bin/security-checks", what: "error", text: `the check did not run: ${error.message}` }] };
    }
    const findings = result.findings.filter((finding) => !isAllowed(name, finding, settings.allow));
    const allowed = result.findings.length - findings.length;
    const counted = `${findings.length} finding${findings.length === 1 ? "" : "s"}`;
    console.log(`${findings.length > 0 ? "FAIL" : "ok  "}  ${name.padEnd(9)}  ${findings.length > 0 ? counted : result.summary}${allowed > 0 ? `, ${allowed} allowed` : ""}`);
    for (const { file, line, text } of findings) console.log(`        ${file}${line ? `:${line}` : ""}: ${text}`);
    if (findings.length > 0) failed += 1;
  }
  return failed > 0 ? 1 : 0;
}

const BUILD_NONE = [
  ["javascript-typescript", /\.(js|mjs|cjs|jsx|ts|mts|cts|tsx)$/],
  ["python", /\.py$/],
  ["java-kotlin", /\.java$/],
  ["csharp", /\.cs$/],
  ["ruby", /\.rb$/],
  ["rust", /\.rs$/],
  ["c-cpp", /\.(c|cc|cpp|cxx)$/],
  ["go", /\.go$/],
];

// CodeQL reads Go and Kotlin only when it builds them. Swift needs a macOS runner and is not in the list.
export function languagesOf(list) {
  const found = BUILD_NONE.filter(([, pattern]) => list.some((file) => pattern.test(file))).map(([language]) => ({ language, "build-mode": language === "go" ? "autobuild" : "none" }));
  if (list.some((file) => file.endsWith(".kt"))) {
    const java = found.find(({ language }) => language === "java-kotlin");
    if (java) java["build-mode"] = "autobuild";
    else found.push({ language: "java-kotlin", "build-mode": "autobuild" });
  }
  if (list.some(isWorkflow)) found.push({ language: "actions", "build-mode": "none" });
  return found;
}

const USAGE = `usage: bin/security-checks [${Object.keys(CHECKS).join("|")}]... [--base <ref>] | tools | languages`;

async function main() {
  let parsed;
  try {
    parsed = parseArgs({ allowPositionals: true, options: { base: { type: "string" } } });
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    return 2;
  }
  const { positionals, values } = parsed;
  if (positionals.join() === "languages") {
    console.log(JSON.stringify(languagesOf(files())));
    return 0;
  }
  if (positionals.join() === "tools") {
    if (!files().some(isJavaScript)) {
      console.log("No JavaScript: no tool to get.");
      return 0;
    }
    if (installTools(ROOT)) return 0;
    console.error(`npm could not get ${TOOLS.join(" ")}`);
    return 1;
  }
  const unknown = positionals.find((name) => !Object.hasOwn(CHECKS, name));
  if (unknown !== undefined) {
    console.error(`there is no check "${unknown}"\n${USAGE}`);
    return 2;
  }
  return run(positionals.length > 0 ? positionals : Object.keys(CHECKS), values.base ?? (process.env.SECURITY_CHECKS_BASE || undefined));
}

// A test imports the functions above, and only the program runs.
if (process.argv[1] && /security-checks(\.js)?$/.test(process.argv[1])) {
  main().then(
    (code) => (process.exitCode = code),
    (error) => {
      console.error(error.message);
      process.exitCode = 1;
    },
  );
}
