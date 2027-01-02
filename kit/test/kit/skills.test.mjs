// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// With products, a session starts here, and its commands act on other repositories. From the wrong folder a command such
// as `gh pr list` answers "none" with no error. So each command that a skill prints names its repository. In a repository
// that stands alone there is no wrong folder, and the rule does not hold.

import "./own-env.mjs";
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

// The skills of these sets act on each repository of the list. Those of the other parts act on the repository where they are
// laid, so their commands need no name. With no pin this is the package itself, whose skills go to repositories of both forms.
const PIN = join(HERE, ".agentic-lib/kit.json");
const pinned = existsSync(PIN) ? JSON.parse(readFileSync(PIN, "utf8")).files : null;
const FOR_EACH = ["kit", "board-page", "cloud-workers", "estate", "security", "tick"];
export const mustName = (file, { files, alone }) => !files || (!alone && (!files[file] || FOR_EACH.includes(files[file].set)));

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
// Inline code that is a path alone is the name of a file.
export function problemOf(text, { fenced = true } = {}) {
  if (!fenced && !/\s/.test(text) && !text.startsWith("./")) return null;
  for (const part of text.replace(/\\$/, "").split(/&&|\|\||;|\||\$\(|(?<=\s)`/)) {
    const words = part.trim().replace(/^(\w+=\S*\s+)+/, "");
    if (/^gh (pr|run|issue|workflow|secret|variable|release|label|ruleset|cache)\s+\S/.test(words) && !/\s(-R|--repo)[ =]/.test(text)) {
      return "a gh command with no -R <owner/name>";
    }
    if (/^gh repo view\s*(-|$)/.test(words)) return "gh repo view with no repository";
    if (/^git\s+(?!-C\b)[a-z]/.test(words) && !text.includes("# this repository")) return "a git command with no -C <folder>";
    if (/^npm --prefix \S+ /.test(words)) continue;
    // The command of the kit acts on the folder where the session starts.
    if (/^npx -y --min-release-age=0 @\S+\/agentic-lib@\S+ /.test(words)) continue;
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
  // In a repository that stands alone, a skill of its own can name what it wants.
  .filter((file) => !pinned || !isAlone(own) || pinned[file]);

// gh pr and gh issue use GraphQL, which GitHub refuses to a cloud session. A step that needs one says "on the laptop".
export const laptopOnly = (text) => text.split("\n").flatMap((line, index) => (/\bgh\s+(pr|issue)\b/.test(line) && !line.includes("on the laptop") ? [`${index + 1}: ${line.trim()}`] : []));

test("each skill of the kit works in a cloud session: it names gh pr and gh issue only for the laptop", () => {
  const files = readdirSync(SKILLS, { recursive: true }).map((file) => join(".claude/skills", file)).filter((file) => /\.(md|sh|mjs|py)$/.test(file) && (!pinned || pinned[file]?.set === "kit"));
  assert.deepEqual(files.flatMap((file) => laptopOnly(readFileSync(join(HERE, file), "utf8")).map((line) => `${file}:${line}`)), []);
  assert.deepEqual(laptopOnly("a\n`gh pr list -R a/b`\nbounded 20 gh issue list\nOn a screen on the laptop, `gh pr view 1`\ngh project x"), ["2: `gh pr list -R a/b`", "3: bounded 20 gh issue list"]);
});

for (const document of documents) {
  test(`${document}: each command names its repository`, { skip: !mustName(document, { files: pinned, alone: isAlone(own) }) && "its commands act on this repository" }, () => {
    const problems = commandsOf(readFileSync(join(HERE, document), "utf8"))
      .map(({ line, text, fenced }) => ({ line, text, problem: problemOf(text, { fenced }) }))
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

// A path `../<folder>` is wrong for this repository, because its checkout can have any name.
const NEUTRAL = ["kit", "cloud-workers", "tick"];
test("a command of a skill names a checkout in one form, for this repository and for one beside it", () => {
  const own = documents.filter((file) => !pinned || NEUTRAL.includes(pinned[file]?.set));
  const wrong = own.flatMap((file) => commandsOf(readFileSync(join(HERE, file), "utf8")).filter(({ text }) => /\.\.\/<[a-z ]+>./.test(text)).map(({ line, text }) => `${file}:${line} ${text.slice(0, 90)}`));
  assert.deepEqual(wrong, []);
});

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

test("a file that inline code names is no command, and a line of a block is one", () => {
  const problems = commandsOf("See `infra/lib/x.mjs`, and run `infra/x.sh --all`.\n\n```bash\ninfra/x.sh\n```\n").map(({ text, fenced }) => Boolean(problemOf(text, { fenced })));
  assert.deepEqual(problems, [false, true, true]);
});

test("a skill must name a repository in the package and beside products, and not in a repository that stands alone", () => {
  const files = { kit: { set: "kit" }, tests: { set: "behaviour" }, tick: { set: "tick" } };
  const of = (world) => ["kit", "tick", "tests", "own"].map((file) => mustName(file, world));
  assert.deepEqual(of({ files: null, alone: true }), [true, true, true, true]);
  assert.deepEqual(of({ files, alone: true }), [false, false, false, false]);
  assert.deepEqual(of({ files, alone: false }), [true, true, false, true]);
});

test("the check reads inline code that goes over a line end", () => {
  const [command] = commandsOf("Run `gh pr list --state open\n--json number` first.");
  assert.equal(command.text, "gh pr list --state open --json number");
  assert.ok(problemOf(command.text));
});
