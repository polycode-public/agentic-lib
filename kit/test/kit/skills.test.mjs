// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// A session starts here, and its commands act on other repositories. From the wrong folder a command such
// as `gh pr list` answers "none" with no error. So each command that a skill prints names its repository.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { HERE, isAlone, readRepositories } from "../../lib/repositories.mjs";

const SKILLS = join(HERE, ".claude/skills");
const EXAMPLES = ["app", "site"].map((name) => ({ folder: name, github: `owner/${name}` }));
const own = readRepositories();
const repositories = Object.values(own);
const OWN = /^(bin|lib|test|import|\.claude|sessions|plans)\//;

// In a repository that stands alone a command of its own skills needs no name, so only the skills of the kit are read.
const PIN = join(HERE, ".agentic-lib/kit.json");
const laid = existsSync(PIN) && isAlone(own) ? JSON.parse(readFileSync(PIN, "utf8")).files : null;

// The commands of a document: each line of a fenced block, and each piece of inline code.
export function commandsOf(markdown) {
  const commands = [];
  let fence = null;
  // Inline code can start on one line and end on the next.
  const joined = markdown.replace(/(?<!`)`([^`\n]{2,120})\n\s*([^`\n]{2,120})`(?!`)/g, (all, start, end) => (/^(gh|git|npm|npx|bin|scripts|node|bash|\.)/.test(start) ? `\`${start} ${end}\`\n` : all));
  for (const [index, line] of joined.split("\n").entries()) {
    const mark = line.match(/^\s*(```+|~~~+)\s*(\w*)/);
    if (mark) {
      fence = fence === null ? mark[2] || "text" : null;
      continue;
    }
    if (fence !== null) commands.push({ line: index + 1, text: line.replace(/^\s*(!|\$)\s+/, "").trim(), fenced: true });
    else for (const [, code] of line.matchAll(/`([^`]+)`/g)) commands.push({ line: index + 1, text: code.trim(), fenced: false });
  }
  return commands.filter(({ text }) => text !== "" && !text.startsWith("#"));
}

// What is wrong with one command, or null. "# this repository" at its end marks a git command that is for this one.
export function problemOf(text) {
  for (const part of text.replace(/\\$/, "").split(/&&|\|\||;|\||\$\(|(?<=\s)`/)) {
    const words = part.trim().replace(/^(\w+=\S*\s+)+/, "");
    if (/^gh (pr|run|issue|workflow|secret|variable|release|label|ruleset|cache)\s+\S/.test(words) && !/\s(-R|--repo)[ =]/.test(text)) {
      return "a gh command with no -R <owner/name>";
    }
    if (/^gh repo view\s*(-|$)/.test(words)) return "gh repo view with no repository";
    if (/^git\s+(?!-C\b)[a-z]/.test(words) && !text.includes("# this repository")) return "a git command with no -C <folder>";
    if (/^npm --prefix \S+ /.test(words)) continue;
    // The command of the kit acts on the folder where the session starts.
    if (/^npx -y \S+\/agentic-lib#\S+ /.test(words)) continue;
    if (/^(npm|npx|\.\/mvnw|node|bash|sh)\s+\S/.test(words)) {
      const file = words.match(/^(?:node|bash|sh)\s+(?:--\S+\s+)*["']?(\S+)/)?.[1] ?? "";
      if (/^(npm|npx|\.\/mvnw)/.test(words) || (!OWN.test(file) && /^(\.\/)?(scripts|app|infra|web|mcp|videos|target)\//.test(file))) {
        return "a command of a repository with no bin/in <repository>";
      }
    }
    if (/^(\.\/)?(scripts|infra|app|target)\/[^\s*]+\.(sh|mjs|js|py)( |$)/.test(words) && !/\.test\.m?js/.test(words)) return "a script of a repository with no bin/in <repository>";
  }
  return null;
}

const documents = (existsSync(SKILLS) ? readdirSync(SKILLS, { recursive: true }) : [])
  .filter((file) => file.endsWith(".md"))
  .map((file) => join(".claude/skills", file))
  .filter((file) => !laid || laid[file]);

for (const document of documents) {
  test(`${document}: each command names its repository`, () => {
    const problems = commandsOf(readFileSync(join(HERE, document), "utf8"))
      .map(({ line, text }) => ({ line, text, problem: problemOf(text) }))
      .filter(({ problem }) => problem);
    assert.deepEqual(problems.map(({ line, text, problem }) => `${document}:${line} ${problem}: ${text.slice(0, 90)}`), []);
  });

  test(`${document}: each repository that it names is an example of the kit or in repositories.toml`, () => {
    const text = readFileSync(join(HERE, document), "utf8");
    const known = [...repositories, ...EXAMPLES];
    const folders = new Set(known.map(({ folder }) => folder));
    // Beside this repository stand the products, their worktrees, the clones of the workers and the parent's own file.
    const beside = (folder) => folders.has(folder) || folder === "cloud-sessions" || folder.startsWith("worktrees") || folder === "CLAUDE.md";
    const names = known.flatMap(({ github, workers }) => [github, ...(workers ? [`${github.split("/")[0]}/${workers}`] : [])]);
    const owners = new Set(names.map((name) => name.split("/")[0]));
    const unknown = [
      ...[...text.matchAll(/(?<![./\w])\.\.\/([A-Za-z0-9][\w.-]*)/g)].map(([, folder]) => folder.replace(/[.-]+$/, "")).filter((folder) => !beside(folder)),
      ...[...text.matchAll(/(?:-R |--repo |repos\/|github\.com\/)([A-Za-z0-9][\w-]*)\/([A-Za-z0-9][\w.-]*)/g)].filter(([, owner]) => owners.has(owner)).map(([, owner, name]) => `${owner}/${name}`.replace(/[.-]+$/, "")).filter((name) => !names.some((own) => name.startsWith(own))),
    ];
    assert.deepEqual(unknown, []);
  });
}

test("every skill folder has its SKILL.md", () => {
  for (const { name } of (existsSync(SKILLS) ? readdirSync(SKILLS, { withFileTypes: true }) : []).filter((entry) => entry.isDirectory())) {
    assert.ok(existsSync(join(SKILLS, name, "SKILL.md")), name);
  }
});

test("the check finds a command with no repository, and passes one that names it", () => {
  const wrong = ["gh pr list --state open", "git log --oneline -3", "npm test", "./mvnw clean verify", "scripts/sso-check.sh", "node scripts/operator-api.mjs /x", "cd x && git status"];
  for (const command of wrong) assert.ok(problemOf(command), command);
  const right = [
    "gh pr list -R owner/app --state open",
    "gh api repos/owner/app/pulls",
    "git -C ../app log --oneline -3",
    "git push origin main # this repository",
    "bin/in app npm test",
    "bin/in site scripts/assume-deployment-role.sh",
    "npm --prefix ../worktrees-app/x test",
    "app/unit-tests/licenceHeaders.test.js",
    "app/products/*.js",
    "node .claude/skills/collab-loop/relay-listen.mjs",
    "git",
    "npm",
  ];
  for (const command of right) assert.equal(problemOf(command), null, command);
});

test("the check reads inline code that goes over a line end", () => {
  const [command] = commandsOf("Run `gh pr list --state open\n--json number` first.");
  assert.equal(command.text, "gh pr list --state open --json number");
  assert.ok(problemOf(command.text));
});
