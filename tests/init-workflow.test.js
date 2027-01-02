// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026-2027 Polycode Limited

// Runs the shell of init.yml that ends a run, against a local bare repository and with stand-ins for `gh` and `aws`.

import { spawnSync } from "child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import yaml from "js-yaml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const { steps } = yaml.load(readFileSync(join(import.meta.dirname, "../.github/workflows/init.yml"), "utf8")).jobs.init;
const stepOf = (name) => steps.find((step) => step.name?.startsWith(name));

let world;
const at = (...path) => join(world, ...path);
const git = (...args) => spawnSync("git", ["-C", at("checkout"), ...args], { encoding: "utf8" }).stdout.trim();

beforeEach(() => {
  world = mkdtempSync(join(tmpdir(), "init-"));
  for (const folder of ["bin", "checkout"]) mkdirSync(at(folder));
  spawnSync("git", ["init", "-q", "--bare", at("origin.git")]);
  git("init", "-q", "-b", "main");
  for (const [name, value] of [
    ["user.name", "t"],
    ["user.email", "t@example.com"],
    [`url.${at("origin.git")}.insteadOf`, "https://x-access-token:token@github.com/owner/app.git"],
  ])
    git("config", name, value);
  writeFileSync(at("checkout/a.txt"), "a\n");
  git("add", "-A");
  git("commit", "-q", "-m", "first");
});
afterEach(() => rmSync(world, { recursive: true, force: true }));

function run(name, programs, more = {}) {
  for (const [program, text] of Object.entries(programs)) writeFileSync(at("bin", program), text, { mode: 0o755 });
  writeFileSync(at("env"), "");
  const env = {
    // A git setting of this machine is none of a runner.
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_CONFIG_"))),
    PATH: `${at("bin")}:${process.env.PATH}`,
    WORLD: world,
    GITHUB_ENV: at("env"),
    // What the step sets as plain text. The test gives the rest.
    ...Object.fromEntries(Object.entries(stepOf(name).env ?? {}).filter(([, value]) => !value.includes("${{"))),
    ...more,
  };
  const { status, stdout, stderr } = spawnSync("bash", ["-e", "-c", stepOf(name).run], {
    cwd: at("checkout"),
    encoding: "utf8",
    env,
  });
  return { code: status, out: stdout + stderr };
}

describe("init.yml", () => {
  it("masks each line of the key of the App, and prints none", () => {
    const key = ["-----BEGIN KEY-----", "bGluZSBvbmU", "bGluZSB0d28", "-----END KEY-----"];
    writeFileSync(at("key"), `${key.join("\n")}\n`);
    const aws = '#!/bin/sh\ncase "$*" in *private-key*) cat "$WORLD/key" ;; *) echo 7 ;; esac\n';
    const { code, out } = run("Read M5 App creds", { aws }, { M5_SSM_PREFIX: "/x" });
    expect(code, out).toBe(0);
    expect(out.trim().split("\n")).toEqual(key.map((line) => `::add-mask::${line}`));
    expect(readFileSync(at("env"), "utf8")).toContain(key.join("\n"));
  });

  it.each([0, 1])("ends with %i when the command that opens its pull request does", (code) => {
    writeFileSync(at("checkout/b.txt"), "b\n");
    const env = { GH_TOKEN: "token", MODE: "init", REF: "v9", GITHUB_RUN_ID: "1", GITHUB_REF_NAME: "main" };
    const done = run("Commit changes", { gh: `#!/bin/sh\nexit ${code}\n` }, { ...env, GITHUB_REPOSITORY: "owner/app" });
    expect(done.code, done.out).toBe(code);
    const pushed = spawnSync("git", ["-C", at("origin.git"), "branch", "--list"], { encoding: "utf8" }).stdout;
    expect(pushed).toContain("agentic-lib/init-init-1");
    if (code) expect(done.out).toContain("its pull request was not opened");
  });

  it("runs no hook of the repository, which `add engine` turns on", () => {
    const hook = '#!/bin/sh\necho "$0 $GH_TOKEN" >> "$WORLD/hooks"\nexit 1\n';
    mkdirSync(at("checkout/.githooks"));
    for (const name of ["post-checkout", "pre-commit", "commit-msg", "pre-push"])
      writeFileSync(at("checkout/.githooks", name), hook, { mode: 0o755 });
    git("config", "core.hooksPath", ".githooks");
    const env = { GH_TOKEN: "token", MODE: "init", REF: "v9", GITHUB_RUN_ID: "1", GITHUB_REF_NAME: "main" };
    const done = run("Commit changes", { gh: "#!/bin/sh\n" }, { ...env, GITHUB_REPOSITORY: "owner/app" });
    expect(done.code, done.out).toBe(0);
    expect(existsSync(at("hooks"))).toBe(false);
  });
});
