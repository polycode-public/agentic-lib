// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// A repository in a temporary folder with the files of the part, and a GitHub that is one file.

import "../../../kit/test/kit/own-env.mjs";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { after } from "node:test";

export const FILES = join(import.meta.dirname, "../files");

const folders = [];
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

export function newFolder() {
  const folder = mkdtempSync(join(tmpdir(), "github-settings-"));
  folders.push(folder);
  return folder;
}

export function write(root, path, text) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

// A repository as GitHub makes it: each setting at its default, and one commit whose checks passed.
export const newGitHub = () => ({
  repo: {
    full_name: "someone/app",
    default_branch: "main",
    private: false,
    permissions: { admin: true },
    allow_merge_commit: true,
    allow_squash_merge: true,
    allow_rebase_merge: true,
    allow_auto_merge: false,
    delete_branch_on_merge: false,
    security_and_analysis: {
      secret_scanning: { status: "disabled" },
      secret_scanning_push_protection: { status: "disabled" },
    },
  },
  permissions: { enabled: true, allowed_actions: "all", sha_pinning_required: false },
  selected: {},
  token: { default_workflow_permissions: "write", can_approve_pull_request_reviews: true },
  alerts: false,
  fixes: false,
  reports: false,
  environments: [],
  policies: {},
  rulesets: [],
  runs: [
    { name: "test", conclusion: "success" },
    { name: "secrets", conclusion: "success" },
  ],
  names: {},
  fail: {},
  writes: [],
  lines: "",
});

// Puts the fake `gh` first on the PATH of a run.
export function withGh(github) {
  const folder = newFolder();
  const bin = join(folder, "bin");
  const fake = join(import.meta.dirname, "fake-gh.mjs");
  write(bin, "gh", `#!/bin/sh\nexec "${process.execPath}" "${fake}" "$@"\n`);
  chmodSync(join(bin, "gh"), 0o755);
  const file = join(folder, "github.json");
  writeFileSync(file, JSON.stringify(github));
  const state = () => JSON.parse(readFileSync(file, "utf8"));
  return {
    env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, FAKE_GH: file },
    state,
    // Changes GitHub as a person would, and forgets the writes so far.
    change: (fn) => {
      const now = state();
      fn(now);
      now.writes = [];
      writeFileSync(file, JSON.stringify(now));
    },
  };
}

export function newRepository(facts = '[supervisor]\nfolder = "app"\ngithub = "someone/app"\n') {
  const root = join(newFolder(), "app");
  cpSync(FILES, root, { recursive: true });
  write(root, "repositories.toml", facts);
  return root;
}

export function run(root, gh, ...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(root, "bin/github-settings"), ...args], {
    encoding: "utf8",
    env: gh.env,
    input: "",
  });
  return { code: status, out: stdout + stderr };
}
