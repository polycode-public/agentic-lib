// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The hook that reads each push, in a workspace of its own: a supervisor with two repositories beside it, and a repository
// that stands alone.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { HERE } from "../../lib/repositories.mjs";

const workspace = mkdtempSync(join(tmpdir(), "guard-push-"));
after(() => rmSync(workspace, { recursive: true, force: true }));

const git = (folder, ...args) =>
  execFileSync("git", ["-C", folder, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], {
    stdio: "pipe",
  });
// `agentic-lib check` names a hook that is gone, so these tests do not.
const HOOK = ".claude/hooks/guard-push.mjs";
const options = { skip: !existsSync(join(HERE, HOOK)) && `there is no ${HOOK}` };
const supervisor = join(workspace, "factory");
// Its folder has another name than its table says, as a clone can have.
const alone = join(workspace, "clone");
for (const place of [supervisor, alone]) for (const file of [HOOK, "lib/repositories.mjs"]) if (existsSync(join(HERE, file))) cpSync(join(HERE, file), join(place, file));
writeFileSync(join(alone, "repositories.toml"), '[supervisor]\nfolder = "alone"\ngithub = "org/alone"\ndirect_to_main = "docs"\n');
writeFileSync(
  join(supervisor, "repositories.toml"),
  '[supervisor]\nfolder = "factory"\ngithub = "org/factory"\ndirect_to_main = "all"\n\n[app]\nfolder = "app"\ngithub = "org/app"\ndirect_to_main = "docs"\n\n[site]\nfolder = "site"\ngithub = "org/site"\ndirect_to_main = "docs"\n',
);

// A repository whose main is one commit ahead of origin, with the given file in that commit.
function repository(folder, file) {
  const path = join(workspace, folder);
  mkdirSync(path, { recursive: true });
  git(path, "init", "-q", "-b", "main");
  git(path, "commit", "-q", "--allow-empty", "-m", "first");
  execFileSync("git", ["clone", "-q", "--bare", path, `${path}.git`], { stdio: "pipe" });
  git(path, "remote", "add", "origin", `${path}.git`);
  git(path, "fetch", "-q", "origin");
  mkdirSync(dirname(join(path, file)), { recursive: true });
  writeFileSync(join(path, file), "x");
  git(path, "add", file);
  git(path, "commit", "-q", "-m", "second");
}
repository("app", "src/code.js");
repository("site", "docs/page.md");
repository("worktrees-app/ops-x", "src/code.js");

function answer(command, cwd = supervisor, home = supervisor) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(home, HOOK)], {
    input: JSON.stringify({ tool_input: { command }, cwd }),
    encoding: "utf8",
  });
  assert.equal(status, 0, stderr);
  return stdout ? JSON.parse(stdout).hookSpecificOutput : { permissionDecision: "none" };
}
const guard = (...args) => answer(...args).permissionDecision;

const APP = "../app";
const SITE = "../site";

const refused = {
  "code to a sibling's main by -C": `git -C ${APP} push origin main`,
  "code to a sibling's main by an absolute folder": `git -C ${join(workspace, "app")} push origin main`,
  "code to a sibling's main after a cd": `cd ${APP} && git push origin main`,
  "code to a sibling's main from its worktree": `git -C ../worktrees-app/ops-x push origin HEAD:main`,
  "code by HEAD:main": `git -C ${APP} push origin HEAD:main`,
  "code by refs/heads/main": `git -C ${APP} push origin HEAD:refs/heads/main`,
  "code with no branch named, on main": `git -C ${APP} push`,
  "code with no branch named and a comment after it": `git -C ${APP} push # x`,
  "code with a comment after the branch": `git -C ${APP} push origin main # docs only`,
  "code by --all": `git -C ${APP} push --all origin`,
  "code behind an environment variable": `GIT_SSH_COMMAND="ssh -i key" git -C ${APP} push origin main`,
  "code inside a subshell": `(git -C ${APP} push origin main)`,
  "a folder in a variable": 'git -C "$repo" push origin main',
  "docs to main behind another command": `git -C ${SITE} commit -m x && git -C ${SITE} push origin main`,
  "a forced push": `git -C ${APP} push --force origin claude/x`,
  "a forced push by a plus sign": `git -C ${APP} push origin +claude/x`,
  "a leased push to main": `git -C ${APP} push --force-with-lease origin main`,
  "the deletion of main on origin": `git -C ${APP} push origin --delete main`,
  "the deletion of main by a colon": `git -C ${APP} push origin :main`,
  "the deletion of main here": `git -C ${APP} branch -D main`,
  "an interactive rebase": `git -C ${APP} rebase -i origin/main`,
  "the hooks turned off": `git -C ${APP} -c core.hooksPath=/dev/null push origin claude/x`,
};
for (const [name, command] of Object.entries(refused)) {
  test(`refuses ${name}`, options, () => assert.equal(guard(command), "deny"));
}

const allowed = {
  "docs to a sibling's main": `git -C ${SITE} push origin main`,
  "docs with a comment after the branch": `git -C ${SITE} push origin main # docs only`,
  "any file to the supervisor's main": "git push origin main",
};
for (const [name, command] of Object.entries(allowed)) {
  test(`allows ${name}`, options, () => assert.equal(guard(command), "allow"));
}

const untouched = {
  "a branch push": `git -C ${APP} push -u origin claude/x`,
  "a leased push of a branch": `git -C ${APP} push --force-with-lease origin claude/x`,
  "the deletion of a branch": `git -C ${APP} push origin --delete claude/x`,
  "a read": `git -C ${APP} log --oneline -3 && git status`,
  "a commit message that names a push": `git -C ${APP} commit -m "Say why git push origin main is refused"`,
  "a heredoc that names a push": `cat > note.txt <<'E'\ngit -C ${APP} push --force origin main\nE`,
};
for (const [name, command] of Object.entries(untouched)) {
  test(`has no opinion on ${name}`, options, () => assert.equal(guard(command), "none"));
}

test("reads the folder of the call when the command names none", options, () => {
  assert.equal(guard("git push origin main", join(workspace, "app")), "deny");
  assert.equal(guard("git push origin main", join(workspace, "site")), "allow");
});

test("reads the commit that a push puts on main, and not the one that is checked out", options, () => {
  const site = join(workspace, "site");
  git(site, "switch", "-q", "-c", "claude/x");
  writeFileSync(join(site, "code.js"), "x");
  git(site, "add", "code.js");
  git(site, "commit", "-q", "-m", "code");
  assert.equal(guard("git -C ../site push origin main"), "allow", "main has a document alone, and the branch has code");
  git(site, "switch", "-q", "main");
  assert.equal(guard("git -C ../site push origin claude/x:main"), "deny");
  assert.equal(guard("git -C ../site push origin main claude/x:refs/heads/main"), "deny");
});

test("in a repository that stands alone, the board and the measures go to main, and code and the facts do not", options, () => {
  const cases = { "NEXT.md": "allow", "measures/daily.jsonl": "allow", "measures/documents-checked.tsv": "allow", ".claude/skills/new-cloud-session/pool-supervisor.txt": "allow", "src/code.js": "deny", "facts.toml": "deny" };
  repository("clone", "README.md");
  for (const [file, expected] of Object.entries(cases)) {
    git(alone, "reset", "-q", "--hard", "origin/main");
    mkdirSync(dirname(join(alone, file)), { recursive: true });
    writeFileSync(join(alone, file), "changed");
    git(alone, "add", "-f", file);
    git(alone, "commit", "-q", "-m", file);
    for (const command of ["git push origin main", "git push origin main # this repository", "git -C . push origin HEAD:main"]) assert.equal(guard(command, alone, alone), expected, `${file}: ${command}`);
    assert.equal(guard("git push -u origin claude/x", alone, alone), "none");
  }
  git(alone, "update-ref", "-d", "refs/remotes/origin/main");
  assert.match(answer("git push origin main", alone, alone).permissionDecisionReason, /Run git fetch origin main first/);
});
