// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The packages of npm: what `npm audit` knows about them, and the licences of those that run in the product. Both read
// package-lock.json, so neither needs an install.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const LEVELS = ["low", "moderate", "high", "critical"];

// Each folder with a package.json or a lock file, and whether it names a dependency.
function packages(root, files) {
  const folders = new Set(files.filter((file) => /(^|\/)package(-lock)?\.json$/.test(file)).map((file) => dirname(file)));
  return [...folders].sort().map((folder) => {
    const manifest = join(root, folder, "package.json");
    const declared = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")) : {};
    return {
      folder,
      lock: join(folder, "package-lock.json"),
      hasLock: existsSync(join(root, folder, "package-lock.json")),
      runtime: Object.keys({ ...declared.dependencies, ...declared.optionalDependencies }).length,
      all: Object.keys({ ...declared.dependencies, ...declared.optionalDependencies, ...declared.devDependencies }).length,
    };
  });
}

// A folder inside another that has a lock file is a workspace, and that lock file holds its packages.
const isCovered = (one, all) => !one.hasLock && all.some((other) => other.hasLock && (other.folder === "." || one.folder.startsWith(`${other.folder}/`)));
const noLock = ({ folder }) => ({ file: join(folder, "package.json"), what: "package-lock.json", text: "there is no package-lock.json, so nothing says which packages run. Run `npm install` and commit the file" });

export function auditFindings(root, files, level) {
  const findings = [];
  const all = packages(root, files);
  let locks = 0;
  for (const one of all) {
    if (isCovered(one, all)) continue;
    if (!one.hasLock) {
      if (one.all > 0) findings.push(noLock(one));
      continue;
    }
    locks += 1;
    const { stdout, stderr, error } = spawnSync("npm", ["audit", "--json", "--package-lock-only"], { cwd: join(root, one.folder), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    let answer;
    try {
      answer = JSON.parse(stdout);
    } catch {
      answer = undefined;
    }
    if (!answer?.vulnerabilities) {
      const why = answer?.message ?? answer?.error?.summary ?? error?.message ?? stderr?.trim().split("\n")[0] ?? "";
      findings.push({ file: one.lock, what: "npm-audit", text: `npm audit did not run: ${why}` });
      continue;
    }
    for (const [name, { severity, via = [] }] of Object.entries(answer.vulnerabilities)) {
      if (LEVELS.indexOf(severity) < LEVELS.indexOf(level)) continue;
      const advisories = via.filter((item) => typeof item === "object").map((item) => item.url).join(" ");
      findings.push({ file: one.lock, what: name, text: `${name}: ${severity}${advisories ? ` ${advisories}` : `, through ${via.join(", ")}`}` });
    }
  }
  return { findings, summary: locks === 0 ? "no package of npm" : `nothing at ${level} or above` };
}

// An expression with OR passes when one side is allowed, one with AND when each side is. Any other form that mixes
// them is for a person.
export function isAllowedLicence(licence, allowed) {
  if (allowed.includes(licence)) return true;
  const inner = licence.replace(/^\((.*)\)$/, "$1");
  if (/[()]|\bWITH\b/.test(inner)) return false;
  if (inner.includes(" OR ") && !inner.includes(" AND ")) return inner.split(" OR ").some((part) => allowed.includes(part.trim()));
  if (inner.includes(" AND ") && !inner.includes(" OR ")) return inner.split(" AND ").every((part) => allowed.includes(part.trim()));
  return false;
}

function licenceOf(root, folder, path, entry) {
  if (typeof entry.license === "string") return entry.license;
  const manifest = join(root, folder, path, "package.json");
  if (!existsSync(manifest)) return undefined;
  const { license, licenses } = JSON.parse(readFileSync(manifest, "utf8"));
  if (typeof license === "string") return license;
  if (license?.type) return license.type;
  return Array.isArray(licenses) ? licenses.map((one) => one.type).join(" OR ") : undefined;
}

export function licenceFindings(root, files, allowed) {
  const findings = [];
  const all = packages(root, files);
  let count = 0;
  for (const one of all) {
    if (isCovered(one, all)) continue;
    if (!one.hasLock) {
      if (one.runtime > 0) findings.push(noLock(one));
      continue;
    }
    const lock = JSON.parse(readFileSync(join(root, one.lock), "utf8"));
    if (!lock.packages) {
      findings.push({ file: one.lock, what: "lockfileVersion", text: "the lock file is of an old form. Run `npm install` with npm 9 or later" });
      continue;
    }
    for (const [path, entry] of Object.entries(lock.packages)) {
      // Not the project itself, its workspaces or what only development needs.
      if (!path.includes("node_modules/") || entry.link || entry.dev || entry.devOptional) continue;
      count += 1;
      const name = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
      const licence = licenceOf(root, one.folder, path, entry);
      if (licence && isAllowedLicence(licence, allowed)) continue;
      const text = licence ? `${name}@${entry.version}: ${licence} is not on the list licences` : `${name}@${entry.version}: it declares no licence, or it is not installed here`;
      findings.push({ file: one.lock, what: name, text });
    }
  }
  return { findings, summary: `${count} packages that run` };
}
