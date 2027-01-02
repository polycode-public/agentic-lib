// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// One seeded fault for each check fails it with the place, and a clean repository passes. Each value that a scan would
// stop on is put together when the test runs, so that this file holds none.

import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { codeFindings } from "../files/lib/security-checks/code.mjs";
import { isAllowedLicence } from "../files/lib/security-checks/dependencies.mjs";
import { personalIn } from "../files/lib/security-checks/personal.mjs";
import { languagesOf, readSettings } from "../files/lib/security-checks/program.mjs";
import { newWorld } from "./world.mjs";

const ADDRESS = ["jo.bloggs", "@", "mail-host", ".net"].join("");
const PHONE = ["+44", " 20 ", "7946 ", "0958"].join("");
const MACHINE = ["/Us", "ers/jbloggs/", "work"].join("");

const manifest = { name: "app", type: "module", dependencies: { left: "1.0.0" }, devDependencies: { tool: "1.0.0" } };
const lockWith = (licence) => ({
  lockfileVersion: 3,
  packages: {
    "": manifest,
    "node_modules/left": { version: "1.0.0", license: licence },
    "node_modules/tool": { version: "1.0.0", license: "GPL-3.0-only", dev: true },
  },
});

function cleanRepository(t) {
  const world = newWorld(t);
  world.write("package.json", manifest);
  world.write("package-lock.json", lockWith("MIT"));
  world.write("lib/add.js", "export const add = (one, two) => one + two;\n");
  world.commit("start");
  return world;
}

const line = (out, name) => out.split("\n").find((one) => new RegExp(`^(ok|FAIL) +${name} `).test(one));

test("a clean repository passes each check, with one line for each", (t) => {
  const { status, out } = cleanRepository(t).checks();
  assert.equal(status, 0, out);
  assert.deepEqual(out.trim().split("\n").map((one) => one.split(/\s+/).slice(0, 2).join(" ")), ["ok workflows", "ok code", "ok audit", "ok licences", "ok personal"]);
});

test("workflows: an action with a tag fails with the place", (t) => {
  const world = cleanRepository(t);
  world.write(".github/workflows/x.yml", "on: push\npermissions:\n  contents: read\njobs:\n  a:\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: actions/checkout@v7\n");
  const { status, out } = world.checks("workflows");
  assert.equal(status, 1);
  assert.match(out, /^ +\.github\/workflows\/x\.yml:8: actions\/checkout@v7: not pinned by commit/m);
});

test("code: eval of a value fails with the place, and no comment turns the rule off", (t) => {
  const world = cleanRepository(t);
  world.write("lib/run.js", "// eslint-disable-next-line\nexport const run = (text) => eval(text);\n");
  const { status, out } = world.checks("code");
  assert.equal(status, 1, out);
  assert.match(out, /^ +lib\/run\.js:2: security\/detect-eval-with-expression: /m);
});

test("code: the project's own ESLint configuration is not loaded, and a repository with no JavaScript passes", async (t) => {
  const world = cleanRepository(t);
  world.write("eslint.config.js", "throw new Error('loaded');\n");
  assert.equal(world.checks("code").status, 0, world.checks("code").out);
  assert.deepEqual(await codeFindings(world.repo, ["main.py"]), { findings: [], summary: "no JavaScript" });
});

test("code: a module is read also when package.json does not say that it is one", (t) => {
  const world = cleanRepository(t);
  world.write("package.json", { name: "app", dependencies: { left: "1.0.0" } });
  world.write("lib/run.js", "export const run = (text) => eval(text);\n");
  world.write("lib/old.js", "module.exports = 1;\n");
  assert.match(world.checks("code").out, /^ +lib\/run\.js:1: security\/detect-eval-with-expression/m);
});

test("code: the tools that one worktree gets serve the main checkout and each worktree, made before or after", (t) => {
  const world = newWorld(t);
  const tools = world.env.SECURITY_CHECKS_TOOLS;
  delete world.env.SECURITY_CHECKS_TOOLS;
  world.write("a.js", "module.exports = 1;\n");
  world.commit("first");
  const at = (folder, ...args) => world.run(process.execPath, [join(folder, "bin/security-checks"), ...args]);
  const trees = ["one", "two"].map((name) => {
    world.git("worktree", "add", "-q", join(world.root, name));
    return join(world.root, name);
  });
  assert.match(at(trees[0], "code").out, /is not installed\. Run `bin\/security-checks tools`/);
  // An npm that puts the packages where it is told to.
  const npm = join(world.root, "bin/npm");
  writeFileSync(npm, `#!/bin/sh\nwhile [ "$1" != --prefix ]; do shift; done\nmkdir -p "$2" && ln -s "${tools}/node_modules" "$2/node_modules"\n`);
  assert.equal(at(trees[0], "tools").status, 0);
  for (const folder of [world.repo, ...trees]) assert.deepEqual([at(folder, "code").status, at(folder, "code").out], [0, at(world.repo, "code").out], folder);
  assert.ok(existsSync(join(world.repo, "target/security-tools")) && !existsSync(join(trees[0], "target")));
});

test("audit: a fault at the level fails with the package, and one below it passes", (t) => {
  const world = cleanRepository(t);
  world.audit({ vulnerabilities: { left: { severity: "high", via: [{ url: "https://example.org/GHSA-1" }] }, low: { severity: "low", via: ["left"] } } });
  const { status, out } = world.checks("audit");
  assert.equal(status, 1);
  assert.match(out, /^ +package-lock\.json: left: high https:\/\/example\.org\/GHSA-1$/m);
  assert.doesNotMatch(out, / low: low/);
  world.write("security-checks.json", { audit_level: "critical" });
  assert.equal(world.checks("audit").status, 0);
});

test("audit: an answer that is no report, and a dependency with no lock file, fail", (t) => {
  const world = cleanRepository(t);
  world.audit({ message: "getaddrinfo ENOTFOUND registry" });
  assert.match(world.checks("audit").out, /npm audit did not run: getaddrinfo ENOTFOUND/);
  world.run("rm", ["package-lock.json"]);
  assert.equal(world.checks("audit").status, 1);
  assert.match(world.checks("licences").out, /package\.json: there is no package-lock\.json/);
});

test("licences: a package that runs with another licence fails, and a package of development does not", (t) => {
  const world = cleanRepository(t);
  world.write("package-lock.json", lockWith("AGPL-3.0-only"));
  const { status, out } = world.checks("licences");
  assert.equal(status, 1);
  assert.match(out, /^ +package-lock\.json: left@1\.0\.0: AGPL-3\.0-only is not on the list licences$/m);
  assert.doesNotMatch(out, /tool@/);
  assert.equal(isAllowedLicence("(MIT OR GPL-3.0-only)", ["MIT"]), true);
  assert.equal(isAllowedLicence("MIT AND GPL-3.0-only", ["MIT"]), false);
});

test("personal: what a change adds fails with the place, and the value is never printed in full", (t) => {
  const world = cleanRepository(t);
  const base = world.git("rev-parse", "HEAD");
  world.write("notes.md", `one\nwrite to ${ADDRESS}\ncall ${PHONE}\nin ${MACHINE}\n`);
  const sha = world.commit("notes").slice(0, 7);
  const { status, out } = world.checks("personal", "--base", base);
  assert.equal(status, 1, out);
  assert.match(out, new RegExp(`^ +notes\\.md:2: email address jo\\*\\*\\* in commit ${sha}`, "m"));
  assert.match(out, /notes\.md:3: phone number \+4\*\*\*/);
  assert.match(out, /notes\.md:4: path of a person's machine \/U\*\*\*/);
  for (const value of [ADDRESS, PHONE, MACHINE]) assert.ok(!out.includes(value));
});

test("personal: a value that a later commit removes is found, and so is one that no commit has yet", (t) => {
  const world = cleanRepository(t);
  const base = world.git("rev-parse", "HEAD");
  world.write("a.txt", `${ADDRESS}\n`);
  world.commit("add");
  world.write("a.txt", "gone\n");
  world.commit("remove");
  assert.match(world.checks("personal", "--base", base).out, /a\.txt:1: email address/);
  world.write("new.txt", `x ${ADDRESS}\n`);
  assert.match(world.checks("personal", "--base", "HEAD").out, /new\.txt:1: email address/);
  assert.equal(world.checks("personal", "--base", "no-such-ref").status, 1);
});

test("personal: example addresses, numbers of fiction and the homes of a system pass", () => {
  const right = [
    "a@example.com b@x.example git@github.com:o/r 1+u@" + "users.noreply.github.com noreply@anthropic.com",
    "icon@2x.png actions/checkout@v7 https://x@" + "host.net/path",
    "+44 7700 900123, +1 202 555 0143, 2026-12-29T10:00:00+0100, build 12345678901234",
    "/home/runner/work /Users/<name>/x /home/user/x docs/ho" + "me/page",
  ];
  for (const text of right) assert.deepEqual(personalIn(text), [], text);
  assert.equal(personalIn(["tel: 020 ", "7946 0958"].join("")).length, 1);
});

test("an entry of allow needs a reason, and lets one finding pass", (t) => {
  const world = cleanRepository(t);
  world.write("lib/run.js", "export const run = (text) => eval(text);\n");
  world.write("security-checks.json", { allow: [{ check: "code", where: "lib/*" }] });
  assert.match(world.checks().out, /security-checks\.json: allow, entry 1: give a reason/);
  world.write("security-checks.json", { allow: [{ check: "code", what: "security/detect-eval-with-expression", where: "lib/*", reason: "a test" }] });
  const { status, out } = world.checks("code");
  assert.equal(status, 0, out);
  assert.match(line(out, "code"), /1 allowed/);
  assert.deepEqual(readSettings(undefined).faults, []);
});

test("an unknown check is wrong usage, and the languages of CodeQL follow the files", (t) => {
  assert.equal(newWorld(t).checks("nothing").status, 2);
  assert.deepEqual(languagesOf(["a.ts", "b.kt", "c.go", ".github/workflows/x.yml"]).map(({ language, "build-mode": mode }) => `${language} ${mode}`), [
    "javascript-typescript none",
    "go autobuild",
    "java-kotlin autobuild",
    "actions none",
  ]);
});
