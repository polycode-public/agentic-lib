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
writeFileSync(join(work, "programs/gh"), '#!/bin/sh\ncase "$*" in *installations*repository_selection*) [ -n "$APP_HAS" ] || { echo "HTTP 403" >&2; exit 1; }; echo "{\\"repository_selection\\":\\"$APP_HAS\\",\\"suspended_at\\":null,\\"created_at\\":\\"2026-10-01T00:00:00Z\\"}" ;; *installations*) echo https://example.com/the-app ;; *actions/permissions*--jq*) echo false ;; *contents*) echo "HTTP 404" >&2; exit 1 ;; "api repos/"*) [ -d "$HUB/${2#repos/}.git" ] ;; esac\n');
chmodSync(join(work, "programs/gh"), 0o755);
writeFileSync(join(work, "task.md"), "task: ab1\n");

const person = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const env = { ...process.env, ...person, HOME: work, HUB: work, PATH: `${join(work, "programs")}${delimiter}${process.env.PATH}`, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.${work}/.insteadOf`, GIT_CONFIG_VALUE_0: "git@github.com:" };
const git = (folder, ...args) => execFileSync("git", ["-C", folder, ...args], { encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"] }).trim();
// The tests can run in a session in the cloud, where the program starts no worker with a repository of its own.
delete env.CLAUDE_CODE_REMOTE_SESSION_ID;
function script(...args) {
  const { status, stdout, stderr } = spawnSync("bash", [join(factory, SKILL, "new-cloud-session.sh"), ...args], { encoding: "utf8", env, cwd: work });
  return { status, stdout, text: `${stdout}${stderr}` };
}
function works(...args) {
  const { status, stdout, text } = script(...args);
  assert.equal(status, 0, text);
  return stdout;
}

for (const part of [`${SKILL}/new-cloud-session.sh`, `${SKILL}/names`, "lib/pools.sh", "lib/state", "worker"]) cpSync(join(HERE, part), join(factory, part), { recursive: true });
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
  // The path of a task file is from the folder of the person, and git reads it from another one.
  writeFileSync(join(work, "task.md"), "task: ab2\n");
  works("--repo", "app", "post", "anvil", "task.md");
  assert.equal(git(bare, "show", "collab:.collab/anvil.md"), "task: ab2");
  assert.match(works("--repo", "app", "kit", "anvil"), /^kit: current/m);
  const files = git(bare, "ls-tree", "-r", "--name-only", "collab").split("\n");
  assert.deepEqual(files, [".collab/anvil.md", ...readdirSync(join(factory, "worker")).sort().map((file) => `.collab/worker/${file}`)]);
  assert.equal(git(bare, "show", "collab:.collab/worker/WORKER.md"), readFileSync(join(factory, "worker/WORKER.md"), "utf8").trim());
  assert.equal(git(bare, "rev-list", "--count", "collab"), "3");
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

test("a new work repository asks for a visit to the Claude app, but not when GitHub says that the app has each repository", () => {
  const name = readFileSync(join(factory, SKILL, "names/worker-any.txt"), "utf8").split("\n").findLast((line) => /^[a-z]+$/.test(line));
  const first = () => works("--repo", "app", name, "--dry-run").split("\n").filter((line) => line.startsWith("  1. "));
  assert.deepEqual(first(), [`  1. Open https://example.com/the-app, under 'Repository access' add app-cloud-${name}, and click Save.`]);
  try {
    env.APP_HAS = "all";
    assert.deepEqual(first(), [`  1. None on GitHub: the Claude app has app-cloud-${name}. org gave the app all its repositories.`]);
    // The app has some repositories, and the log cannot be read.
    env.APP_HAS = "selected";
    assert.match(first()[0], /Open https:\/\/example\.com\/the-app/);
  } finally {
    delete env.APP_HAS;
  }
});

test("a worker reads from git which task is next: at its start, after a restart and after each task", () => {
  const text = readFileSync(join(HERE, "worker/WORKER.md"), "utf8");
  const look = text.match(/^cn=<codename>\ngit fetch[^]*?queue: none[^]*?\n(?=```)/m)?.[0].replace("<codename>", "anvil");
  assert.ok(look, "WORKER.md looks for a queue at the start");
  const origin = join(work, "queue.git");
  const clone = join(work, "queue");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin], { env });
  execFileSync("git", ["init", "-q", "-b", "collab", clone], { env });
  git(clone, "remote", "add", "origin", origin);
  const commit = (time, ...args) => execFileSync("git", ["-C", clone, "commit", "-q", "--allow-empty", ...args], { env: { ...env, GIT_AUTHOR_DATE: time, GIT_COMMITTER_DATE: time } });
  const put = (path, value, time = "2030-01-01T12:00:00Z") => {
    mkdirSync(join(clone, ".collab"), { recursive: true });
    if (value === null) rmSync(join(clone, path));
    else writeFileSync(join(clone, path), value);
    git(clone, "add", "-A");
    commit(time, "-m", path);
    git(clone, "push", "-q", "origin", "collab");
  };
  // A commit of the worker on the branch of a task, as its own earlier session left it.
  const answerTask = (task, status) => {
    const isThere = git(clone, "branch", "--list", `claude/anvil-${task}`) !== "";
    git(clone, "switch", "-q", ...(isThere ? [] : ["-c"]), `claude/anvil-${task}`);
    commit("2030-01-01T12:00:00Z", "-m", `${task}\n\nCollab-Status: ${status}`);
    git(clone, "push", "-q", "origin", `claude/anvil-${task}`);
    git(clone, "switch", "-q", "collab");
  };
  const lines = () => execFileSync("bash", ["-c", look], { cwd: clone, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }).trim().split("\n");
  const QUEUE = "task: ab1\nbase: main\nbrief: a\n---\ntask: AB2\nbase: main\nbrief: b\n---\ntask: ab3\nbase: main\nbrief: c\n";
  put(".collab/worker.txt", "the kit\n");
  assert.deepEqual(lines(), ["queue: none"]);
  put(".collab/anvil.md", QUEUE);
  assert.equal(lines().at(-1), "queue: none", "a queue with no lease is nobody's");
  put(".collab/lease", "worker: anvil\n");
  assert.equal(lines().at(-1), "queue: none", "the queue of an earlier worker");
  // The clock of a second coordinator can be behind: the order of the commits counts.
  put(".collab/anvil.md", `${QUEUE}\n`, "2030-01-01T11:00:00Z");
  assert.deepEqual(lines(), ["ab1: new", "ab2: new", "ab3: new", "queue: begin with ab1"]);
  put(".collab/anvil.pub", "the key\n");
  assert.equal(lines().at(-1), "queue: begin with ab1", "its own key changes nothing");

  answerTask("ab1", "done");
  answerTask("ab2", "wip");
  assert.deepEqual(lines(), ["ab1: done", "ab2: wip", "ab3: new", "queue: begin with ab2"], "a restart in the middle goes on with the task that it began");
  answerTask("ab2", "not-done");
  assert.equal(lines().at(-1), "queue: begin with ab3", "a task that it could not do is not done again");
  answerTask("ab3", "done");
  assert.equal(lines().at(-1), "queue: none");
  put(".collab/anvil.md", `${QUEUE}---\ntask: ab4\nbase: main\nbrief: d\n`);
  assert.equal(lines().at(-1), "queue: begin with ab4");
  put(".collab/lease", "worker: anvil\nleased: again\n", "2030-01-01T10:00:00Z");
  assert.equal(lines().at(-1), "queue: none", "the lease is new, and its queue is not there yet");
  put(".collab/lease", null);
  put(".collab/anvil.md", QUEUE);
  assert.equal(lines().at(-1), "queue: none", "the worker is released");
});

test("the text for the worker says what each answer of the queue means, and says it one time", () => {
  const text = readFileSync(join(HERE, "worker/WORKER.md"), "utf8").replace(/\s+/g, " ");
  const start = text.split("## The task message")[0];
  assert.match(start.split("queue: none`:**")[1], /^[^*]*end the turn/);
  assert.equal(start.match(/end the turn/g).length, 1, "only a worker with no queue ends its turn at the start");
  assert.match(text, /`wip`[^.]*git switch -c claude\/<codename>-<row> origin\/claude\/<codename>-<row>/);
  assert.doesNotMatch(text, /with `Collab-Status: done` is done/, "a task with not-done is answered too");
  const [loop] = text.match(/\/loop 10m [^`]*/);
  assert.match(loop, /queue check/, "the loop takes a queue as the start does");
});

test("the text on the two starts begins with the place of the person, explains its words, and dates each figure", () => {
  const text = readFileSync(join(HERE, SKILL, "SKILL.md"), "utf8").split("## Which start")[1].split("\n## ")[0];
  const first = text.split("\n\n").findIndex((block) => block.startsWith("|"));
  assert.match(text.split("\n\n")[first], /^\| Where you are \|/, "the first table is the choice");
  for (const word of ["wave set", "tick", "work repository"]) assert.match(text, new RegExp(`\\*\\*${word}\\*\\* is `), word);
  assert.match(text, /--model[^|]*does not choose the model of the worker/);
  for (const line of text.split("\n").filter((one) => /\d+ seconds|\d,\d{3}/.test(one))) assert.match(line, /\b20\d\d-\d\d-\d\d\b/, line);
});

test("no text says what session tools a cloud session has or lacks, and the program does not either", () => {
  for (const file of [`${SKILL}/SKILL.md`, `${SKILL}/new-cloud-session.sh`, "worker/WORKER.md"]) {
    const text = readFileSync(join(HERE, file), "utf8");
    assert.doesNotMatch(text, /create_session|cannot start `claude --cloud`|has the second alone/, file);
    for (const line of text.split("\n").filter((one) => one.includes("send_message"))) assert.match(line, /Do not use/, file);
  }
});

test("the text on the environment names the variable that uv reads now", () => {
  const head = readFileSync(join(HERE, "worker/environment-setup.sh"), "utf8").split("set -euo pipefail")[0];
  assert.match(head, /^# {3}UV_SYSTEM_CERTS=1 [^]*docs\.astral\.sh\/uv\/reference\/environment/m);
  assert.doesNotMatch(head, /UV_NATIVE_TLS=/);
});

test("the setup leaves a checkout clean, with a lock that git has as it was, and keeps what a person left there", () => {
  const programs = join(work, "setup-programs");
  mkdirSync(programs);
  // uv writes a lock unless it is told to take the one that is there, and makes a folder.
  writeFileSync(join(programs, "uv"), '#!/bin/sh\n[ "$1" = sync ] || { echo "uv 1"; exit 0; }\nmkdir -p app.egg-info; echo x >app.egg-info/PKG-INFO\n[ "$2" = --frozen ] || echo "a lock of today" >uv.lock\n');
  chmodSync(join(programs, "uv"), 0o755);
  const script_ = readFileSync(join(HERE, "worker/environment-setup.sh"), "utf8");
  const start = script_.indexOf("has() {");
  const functions = script_.slice(start, script_.indexOf("# age v", start));
  const install = script_.match(/^install_uv\(\) \{[^]*?^\}/m)[0];
  const last = script_.match(/^if \[ -d \.git \]; then (\w+); else$/m)[1];
  const setup = (folder) => execFileSync("bash", ["-euo", "pipefail", "-c", `${install}\n${functions}\n${last}`], { cwd: folder, encoding: "utf8", env: { ...env, PATH: `${programs}${delimiter}${env.PATH}` }, stdio: ["ignore", "pipe", "pipe"] });
  for (const lock of [null, "a lock of the product\n"]) {
    const folder = mkdtempSync(join(work, "python-"));
    writeFileSync(join(folder, "pyproject.toml"), "[project]\n");
    if (lock) writeFileSync(join(folder, "uv.lock"), lock);
    git(folder, "init", "-q", "-b", "main");
    git(folder, "add", "-A");
    git(folder, "commit", "-q", "-m", "The first");
    writeFileSync(join(folder, "notes.txt"), "of a person\n");
    for (let count = 1; count <= 2; count++) {
      setup(folder);
      assert.equal(git(folder, "status", "--porcelain"), "?? notes.txt", `run ${count}`);
    }
    assert.equal(readFileSync(join(folder, "uv.lock"), "utf8"), lock ?? "a lock of today\n");
    assert.equal(git(folder, "check-ignore", ...(lock ? ["app.egg-info"] : ["uv.lock"])), lock ? "app.egg-info" : "uv.lock");
  }
});

test("a name of workers that a worker cannot know is refused", () => {
  const file = join(factory, "repositories.toml");
  const before = readFileSync(file, "utf8");
  writeFileSync(file, before.replace('"app-cloud"', '"app-workers"'));
  assert.match(script("--repo", "app", "kit", "anvil").text, /ends with -cloud/);
  writeFileSync(file, before);
});
