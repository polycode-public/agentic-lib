// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The hooks of git, in a repository of their own. A small program stands in the place of gitleaks: it finds a secret in
// each change that holds the word SEEDED.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, test } from "node:test";
import { HERE } from "../../lib/repositories.mjs";

const work = mkdtempSync(join(tmpdir(), "githooks-"));
after(() => rmSync(work, { recursive: true, force: true }));

const GITLEAKS = `#!/bin/sh
for last; do :; done
staged=no; opts=HEAD
for arg; do case $arg in --staged) staged=yes ;; --log-opts=*) opts=\${arg#--log-opts=} ;; esac; done
if [ $staged = yes ]; then text=$(git diff --cached); else text=$(git log -p $opts); fi
echo "$text" | grep -q '^+.*SEEDED' || exit 0
printf '[{\\n "RuleID": "a-rule",\\n "Secret": "REDACTED",\\n "File": "key.txt"\\n}]\\n' > "$last"
exit 1
`;
mkdirSync(join(work, "bin"));
writeFileSync(join(work, "bin/gitleaks"), GITLEAKS, { mode: 0o755 });

const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
const env = { ...clean, PATH: `${join(work, "bin")}${delimiter}${process.env.PATH}`, GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const here = join(work, "here");
const run = (args, more = {}) => {
  const { status, stdout, stderr } = spawnSync("git", ["-C", here, ...args], { encoding: "utf8", env: { ...env, ...more } });
  return { ok: status === 0, text: stdout + stderr };
};
const good = (...args) => {
  const { ok, text } = run(args);
  assert.ok(ok, text);
  return text;
};
// `check` notes each run, and says which repository its variables name. It fails when the file `broken` is there.
const checksRun = () => existsSync(join(work, "ran"));
const commit = (file, text) => {
  writeFileSync(join(here, file), text);
  good("add", file);
  return run(["commit", "-q", "-m", file]);
};
const push = (more, ...args) => {
  rmSync(join(work, "ran"), { force: true });
  return run(["push", "-q", "origin", ...(args.length ? args : ["main"])], more);
};

mkdirSync(here);
spawnSync("git", ["init", "-q", "--bare", join(work, "origin.git")], { env });
good("init", "-q", "-b", "main");
good("remote", "add", "origin", join(work, "origin.git"));
cpSync(join(HERE, ".githooks"), join(here, ".githooks"), { recursive: true });
good("config", "core.hooksPath", ".githooks");
writeFileSync(join(here, "check.sh"), `echo "dir=$GIT_DIR" > '${work}/ran'\n[ ! -f broken ]\n`);
writeFileSync(join(here, "repositories.toml"), '[app]\ncheck = "false"\n\n[supervisor]\ncheck = "sh check.sh"\n');
good("add", ".");
good("commit", "-q", "-m", "first");

test("a commit with a secret is refused with its rule and its path, and never its value", () => {
  const { ok, text } = commit("key.txt", "SEEDED value\n");
  assert.equal(ok, false);
  assert.match(text, /rule a-rule {2}path key\.txt/);
  assert.doesNotMatch(text, /SEEDED/);
  good("rm", "-q", "-f", "key.txt");
});

test("with no gitleaks a commit passes, and the hook says that it did not look", () => {
  const { stderr, status } = spawnSync("/bin/sh", [join(here, ".githooks/secret-scan.sh"), "staged"], { encoding: "utf8", cwd: here, env: { ...env, PATH: "" } });
  assert.equal(status, 0);
  assert.match(stderr, /gitleaks is not installed, so this check did not run/);
});

test("a push runs the check of this repository, without git's own variables", () => {
  assert.equal(push().ok, true);
  assert.ok(checksRun());
  assert.ok(commit("a.js", "1\n").ok);
  assert.equal(push({ GIT_DIR: join(here, ".git") }).ok, true);
  assert.equal(spawnSync("cat", [join(work, "ran")], { encoding: "utf8" }).stdout, "dir=\n");
});

test("a push of Markdown and measures alone, or of a deletion, runs no check", () => {
  commit("a.md", "x\n");
  assert.equal(push().ok, true);
  mkdirSync(join(here, "measures"));
  commit("measures/daily.jsonl", "{}\n");
  assert.equal(push().ok, true);
  assert.equal(checksRun(), false);
  good("push", "-q", "origin", "main:refs/heads/old");
  assert.equal(push({}, "--delete", "old").ok, true);
  assert.equal(checksRun(), false);
});

test("a check that fails stops the push, also of a new branch, and SKIP_PUSH_TESTS=1 leaves the check out", () => {
  commit("broken", "x\n");
  const { ok, text } = push({}, "main:refs/heads/claude/x");
  assert.equal(ok, false);
  assert.match(text, /refused, because "sh check\.sh" failed/);
  assert.equal(push({ SKIP_PUSH_TESTS: "1" }).ok, true);
  assert.equal(checksRun(), false);
});

test("a push with a secret is refused, also when the check is left out", () => {
  writeFileSync(join(here, "key.txt"), "SEEDED\n");
  good("add", "key.txt");
  good("commit", "-q", "--no-verify", "-m", "a secret");
  const { ok, text } = push({ SKIP_PUSH_TESTS: "1" });
  assert.equal(ok, false);
  assert.match(text, /secret-scan: refused, push changes hold a secret/);
});
