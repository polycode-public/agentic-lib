// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// A repository in a temporary folder that has the files of the part, for the tests.

import "../../../kit/test/kit/own-env.mjs";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const FILES = join(dirname(fileURLToPath(import.meta.url)), "../files");
// git gives a hook these variables, and a test that runs in one must not act on the real repository.
const { GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, ...clean } = process.env;

export function newWorld(t) {
  const root = mkdtempSync(join(tmpdir(), "secrets-part-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, "repo");
  cpSync(FILES, repo, { recursive: true });
  const env = { ...clean, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
  for (const who of ["AUTHOR", "COMMITTER"]) Object.assign(env, { [`GIT_${who}_NAME`]: "Test", [`GIT_${who}_EMAIL`]: "test@example.com" });
  const world = {
    root,
    repo,
    env,
    write(path, text) {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), text);
    },
    run(command, args, input = "") {
      const { status, stdout, stderr, error } = spawnSync(command, args, { cwd: repo, env, input, encoding: "utf8" });
      if (error) throw error;
      return { status, out: stdout + stderr };
    },
    secrets: (...args) => world.run(process.execPath, [join(repo, "bin/secrets"), ...args]),
    git(...args) {
      const { status, out } = world.run("git", args);
      if (status !== 0) throw new Error(`git ${args.join(" ")}: ${out}`);
      return out.trim();
    },
  };
  return world;
}

// A program `gh` that keeps its issues in a file. It does what this part asks of gh, and stops on anything else.
export function fakeGh(world, issues = []) {
  const bin = join(world.root, "bin");
  const file = join(world.root, "gh.json");
  mkdirSync(bin, { recursive: true });
  writeFileSync(file, JSON.stringify({ issues, calls: [] }));
  writeFileSync(
    join(bin, "gh"),
    `#!${process.execPath}
const { readFileSync, writeFileSync } = require("node:fs");
const file = ${JSON.stringify(file)};
const state = JSON.parse(readFileSync(file, "utf8"));
const args = process.argv.slice(2);
const what = args.slice(0, 2).join(" ");
const option = (name) => args[args.indexOf(name) + 1];
const body = () => { if (option("--body-file") !== "-") throw new Error("no body"); return readFileSync(0, "utf8"); };
const issue = () => { const one = state.issues.find(({ number }) => String(number) === args[2]); if (!one) throw new Error("no issue " + args[2]); return one; };
state.calls.push(what);
if (state.broken) { console.error("HTTP 403"); process.exit(1); }
const asked = new URLSearchParams(args[1]?.split("?")[1]);
if (what.startsWith("api repos/{owner}/{repo}/issues?")) {
  const open = state.issues.filter(({ state, labels }) => state === asked.get("state") && labels.includes(asked.get("labels")));
  const size = Number(asked.get("per_page"));
  console.log(JSON.stringify(open.slice((asked.get("page") - 1) * size, asked.get("page") * size)));
}
else if (what === "label create") state.label = args[2];
else if (what === "issue create") {
  if (state.label !== option("--label")) throw new Error("no label");
  state.issues.push({ number: state.issues.length + 1, title: option("--title"), body: body(), state: "open", labels: [option("--label")], comments: [] });
} else if (what === "issue edit") issue().body = body();
else if (what === "issue comment") issue().comments.push(body());
else if (what === "issue close") Object.assign(issue(), { state: "closed" }).comments.push(option("--comment"));
else throw new Error("fake gh does not know: " + args.join(" "));
writeFileSync(file, JSON.stringify(state));
`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  world.env.PATH = `${bin}:${world.env.PATH}`;
  const read = () => JSON.parse(readFileSync(file, "utf8"));
  return { read, change: (values) => writeFileSync(file, JSON.stringify({ ...read(), ...values })) };
}

export const KIT_HOOK = join(FILES, "../../../kit/.githooks/secret-scan.sh");
export const hasKitHook = existsSync(KIT_HOOK);

// One sound table of the register, with some keys changed. A value that is undefined leaves its key out.
export function table(name, values = {}) {
  const keys = { opens: "the deploy hook", held: "github-repository", replaced_by: "the maintainer", every_days: 90, replaced_on: "2026-01-01", page: "https://host.example/tokens", ...values };
  const lines = Object.entries(keys).filter(([, value]) => value !== undefined).map(([key, value]) => `${key} = ${JSON.stringify(value)}`);
  return `[${/^[\w-]+$/.test(name) ? name : JSON.stringify(name)}]\n${lines.join("\n")}\n`;
}
