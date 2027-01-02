// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// A repository of level 2 in a folder of its own, with the kit and the part estate of this package, a GitHub of bare repositories,
// and a template. `npx` runs this package. Nothing reaches a network.

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { after } from "node:test";
import { newGitHub } from "../../github-settings/test/world.mjs";

const PACKAGE = join(import.meta.dirname, "../../..");
Object.assign(process.env, { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com", SKIP_PUSH_TESTS: "1" });
// With it, a `node --test` that a program of a test starts runs no file and ends well.
delete process.env.NODE_TEST_CONTEXT;

const work = realpathSync(mkdtempSync(join(tmpdir(), "estate-")));
after(() => rmSync(work, { recursive: true, force: true }));

export function write(root, path, text) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}
const run = (folder, env, program, ...args) => {
  const { status, stdout, stderr } = spawnSync(program, args, { cwd: folder, encoding: "utf8", env: { ...process.env, ...env }, maxBuffer: 2 ** 28 });
  return { status, text: `${stdout}${stderr}` };
};
const must = (folder, ...words) => {
  const { status, text } = run(folder, {}, ...words);
  assert.equal(status, 0, `${words.join(" ")}\n${text}`);
  return text.trim();
};
export const git = (folder, ...args) => must(folder, "git", ...args);

const row = (label, title, text, more = "") => `- [ ] **${label}. ${title}.** ${text} **Source**: PLAN_WEB.md ${label}. **Owner**: Claude Code. **Model**: Sonnet. **Size**: ~3 files. **Repository**: supervisor.${more}`;
const SET = " **Wave set**: brent W1 pages.";
export const BOARD = `# NEXT: the open work

The facts of \`src/hours.js\` that the rows share.

## Roadmaps

**Default roadmap**: intent.

- \`intent\`: what \`INTENT.md\` asks for.
- \`later\`: what comes after it.

## In flight

${row("WEB2", "The page on a phone", "Correct `src/hours.js:12` and `src/style.css`, and read `docs/looks.md`.")}

## Machine-only

${row("WEB4", "The days", "Run `bin/in supervisor npm test` after a change of `.github/workflows/check.yml`.", SET)}
${row("WEB3", "The map", "It starts in `src/map.js`, which is not there yet. See src/style.css too.", SET)}
${row("SRV1", "The server", "The plan is [the server](PLAN_SERVER_v2.md#tasks), and the looks are [here](docs/looks.md).")}

## Machine-ask

- [ ] **ACC1. Sign in.** Run \`bin/state board\`. **Source**: PLAN_SERVER_v2.md. **Owner**: Operator. **Repository**: supervisor.

## Human-driven

- [ ] **ACC2. Say the hours.** The owner writes them in \`data/hours.json\`. **Owner**: Operator. **Repository**: supervisor.

## Blocked

- [ ] **SRV2. The address.** **Blocked** on: the operator's choice of a name. **Owner**: Operator. **Repository**: supervisor.

## Discipline

- A row leaves the board in the turn that closes it.
`;
const task = (label, more = "", mark = " ") => `- [${mark}] **${label}. A task.** It changes \`src/hours.js\`. **Serves**: C1.${more} **Proof**: \`npm test\`. **Owner**: Claude Code. **Model**: Sonnet. **Size**: ~2 files. **Repository**: supervisor.`;
export const FILES = {
  "NEXT.md": BOARD,
  "INTENT.md": "# Intent\n\nA page with the hours.\n\n## Acceptance criteria\n\n- [ ] C1. A visitor reads the hours of `data/hours.json`.\n",
  "PLAN_WEB.md": `# PLAN: the page\n\n**Roadmap**: intent.\n\n## Operator assertions (verbatim)\n\n> A page with the hours. (operator, 2026-12-29)\n> Keep src/style.css small, as PLAN_WEB.md says.\n\n## Status\n\nStarted.\n\n## The criteria\n\n| Criterion | Its words | Proof | Checked by |\n|---|---|---|---|\n| C1 | A visitor reads the hours of \`data/hours.json\`. | \`node --test test/hours.test.js\` | a test |\n\n## The design\n\n\`\`\`bash\nnode src/hours.js\n\`\`\`\n\n## Tasks\n\n${[task("WEB1", "", "x"), task("WEB2", " **Follows**: WEB1."), task("WEB3"), task("WEB4")].join("\n")}\n`,
  "PLAN_SERVER_v2.md": `# PLAN: the server\n\n**Roadmap**: later.\n\n## Status\n\nIt follows \`PLAN_WEB.md\`, and https://github.com/org/app/blob/main/PLAN_WEB.md shows it.\n\n## Tasks\n\n${[task("SRV1", " **Follows**: WEB2."), task("SRV2")].join("\n")}\n`,
  "WAVE_SET_BRENT.md": "# WAVE SET: brent\n\n## Status\n\ndefined 2026-12-30\n\n## The set\n\nWEB3 and WEB4 of `PLAN_WEB.md`.\n\n## Waves\n\n### supervisor\n\n**W1. Pages**\n\n| Lane | Tasks in order | Model | Files |\n|---|---|---|---|\n| pages | WEB3, WEB4 | Sonnet | src/, `docs/` |\n\nState: pending\n",
  "plans/archive/PLAN_OLD.md": "# PLAN: old\n\n- [x] **OLD1. Done.** See [the looks](../../docs/looks.md) and [the page](../../PLAN_WEB.md).\n",
  "plans/strategy/PLAN_MONEY.md": "# PLAN: money\n",
  "plans/picture.png": Buffer.from([137, 80, 78, 71, 0, 255]),
  "src/hours.js": "export const hours = [];\n",
  "src/style.css": "body {}\n",
  "docs/looks.md": "# Looks\n\nThe task is in PLAN_WEB.md.\n",
  "data/hours.json": "{}\n",
  "test/hours.test.js": 'import test from "node:test";\ntest("hours", () => {});\n',
  "measures/daily.jsonl": "",
};

const agentic = (folder, ...args) => must(folder, process.execPath, join(PACKAGE, "bin/agentic-lib.js"), ...args);
const gitHubOf = (name, visibility) => {
  const world = newGitHub();
  Object.assign(world.repo, { full_name: name, private: visibility === "private", visibility, created_at: "2026-01-01T00:00:00Z" });
  return world;
};
const facts = (folder, more = "") => `[supervisor]\nfolder = "${folder}"\ngithub = "org/${folder}"\nvisibility = "public"\ndirect_to_main = "docs"\ncheck = "npm test"\n${more}`;

// The bare repositories that each world starts with: the template, the repository that stands alone, and a supervisor with one product.
const seeds = join(work, "seeds");
function seed(name, files, ...parts) {
  const folder = join(work, "checkouts", name);
  mkdirSync(folder, { recursive: true });
  git(folder, "init", "-q", "-b", "main");
  for (const [path, text] of Object.entries(files)) write(folder, path, text);
  agentic(folder, "init");
  if (parts.length) agentic(folder, "add", ...parts);
  write(folder, "CLAUDE.md", readFileSync(join(folder, "CLAUDE.md"), "utf8").replace("## The files of the kit", "## This project\n\nNothing is built here yet.\n\n## The files of the kit"));
  write(folder, "package.json", readFileSync(join(folder, "package.json"), "utf8").replace('"scripts": {', '"scripts": {\n    "test": "npm run test:kit",'));
  git(folder, "add", "-A");
  git(folder, "commit", "-q", "-m", "first");
  git(work, "clone", "-q", "--bare", folder, join(seeds, `${name}.git`));
}
seed("maker/template", { "repositories.toml": facts("template").replaceAll("org/", "maker/") });
seed("org/app", { ...FILES, "repositories.toml": facts("app", 'site = "www.example.com"\nproduct = "The hours"\nworktrees = ".claude/worktrees"\n') }, "estate");
seed("org/boss", { "repositories.toml": `${facts("boss")}\n[app]\nfolder = "app"\ngithub = "org/app"\n` }, "estate");

// One world: `here` is the checkout of `name`, with the folder beside it free.
let count = 0;
export function makeWorld(name = "app") {
  const root = join(work, `world-${++count}`);
  const github = join(root, "github");
  cpSync(seeds, github, { recursive: true });
  const here = join(root, "work", name);
  mkdirSync(dirname(here), { recursive: true });
  git(root, "clone", "-q", join(github, `org/${name}.git`), here);
  git(here, "config", "core.hooksPath", ".githooks");
  const state = join(github, "world.json");
  write(github, "world.json", JSON.stringify({ made: [], fresh: newGitHub() }));
  for (const [one, visibility] of [["maker/template", "public"], ["org/app", "public"], ["org/boss", "public"]]) write(github, `${one.replace("/", "%")}.json`, JSON.stringify(gitHubOf(one, visibility)));
  for (const [program, line] of [["gh", `"${join(import.meta.dirname, "gh.mjs")}" "$@"`], ["npx", `"${join(PACKAGE, "bin/agentic-lib.js")}" "\${@:4}"`]]) {
    write(root, `programs/${program}`, `#!/bin/bash\nexec "${process.execPath}" ${line}\n`);
    chmodSync(join(root, "programs", program), 0o755);
  }
  // git as it is, but for two things of a test. `before` runs a script once, before the first push to a repository. `stop` kills the
  // program that started the command, after the write with that number: a clone, a move of a checkout, or a push.
  const gitProgram = must(root, "which", "git");
  write(
    root,
    "programs/git",
    `#!/bin/bash
here=$(dirname "$0")
writes=
for word in "$@"; do case $word in clone | merge | push) writes=$word ;; esac; done
if [ "$writes" = push ] && [ -f "$here/before" ] && [ "$(basename "$2")" = "$(cat "$here/before-of")" ]; then
  mv "$here/before" "$here/ran"
  (unset $(${gitProgram} rev-parse --local-env-vars); bash "$here/ran") >&2
fi
"${gitProgram}" "$@"
status=$?
if [ -z "$IS_GITHUB" ] && [ -n "$writes" ] && [ $status = 0 ] && [ -f "$here/stop" ] && [ "$(ps -o comm= -p $PPID)" != bash ]; then
  echo x >>"$here/count"
  [ "$(wc -l <"$here/count")" -lt "$(cat "$here/stop")" ] || kill -9 $PPID
fi
exit $status
`,
  );
  chmodSync(join(root, "programs/git"), 0o755);
  const env = { PATH: `${join(root, "programs")}${delimiter}${process.env.PATH}`, FAKE_GITHUB: github, SKIP_PUSH_TESTS: "1" };
  return {
    here,
    beside: (other) => join(root, "work", other),
    bare: (other) => join(github, `org/${other}.git`),
    // Changes what GitHub says, or what it refuses.
    set: (more) => writeFileSync(state, JSON.stringify({ ...JSON.parse(readFileSync(state, "utf8")), ...more })),
    made: () => JSON.parse(readFileSync(state, "utf8")).made,
    settings: (other) => JSON.parse(readFileSync(join(github, `org%${other}.json`), "utf8")),
    // The server refuses each push to this repository, as a rule of GitHub does.
    lock(other, on = true) {
      const hook = join(github, `org/${other}.git/hooks/pre-receive`);
      if (!on) return rmSync(hook);
      write(dirname(hook), "pre-receive", "#!/bin/sh\necho 'a rule of the server' >&2\nexit 1\n");
      chmodSync(hook, 0o755);
    },
    before(_push, other, script, more) {
      write(root, "programs/before", script);
      write(root, "programs/before-of", other);
      Object.assign(env, more);
    },
    stopAfter(count) {
      for (const name of ["stop", "count"]) rmSync(join(root, "programs", name), { force: true });
      if (count) write(root, "programs/stop", String(count));
    },
    run: (folder, more, ...words) => run(folder, { ...env, ...more }, ...words),
    spawn: (...words) => run(here, env, process.execPath, join(here, "bin/spawn-repository"), ...words),
    agentic,
  };
}
export const textAt = (repository, path) => {
  const { status, text } = run(repository, {}, "git", "show", `main:${path}`);
  return status === 0 ? text : null;
};
export const filesOf = (repository) => git(repository, "ls-tree", "-r", "--name-only", "main").split("\n");
export const isThere = existsSync;
