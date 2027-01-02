// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// A repository in a temporary folder that has the files of the part, for the tests.

import "../../../kit/test/kit/own-env.mjs";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";

export const FILES = join(import.meta.dirname, "../files");
// The folder of this package, whose node_modules has ESLint and its security rules.
const PACKAGE = join(import.meta.dirname, "../../..");
// git gives a hook these variables, and a test that runs in one must not act on the real repository.
const { GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, SECURITY_CHECKS_BASE, ...clean } = process.env;

export function newWorld(t) {
  const root = mkdtempSync(join(tmpdir(), "security-checks-part-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, "repo");
  const bin = join(root, "bin");
  cpSync(FILES, repo, { recursive: true });
  mkdirSync(bin);
  const env = { ...clean, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", SECURITY_CHECKS_TOOLS: PACKAGE, PATH: `${bin}${delimiter}${clean.PATH}` };
  for (const who of ["AUTHOR", "COMMITTER"]) Object.assign(env, { [`GIT_${who}_NAME`]: "Test", [`GIT_${who}_EMAIL`]: "test@example.com" });
  const world = {
    root,
    repo,
    env,
    write(path, text) {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), typeof text === "string" ? text : JSON.stringify(text, null, 2));
    },
    run(command, args) {
      const { status, stdout, stderr, error } = spawnSync(command, args, { cwd: repo, env, encoding: "utf8" });
      if (error) throw error;
      return { status, out: stdout + stderr };
    },
    checks: (...args) => world.run(process.execPath, [join(repo, "bin/security-checks"), ...args]),
    git(...args) {
      const { status, out } = world.run("git", args);
      if (status !== 0) throw new Error(`git ${args.join(" ")}: ${out}`);
      return out.trim();
    },
    commit(message) {
      world.git("add", "-A");
      world.git("commit", "-q", "-m", message);
      return world.git("rev-parse", "HEAD");
    },
    // A program `npm` that answers as `npm audit --json` does, so no test needs the network.
    audit(answer) {
      writeFileSync(join(bin, "npm"), `#!${process.execPath}\nprocess.stdout.write(${JSON.stringify(JSON.stringify(answer))});\n`);
      chmodSync(join(bin, "npm"), 0o755);
    },
  };
  world.git("init", "-q", "-b", "main");
  world.audit({ vulnerabilities: {} });
  return world;
}
