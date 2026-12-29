#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// PreToolUse hook for Bash. It reads each git command of the line and the repository that it acts on, from
// `git -C <folder>`, from a `cd` before it, or from the folder of the call.
//
//   A push to main       is refused unless every file that is ahead of origin/main may go there directly
//                        (direct_to_main in repositories.toml), and unless the push is a command of its own.
//   A forced push, an interactive rebase, a deletion of main and a switch-off of the git hooks are refused.
//
// A push whose folder or branch the hook cannot read is refused, with what to write in its place.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { gitOf, repositoryOf } from "../../lib/repositories.mjs";

const DOCS = /(\.md$|^\.claude\/|^measures\/|^ccode$)/;
const BEFORE_A_COMMAND = ["env", "command", "exec", "time", "sudo", "then", "do", "else", "!"];

const decide = (permissionDecision, permissionDecisionReason) => {
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision, permissionDecisionReason } }));
  process.exit(0);
};
const deny = (reason) => decide("deny", reason);

// Splits a command line into simple commands of words. Quotes group words; a heredoc's body and a comment are left out.
function simpleCommands(line) {
  const text = line.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|$)/g, "$3\n");
  const commands = [[]];
  let word = null;
  let quote = null;
  const endWord = () => {
    if (word !== null) commands.at(-1).push(word);
    word = null;
  };
  const endCommand = () => {
    endWord();
    if (commands.at(-1).length > 0) commands.push([]);
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === "\\" && quote === '"' && i + 1 < text.length) word += text[++i];
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      word ??= "";
    } else if (c === "#" && word === null) {
      while (i + 1 < text.length && text[i + 1] !== "\n") i++;
    } else if (c === "\\" && text[i + 1] === "\n") i++;
    else if (c === "\\" && i + 1 < text.length) word = (word ?? "") + text[++i];
    else if (/[;&|\n(){}`]/.test(c)) endCommand();
    else if (/\s/.test(c)) endWord();
    else word = (word ?? "") + c;
  }
  endWord();
  return commands.filter((command) => command.length > 0);
}

const unreadable = (value) => /[$*?]/.test(value);

function folderFrom(base, value) {
  if (base === null || unreadable(value)) return null;
  const path = value === "~" || value.startsWith("~/") ? join(homedir(), value.slice(1)) : value;
  return isAbsolute(path) ? path : resolve(base, path);
}

// The git commands of a line, each with its folder (null when the hook cannot read it) and its words.
function gitCommands(line, cwd) {
  const found = [];
  let folder = cwd;
  for (const words of simpleCommands(line)) {
    let rest = [...words];
    while (rest.length && (/^\w+=/.test(rest[0]) || BEFORE_A_COMMAND.includes(rest[0]))) rest.shift();
    if (rest[0] === "cd") {
      folder = rest.length > 1 ? folderFrom(folder, rest[1]) : homedir();
      continue;
    }
    const at = rest.findIndex((word) => word === "git" || word.endsWith("/git"));
    if (at < 0) continue;
    rest = rest.slice(at + 1);
    let where = folder;
    while (rest.length && rest[0].startsWith("-")) {
      const option = rest.shift();
      if (option === "-C") where = folderFrom(where, rest.shift() ?? "");
      else if (option === "-c") {
        if (/^core\.hookspath=/i.test(rest.shift() ?? "")) found.push({ folder: where, verb: "skip-hooks", args: [] });
      } else if (/^--(git-dir|work-tree)/.test(option)) {
        where = null;
        if (!option.includes("=")) rest.shift();
      }
    }
    if (rest.length) found.push({ folder: where, verb: rest[0], args: rest.slice(1) });
  }
  return found;
}

function git(folder, ...args) {
  const { status, stdout } = spawnSync("git", ["-C", folder, ...args], { encoding: "utf8" });
  return status === 0 ? stdout.trim() : null;
}

// What a push puts on main: the name of each commit, or none when it leaves main alone.
function sourcesOfMain({ folder, args }) {
  if (args.includes("--all") || args.includes("--mirror")) return ["refs/heads/main"];
  const refs = args.filter((word) => !word.startsWith("-")).slice(1);
  if (refs.length === 0) return git(folder, "rev-parse", "--abbrev-ref", "HEAD") === "main" ? ["HEAD"] : [];
  return refs.filter((ref) => /^(.*:)?(refs\/heads\/)?main$/.test(ref)).map((ref) => (ref.includes(":") ? ref.slice(0, ref.lastIndexOf(":")) : "refs/heads/main"));
}

function checkPush(command, isAlone) {
  const { folder, args } = command;
  if (args.some((word) => word === "--force" || word === "-f" || word.startsWith("+"))) {
    deny("A forced push is refused. After a rebase of a branch, use --force-with-lease, and never on main.");
  }
  if (folder === null || args.some(unreadable)) {
    deny("The guard cannot read this push. Write the folder and the branch in full, as in git -C <folder> push origin main. In this repository git push origin main is enough");
  }
  if (args.some((word) => word === "--delete" || word === "-d" || word.startsWith(":"))) {
    if (args.some((word) => /^:?(refs\/heads\/)?main$/.test(word))) deny("main is never deleted.");
    return;
  }
  const sources = sourcesOfMain(command);
  if (sources.length === 0) return;
  if (args.some((word) => word.startsWith("--force-with-lease"))) deny("A forced push to main is refused.");
  const repository = repositoryOf(folder);
  if (!repository) return;
  if (!isAlone) deny("A push to main is a command of its own: commit first, then push, so that the pushed files can be checked.");
  if (repository.direct_to_main === "all") decide("allow", `${repository.name} takes every file on main directly.`);
  const files = sources.map((source) => git(folder, "diff", "--name-only", `origin/main..${source}`));
  if (files.includes(null)) deny(`The files ahead of origin/main in ${repository.name} were not read. Run ${gitOf(repository)} fetch origin main first.`);
  const code = files.flatMap((text) => text.split("\n")).filter((file) => file && !DOCS.test(file));
  if (code.length > 0) deny(`Push to main of ${repository.name} refused, because these files need a pull request: ${code.slice(0, 5).join(" ")}`);
  decide("allow", `${repository.name}: every file ahead of origin/main is Markdown, under .claude/ or measures/, or the launcher.`);
}

function check(line, cwd) {
  const isAlone = simpleCommands(line).length === 1;
  for (const command of gitCommands(line, cwd)) {
    const { verb, args } = command;
    if (verb === "skip-hooks") deny("Do not turn off a repository's git hooks.");
    if (verb === "rebase" && args.some((word) => word === "-i" || word === "--interactive")) deny("An interactive rebase does not run here.");
    if (verb === "branch" && args.some((word) => /^(-D|-d|--delete)$/.test(word)) && args.includes("main")) deny("main is never deleted.");
    if (verb === "push") checkPush(command, isAlone);
  }
}

const input = JSON.parse(readFileSync(0, "utf8"));
const line = input.tool_input?.command ?? "";
if (/\bgit\b/.test(line)) check(line, input.cwd ?? process.cwd());
