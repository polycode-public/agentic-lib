// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// repositories.toml with products and without, and the programs that find a folder by it. Each case has a workspace of its own.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { HERE, isAlone, productsAndSupervisor, productsOf, readRepositories, repositoryOf } from "../../lib/repositories.mjs";

const GATHER = ".claude/skills/compact-ready/gather.sh";
const work = realpathSync(mkdtempSync(join(tmpdir(), "repositories-")));
after(() => rmSync(work, { recursive: true, force: true }));

const PERSON = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (folder, ...args) => execFileSync("git", ["-C", folder, "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: "pipe", env: { ...process.env, ...PERSON } }).trim();
const table = (name, folder, more = "") => `[${name}]\nfolder = "${folder}"\ngithub = "org/${folder}"\n${more}\n`;

// A repository with the programs and the text of its repositories.toml, and its first commit.
function repository(path, toml = "") {
  mkdirSync(path, { recursive: true });
  git(path, "init", "-q", "-b", "main");
  if (toml) {
    for (const folder of ["bin", "lib", "ccode"]) cpSync(join(HERE, folder), join(path, folder), { recursive: true });
    writeFileSync(join(path, "repositories.toml"), toml);
    git(path, "add", ".");
  }
  git(path, "commit", "-q", "--allow-empty", "-m", "first");
  return path;
}
const program = (path, name, ...args) => {
  const { status, stdout, stderr } = spawnSync(join(path, name), args, { encoding: "utf8", env: { ...process.env, CCODE_PRINT: "1" } });
  return { status, out: stdout.trim(), err: stderr.trim() };
};

// The folder of the one that stands alone has another name than the file says, as a clone can have.
const alone = repository(join(work, "one/clone"), table("supervisor", "alone"));
const factory = repository(join(work, "many/factory"), table("supervisor", "factory", 'worktrees = ".claude/worktrees"\n') + table("app", "app", 'core = "yes"\n') + table("site", "site") + table("old", "old", 'archived = "yes"\n'));
const app = repository(join(work, "many/app"));
repository(join(work, "many/site"));
const read = (path) => readRepositories(join(path, "repositories.toml"));

test("a repository that stands alone is its own product, at the folder of its file", () => {
  const repositories = read(alone);
  assert.equal(isAlone(repositories), true);
  assert.deepEqual([productsOf(repositories), productsAndSupervisor(repositories)], [["supervisor"], ["supervisor"]]);
  assert.equal(repositories.supervisor.path, alone);
});

test("with products, the supervisor and an archived repository are no products", () => {
  const repositories = read(factory);
  assert.equal(isAlone(repositories), false);
  assert.deepEqual([productsOf(repositories), productsAndSupervisor(repositories)], [["app", "site"], ["app", "site", "supervisor"]]);
  assert.equal(repositories.app.path, app);
});

test("a line that is neither a table nor a string value is refused with its number", () => {
  const file = join(work, "wrong.toml");
  writeFileSync(file, '# x\n[supervisor]\ncore = true\n');
  assert.throws(() => readRepositories(file), /wrong\.toml:3 is neither/);
});

test("bin/in runs in the folder of the repository, and refuses git, gh and a name that is not there", () => {
  assert.equal(program(factory, "bin/in", "app", "pwd").out, app);
  assert.equal(program(alone, "bin/in", "supervisor", "pwd").out, alone);
  assert.match(program(alone, "bin/in", "supervisor", "git", "status").err, /: git \.\.\., gh \.\.\. -R org\/alone/);
  assert.match(program(factory, "bin/in", "app", "git", "status").err, /git -C \.\.\/app \.\.\., gh \.\.\. -R org\/app/);
  assert.match(program(factory, "bin/in", "shop", "pwd").err, /no repository "shop".*supervisor, app, site, old/);
});

test("the programs start in a package of each type", () => {
  for (const type of ["commonjs", "module"]) {
    writeFileSync(join(alone, "package.json"), JSON.stringify({ type }));
    for (const [name, answer] of [["in", /usage: bin\/in/], ["paths", /usage: bin\/paths/], ["measure", /usage: bin\/measure/], ["state", /usage: bin\/state/], ["board", /not a port/]]) {
      assert.match(program(alone, `bin/${name}`, ...(name === "board" ? ["--port", "x"] : name === "in" || name === "paths" ? [] : ["what"])).err, answer, `${name}, ${type}`);
    }
  }
  rmSync(join(alone, "package.json"));
});

test("ccode adds the repositories that are there, and with --core those that say so", () => {
  const added = (path, ...args) => program(path, "ccode", ...args).out.split("\n");
  assert.deepEqual(added(factory, "--model", "x"), ["claude", "--add-dir", app, "--add-dir", join(work, "many/site"), "--model", "x"]);
  assert.deepEqual(added(factory, "--core"), ["claude", "--add-dir", app]);
  // The order of the keys means nothing, and a table with no folder gives its `core` to no other one.
  const file = join(factory, "repositories.toml");
  const before = readFileSync(file, "utf8");
  for (const more of ['[site]\ncore = "yes"\nfolder = "site"\n', '[none]\ncore = "yes"\n\n[site]\nfolder = "site"\n']) {
    writeFileSync(file, `[supervisor]\ncore = "yes"\nfolder = "factory"\n\n${more}\n[app]\nfolder = "app"\ngithub = "org/app"\ncore = "yes"\n`);
    assert.deepEqual(added(factory, "--core"), ["claude", ...(more.startsWith("[site]") ? ["--add-dir", join(work, "many/site")] : []), "--add-dir", app]);
  }
  writeFileSync(file, before);
  // A folder beside a clone can have the name that the clone's table gives, and it is another checkout.
  mkdirSync(join(work, "one/alone"), { recursive: true });
  assert.deepEqual(added(alone), ["claude"]);
});

test("compact-ready reads the repository that stands alone from any name of its folder, and those beside a supervisor", { skip: !existsSync(join(HERE, GATHER)) && "there is no gather.sh" }, () => {
  const gh = join(work, "programs/gh");
  mkdirSync(join(work, "programs"));
  writeFileSync(gh, "#!/bin/sh\nexit 0\n");
  chmodSync(gh, 0o755);
  const gather = (path) => {
    cpSync(join(HERE, GATHER), join(path, GATHER), { recursive: true });
    return execFileSync(join(path, GATHER), { encoding: "utf8", env: { ...process.env, PATH: `${join(work, "programs")}:${process.env.PATH}` } });
  };
  const own = gather(alone);
  assert.ok(own.startsWith(`## supervisor\n- worktree ${alone}: main at`), own);
  assert.doesNotMatch(own, /UNKNOWN/);
  const many = gather(factory);
  assert.ok(many.includes(`- worktree ${app}: main at`), many);
  assert.match(many, /## old\n- UNKNOWN: no checkout at .*\/many\/old/);
});

test("bin/worktree-add in a repository with no remote starts from its commit, and its programs find their repositories", () => {
  const tree = join(work, "one/worktrees-clone/fix-a");
  assert.deepEqual(program(alone, "bin/worktree-add", "supervisor", "fix-a"), { status: 0, out: tree, err: "" });
  assert.equal(git(tree, "branch", "--show-current"), "claude/fix-a");
  // From inside a worktree the next one goes beside it, and not below it.
  assert.equal(program(tree, "bin/worktree-add", "supervisor", "fix-b").out, join(work, "one/worktrees-clone/fix-b"));
  assert.equal(repositoryOf(tree, read(alone)).name, "supervisor");
  assert.equal(repositoryOf(alone, read(tree)).name, "supervisor");
});

test("bin/worktree-add links the packages and the tools of the security checks that the checkout has", () => {
  const made = repository(join(work, "tools/clone"), table("supervisor", "clone"));
  const before = program(made, "bin/worktree-add", "supervisor", "before").out;
  assert.ok(!existsSync(join(before, "target")));
  for (const folder of ["node_modules", "target/security-tools"]) {
    mkdirSync(join(made, folder), { recursive: true });
    writeFileSync(join(made, folder, "one"), "");
  }
  const tree = program(made, "bin/worktree-add", "supervisor", "after").out;
  for (const folder of ["node_modules", "target/security-tools"]) assert.equal(realpathSync(join(tree, folder)), join(made, folder));
});

test("bin/worktree-add uses the key `worktrees`, and a product beside a worktree is found", () => {
  const tree = join(factory, ".claude/worktrees/fix");
  assert.equal(program(factory, "bin/worktree-add", "supervisor", "fix").out, tree);
  assert.equal(read(tree).app.path, app);
  assert.equal(repositoryOf(join(work, "many/worktrees-app/x"), read(tree)).name, "app");
  assert.equal(repositoryOf(work, read(factory)), undefined);
});

test("bin/worktree-add of a product starts from origin/main, and refuses a checkout with no origin", () => {
  assert.match(program(factory, "bin/worktree-add", "app", "fix").err, /has no origin remote/);
  execFileSync("git", ["clone", "-q", "--bare", app, join(work, "org/app")], { stdio: "pipe" });
  git(app, "remote", "add", "origin", join(work, "org/app"));
  git(app, "commit", "-q", "--allow-empty", "-m", "not pushed");
  const tree = join(work, "many/worktrees-app/fix");
  assert.equal(program(factory, "bin/worktree-add", "app", "fix").out, tree);
  assert.equal(git(tree, "log", "-1", "--format=%s"), "first");
});

test("bin/worktree-add works in a copy of a template, whose file names the template, and says so", () => {
  const copy = repository(join(work, "copy/shop"), table("supervisor", "template"));
  const add = (name) => program(copy, "bin/worktree-add", "supervisor", name);
  git(copy, "remote", "add", "upstream", join(work, "copy/other.git"));
  assert.match(add("none").err, /has no origin remote/);
  execFileSync("git", ["clone", "-q", "--bare", copy, join(work, "copy/person/shop.git")], { stdio: "pipe" });
  git(copy, "remote", "add", "origin", join(work, "copy/person/shop.git"));
  const { status, out, err } = add("factory");
  assert.deepEqual([status, out], [0, join(work, "copy/worktrees-shop/factory")]);
  assert.match(err, /not org\/template\. In the worktree, agentic-lib update --here/);
});

test("bin/worktree-add refuses a wrong name and a repository with no commit, and makes nothing", () => {
  assert.equal(program(alone, "bin/worktree-add", "supervisor", "Fix A").status, 2);
  const empty = join(work, "empty/new");
  mkdirSync(empty, { recursive: true });
  for (const folder of ["bin", "lib"]) cpSync(join(HERE, folder), join(empty, folder), { recursive: true });
  writeFileSync(join(empty, "repositories.toml"), table("supervisor", "new"));
  git(empty, "init", "-q", "-b", "main");
  assert.match(program(empty, "bin/worktree-add", "supervisor", "fix").err, /has no commit HEAD/);
  assert.ok(!existsSync(join(work, "empty/worktrees-new")));
});
