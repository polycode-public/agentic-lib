// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The commands of new-cloud-session.sh in an estate of its own: a repository `app` with workers beside a supervisor. A folder
// of bare repositories stands in the place of GitHub, and a program answers for `gh`.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, test } from "node:test";
import { HERE, readRepositories } from "../../lib/repositories.mjs";

const SKILL = ".claude/skills/new-cloud-session";
const work = mkdtempSync(join(tmpdir(), "worker-kit-"));
after(() => rmSync(work, { recursive: true, force: true }));

const factory = join(work, "factory");
const app = join(work, "app");
const bare = join(work, "org/app-cloud-anvil.git");
const pool = join(factory, SKILL, "pool-app.txt");
mkdirSync(join(work, "programs"));
// It says that each repository is there, and creates none.
writeFileSync(join(work, "programs/gh"), '#!/bin/sh\ncase "$*" in *actions/permissions*--jq*) echo false ;; *contents*) echo "HTTP 404" >&2; exit 1 ;; "api repos/"*) [ -d "$HUB/${2#repos/}.git" ] ;; esac\n');
chmodSync(join(work, "programs/gh"), 0o755);
writeFileSync(join(work, "task.md"), "task: ab1\n");

const person = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const env = { ...process.env, ...person, HOME: work, HUB: work, PATH: `${join(work, "programs")}${delimiter}${process.env.PATH}`, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.${work}/.insteadOf`, GIT_CONFIG_VALUE_0: "git@github.com:" };
const git = (folder, ...args) => execFileSync("git", ["-C", folder, ...args], { encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"] }).trim();
function script(...args) {
  const { status, stdout, stderr } = spawnSync("bash", [join(factory, SKILL, "new-cloud-session.sh"), ...args], { encoding: "utf8", env, cwd: work });
  return { status, stdout, text: `${stdout}${stderr}` };
}
function works(...args) {
  const { status, stdout, text } = script(...args);
  assert.equal(status, 0, text);
  return stdout;
}

for (const part of [`${SKILL}/new-cloud-session.sh`, `${SKILL}/names`, "lib/pools.sh", "worker"]) cpSync(join(HERE, part), join(factory, part), { recursive: true });
writeFileSync(join(factory, "repositories.toml"), '[supervisor]\nfolder = "factory"\ngithub = "org/factory"\n\n[app]\nfolder = "app"\ngithub = "org/app"\nworkers = "app-cloud"\nworker_setup = "CLAUDE.md"\n\n[site]\nfolder = "site"\ngithub = "org/site"\nworkers = "site-cloud"\nworker_setup = "CLAUDE.md"\n');
writeFileSync(pool, "# The pool\nanvil\n");
mkdirSync(bare, { recursive: true });
mkdirSync(app);
writeFileSync(join(app, "README.md"), "app\n");
git(bare, "init", "-q", "--bare", "-b", "main");
for (const folder of [factory, app]) {
  git(folder, "init", "-q", "-b", "main");
  git(folder, "add", "-A");
  git(folder, "commit", "-q", "-m", "The first");
}
git(app, "remote", "add", "origin", "git@github.com:org/app.git");
git(app, "update-ref", "refs/remotes/origin/main", "HEAD");

test("the kit is one commit, a second push of it changes nothing, and a task stays beside it", () => {
  assert.match(works("--repo", "app", "kit", "anvil"), /^kit: \w+ on the collab branch/m);
  assert.match(works("--repo", "app", "kit", "anvil"), /^kit: current/m);
  works("--repo", "app", "post", "anvil", join(work, "task.md"));
  assert.match(works("--repo", "app", "kit", "anvil"), /^kit: current/m);
  const files = git(bare, "ls-tree", "-r", "--name-only", "collab").split("\n");
  assert.deepEqual(files, [".collab/anvil.md", ...readdirSync(join(factory, "worker")).sort().map((file) => `.collab/worker/${file}`)]);
  assert.equal(git(bare, "show", "collab:.collab/worker/WORKER.md"), readFileSync(join(factory, "worker/WORKER.md"), "utf8").trim());
  assert.equal(git(bare, "rev-list", "--count", "collab"), "2");
});

test("a command with no repository, or with one that has no workers, is refused", () => {
  for (const args of [["--dry-run"], ["--repo", "supervisor", "--dry-run"]]) assert.match(script(...args).text, /--repo is needed/);
});

test("a pool with no file takes its first name from the list for any repository, and no name of another pool", () => {
  const [first, second] = readFileSync(join(factory, SKILL, "names/worker-any.txt"), "utf8").split("\n").filter((line) => line && !line.startsWith("#"));
  mkdirSync(join(work, "site"));
  git(join(work, "site"), "init", "-q", "-b", "main");
  git(join(work, "site"), "commit", "-q", "--allow-empty", "-m", "one");
  git(join(work, "site"), "remote", "add", "origin", "git@github.com:org/site.git");
  git(join(work, "site"), "update-ref", "refs/remotes/origin/main", "HEAD");
  const next = () => works("--repo", "site", "--dry-run").match(/the next code name is (\w+)/)[1];
  assert.equal(next(), first);
  appendFileSync(pool, `${first}\n`);
  assert.equal(next(), second);
  assert.equal(existsSync(join(factory, SKILL, "pool-site.txt")), false, "a dry run writes no pool");
});

test("without the parts relay and aws, their commands name the part, and nothing else speaks of the relay", () => {
  assert.match(script("relay-url").text, /the part relay gives it/);
  assert.match(script("relay-key").text, /the part relay gives it/);
  assert.match(script("--repo", "app", "creds", "anvil").text, /the part aws gives it/);
  assert.doesNotMatch(script("--repo", "app", "kit", "anvil").text, /relay/);
});

test("a worker starts in the environment that the command keeps", () => {
  assert.equal(script("environment", "x").status, 2);
  works("environment", "env_abc123");
  const words = execFileSync("bash", ["-c", `. "${factory}/lib/pools.sh"; worker_launch app anvil some-model low; printf '%s\\n' "\${WORKER_LAUNCH[@]}"`], { encoding: "utf8", env }).trim().split("\n");
  assert.deepEqual(words.slice(0, 9), ["claude", "--model", "some-model", "--effort", "low", "--permission-mode", "auto", "--settings", JSON.stringify({ remote: { defaultEnvironmentId: "env_abc123" } })]);
  assert.deepEqual(words.slice(9, 12), ["--name", "app anvil", "--cloud"]);
  for (const name of ["start-workers.sh", "new-cloud-session.sh"]) assert.match(readFileSync(join(HERE, SKILL, name), "utf8"), /^ *worker_launch .*$[^]*"\$\{WORKER_LAUNCH\[@\]\}"/m, name);
});

test("the key cloud_environment comes before the file, and the command writes no second place", () => {
  const toml = join(factory, "repositories.toml");
  const before = readFileSync(toml, "utf8");
  const id = () => spawnSync("bash", ["-c", `. "${factory}/lib/pools.sh"; environment_id`], { encoding: "utf8", env });
  works("environment", "env_file");
  const kept = readFileSync(join(factory, SKILL, "environment.txt"), "utf8");
  assert.equal(id().stdout, "env_file\n");
  writeFileSync(toml, before.replace("[supervisor]\n", '[supervisor]\ncloud_environment = "env_key"\n'));
  assert.equal(id().stdout, "env_key\n");
  assert.match(script("environment", "env_other").text, /comes before the file/);
  works("environment", "env_key");
  assert.equal(readFileSync(join(factory, SKILL, "environment.txt"), "utf8"), kept);
  writeFileSync(toml, before.replace("[supervisor]\n", '[supervisor]\ncloud_environment = "prod"\n'));
  assert.match(id().stderr, /repositories\.toml does not hold an env_/);
  writeFileSync(toml, before);
});

test("a worker whose file of the relay has one line signs with the default namespace of the relay", async () => {
  const { folder } = readRepositories().supervisor;
  const text = readFileSync(join(HERE, "worker/WORKER.md"), "utf8");
  const lines = text.match(/^\{ read -r url; read -r namespace; \}.*\n(?:.*namespace=.*\n)?/m)[0];
  const namespaceOf = (file, name) => execFileSync("bash", ["-c", `git() { printf '${file}'; }\n${lines.replace(`'${folder}'`, `'${name}'`)}printf '%s %s' "$url" "$namespace"`], { encoding: "utf8" });
  assert.equal(namespaceOf("https://relay\\nold-name\\n", "app"), "https://relay old-name");
  const cases = { "app": "app-collab", "my.site_2": "my-site-2-collab", "2048": "r-2048-collab", ".github": "github-collab", [`${"a".repeat(39)}.b`]: `${"a".repeat(39)}-collab`, ["a".repeat(60)]: `${"a".repeat(40)}-collab` };
  for (const [name, expected] of Object.entries(cases)) assert.equal(namespaceOf("https://relay\\n", name), `https://relay ${expected}`, name);
  // The relay's own rule, where its part is.
  const names = join(HERE, "lib/relay/names.mjs");
  if (existsSync(names)) {
    const { relayNamesOf } = await import(names);
    for (const [name, expected] of Object.entries(cases)) assert.equal(relayNamesOf({ folder: name }).namespace, expected);
  }
});

test("a repository that stands alone has a pool of its own, and its sessions have the name of its folder", () => {
  const alone = join(work, "clone");
  for (const part of [SKILL, ".claude/skills/collab-loop/collab-loop.sh", "lib/pools.sh", "worker"]) cpSync(join(HERE, part), join(alone, part), { recursive: true });
  writeFileSync(join(alone, "repositories.toml"), '[supervisor]\nfolder = "alone"\ngithub = "org/alone"\nworkers = "alone-cloud"\nworker_setup = "CLAUDE.md"\n');
  writeFileSync(join(alone, SKILL, "pool-supervisor.txt"), "anvil\n");
  writeFileSync(join(alone, "NEXT.md"), "## In flight\n");
  git(alone, "init", "-q", "-b", "main");
  git(alone, "add", "-A");
  git(alone, "commit", "-q", "-m", "The first");
  for (const name of ["alone", "alone-cloud-anvil"]) execFileSync("git", ["clone", "-q", "--bare", alone, join(work, `org/${name}.git`)], { env, stdio: "pipe" });
  git(alone, "remote", "add", "origin", "git@github.com:org/alone.git");
  git(alone, "fetch", "-q", "origin");
  const from = (file, ...args) => spawnSync("bash", [join(alone, file), "--repo", "supervisor", ...args], { encoding: "utf8", env, cwd: work });
  assert.match(from(`${SKILL}/new-cloud-session.sh`, "kit", "anvil").stdout, /^kit: \w+ on the collab branch of org\/alone-cloud-anvil/m);
  assert.match(from(`${SKILL}/new-cloud-session.sh`, "anvil", "--dry-run").stdout, /^session name: alone anvil$/m);

  // The board moves on main, the worker gets it, and the answer of the worker comes back to this checkout.
  git(alone, "commit", "-q", "--allow-empty", "-m", "A row");
  git(alone, "push", "-q", "origin", "main");
  const loop = ".claude/skills/collab-loop/collab-loop.sh";
  assert.match(from(loop, "sync", "anvil").stdout, /^synced anvil: main/);
  const hub = join(work, "org/alone-cloud-anvil.git");
  assert.equal(git(hub, "log", "-1", "--format=%s", "main"), "A row");
  git(hub, "branch", "claude/anvil-ab1", "main");
  assert.match(from(loop, "fetch", "anvil", "AB1").stdout, /^refs\/remotes\/cloud-anvil\/claude\/anvil-ab1 /);
  assert.equal(git(alone, "branch", "--show-current"), "main");
});

test("a name of workers that a worker cannot know is refused", () => {
  const file = join(factory, "repositories.toml");
  const before = readFileSync(file, "utf8");
  writeFileSync(file, before.replace('"app-cloud"', '"app-workers"'));
  assert.match(script("--repo", "app", "kit", "anvil").text, /ends with -cloud/);
  writeFileSync(file, before);
});
