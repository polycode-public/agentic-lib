// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Looks for personal data in what a change adds: email addresses, phone numbers and the paths of a person's machine.
// It reads each commit of the change, so a value that a later commit removes is also found. Secrets are for gitleaks.

import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Domains that no person has: RFC 2606 and RFC 6761, and the addresses that hide a person or send no answer.
const NO_PERSON = /(^|\.)(example|test|invalid|localhost|local)$|(^|\.)example\.(com|org|net)$|(^|\.)noreply\.github\.com$/i;
const NO_REPLY = /^(no-?reply|git)$/i;
const SYSTEM_USERS = "runner|user|users|username|you|me|name|node|ubuntu|vscode|root|admin|pwuser|ec2-user|circleci|shared|public|default";

const PATTERNS = [
  {
    kind: "email address",
    re: /(?<![\w.%+-])([A-Za-z0-9._%+-]+)@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})(?![\w-])/g,
    // A file name such as icon@2x.png is no address, a remote of git has ":" after it, and a URL has "//" before its user.
    counts: ([, user, domain], rest, before) => !before.endsWith("//") && !NO_PERSON.test(domain) && !NO_REPLY.test(user) && !/\.(png|jpe?g|gif|svg|webp|js|mjs|css)$/i.test(domain) && !rest.startsWith(":"),
  },
  {
    kind: "phone number",
    // With "+" and a country, or a number that stands after a word for a phone. The ranges for fiction pass.
    re: /(?<![\w+.-])\+[1-9]\d{0,2}[ .-]?(?:\(\d{1,4}\)[ .-]?)?\d(?:[ .-]?\d){6,11}(?![\w.-]?\d)|(?<=\b(?:phone|telephone|tel|mobile|whatsapp)\b\W{1,4})\(?0\d(?:[ ()-]{0,2}\d){7,11}(?!\d)/gi,
    counts: ([found]) => {
      const digits = found.replace(/\D/g, "");
      return digits.length >= 9 && digits.length <= 15 && !/7700900\d{3}$|55501\d\d$/.test(digits);
    },
  },
  {
    kind: "path of a person's machine",
    re: new RegExp(`(?:(?<![\\w.])/(?:Users|home)/|\\b[A-Za-z]:\\\\{1,2}Users\\\\{1,2})(?!(?:${SYSTEM_USERS})(?![\\w.-]))[A-Za-z][\\w.-]*`, "g"),
    counts: () => true,
  },
];

export const hide = (value) => `${value.slice(0, 2)}***`;

export function personalIn(text) {
  return PATTERNS.flatMap(({ kind, re, counts }) =>
    [...text.matchAll(re)].filter((match) => counts(match, text.slice(match.index + match[0].length), text.slice(0, match.index))).map(([value]) => ({ kind, value })),
  );
}

function git(root, ...args) {
  const { status, stdout, stderr } = spawnSync("git", ["-C", root, "-c", "core.quotePath=false", ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (status !== 0) throw new Error(`git ${args[0]}: ${stderr.trim()}`);
  return stdout;
}
const commit = (root, ref) => spawnSync("git", ["-C", root, "rev-parse", "--verify", "-q", `${ref}^{commit}`], { encoding: "utf8" }).stdout.trim();

// The commit that the change starts from, or undefined when there is none to compare with.
function baseOf(root, given) {
  if (given) {
    if (!commit(root, given)) throw new Error(`there is no commit ${given}. The checkout needs the whole history (fetch-depth: 0)`);
    return given;
  }
  const origin = ["origin/HEAD", "origin/main", "origin/master"].find((ref) => commit(root, ref));
  return origin && commit(root, "HEAD") ? git(root, "merge-base", origin, "HEAD").trim() : undefined;
}

// Each added line of the output of `git log -p` or `git diff`, as { file, line, text, sha }.
export function addedLines(patch) {
  const added = [];
  let file;
  let line = 0;
  let sha = "";
  let head = true;
  for (const text of patch.split("\n")) {
    if (text.startsWith("\u0001")) sha = text.slice(1);
    else if (text.startsWith("diff --git ")) head = true;
    else if (head && text.startsWith("+++ ")) file = text.startsWith("+++ b/") ? text.slice(6).replace(/\t$/, "") : undefined;
    else if (text.startsWith("@@")) {
      head = false;
      line = Number(text.match(/\+(\d+)/)[1]);
    } else if (!head && text.startsWith("+") && file) added.push({ file, line: line++, text: text.slice(1), sha });
  }
  return added;
}

// Lock files hold the names of the authors of packages, and the settings of this check hold what it lets pass.
const isLeft = (file) => /(^|\/)(package-lock\.json|[^/]+\.lock|go\.sum)$/.test(file) || file === "security-checks.json";

function wholeFiles(root, files) {
  return files.flatMap((file) => {
    const path = join(root, file);
    if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return [];
    const text = readFileSync(path, "utf8");
    if (text.includes("\0")) return [];
    return text.split("\n").map((value, index) => ({ file, line: index + 1, text: value, sha: "" }));
  });
}

export function personalFindings(root, files, given) {
  const base = baseOf(root, given);
  const form = ["--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--unified=0", "--src-prefix=a/", "--dst-prefix=b/"];
  let lines;
  if (base === undefined) lines = wholeFiles(root, files);
  else {
    const untracked = git(root, "ls-files", "-z", "--others", "--exclude-standard").split("\0").filter(Boolean);
    lines = [
      ...addedLines(git(root, "diff", ...form, "HEAD")),
      ...wholeFiles(root, untracked),
      ...addedLines(git(root, "log", "--no-merges", "--format=%x01%h", "-p", ...form, `${base}..HEAD`)),
    ];
  }
  const findings = new Map();
  for (const { file, line, text, sha } of lines) {
    if (isLeft(file)) continue;
    for (const { kind, value } of personalIn(text)) {
      const where = `${file}:${line}:${kind}:${value}`;
      if (!findings.has(where)) findings.set(where, { file, line, what: value, text: `${kind} ${hide(value)}${sha ? ` in commit ${sha}` : ""}` });
    }
  }
  return { findings: [...findings.values()], summary: base === undefined ? "every file, as there is no commit of origin to compare with" : "what the change adds" };
}
