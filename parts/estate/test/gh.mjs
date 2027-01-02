// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// A `gh` for the tests of bin/spawn-repository. GitHub is the folder FAKE_GITHUB: a bare repository for each name, and world.json.
// It makes a repository from a template as one commit. What the part github-settings asks goes to the stand-in of that part.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const root = process.env.FAKE_GITHUB;
const file = join(root, "world.json");
const world = JSON.parse(readFileSync(file, "utf8"));
const args = process.argv.slice(2);
const answer = (value) => {
  process.stdout.write(typeof value === "string" ? value : JSON.stringify(value));
  process.exit(0);
};
const fail = (status, message) => {
  process.stderr.write(`gh: ${message} (HTTP ${status})\n`);
  process.exit(1);
};
const fields = Object.fromEntries(args.flatMap((arg, index) => (["-f", "-F"].includes(arg) ? [args[index + 1].split(/=(.*)/s).slice(0, 2)] : [])));
const settingsOf = (name) => join(root, `${name.replace("/", "%")}.json`);

if (args[1] === "graphql") {
  if (!world.workers) fail(403, "GraphQL is not enabled for this session");
  const { query } = JSON.parse(readFileSync(0, "utf8"));
  const asked = Object.entries(world.workers).filter(([name]) => query.includes(`-${name}"`));
  answer({ data: Object.fromEntries(asked.map(([name, { first, second }]) => [name, query.includes("t0:") ? second : first])) });
}

const path = args.find((arg) => arg.startsWith("repos/")).slice("repos/".length);
const [, github, rest = ""] = path.match(/^([^/]+\/[^/?]+)\/?(.*)$/);
const git = (...words) => execFileSync("git", ["-c", "user.name=github", "-c", "user.email=github@example.com", "-c", "commit.gpgsign=false", ...words], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, IS_GITHUB: "1" } });

if (rest === "generate") {
  if (world.refuse === "generate") fail(403, "Resource not accessible by integration");
  const name = `${fields.owner}/${fields.name}`;
  const [from, to] = [join(root, `${github}.git`), join(root, `${name}.git`)];
  if (existsSync(to)) fail(422, "name already exists on this account");
  const copy = mkdtempSync(join(root, "copy-"));
  mkdirSync(dirname(to), { recursive: true });
  git("init", "-q", "--bare", "-b", "main", to);
  git("clone", "-q", from, copy);
  const commit = git("-C", copy, "commit-tree", "HEAD^{tree}", "-m", "Initial commit").trim();
  git("-C", copy, "push", "-q", to, `${commit}:refs/heads/main`);
  const settings = structuredClone(world.fresh);
  Object.assign(settings.repo, { full_name: name, private: fields.private === "true", visibility: fields.private === "true" ? "private" : "public", created_at: new Date().toISOString(), template_repository: { full_name: github } });
  writeFileSync(settingsOf(name), JSON.stringify(settings));
  world.made.push(name);
  writeFileSync(file, JSON.stringify(world));
  // As when the computer stops between the call and the next line of the program.
  if (world.refuse === "after generate") fail(502, "Bad Gateway");
  answer({ full_name: name });
}
// An old name of a repository answers with the one that has a new name.
if (world.renamed?.[github] && rest === "") answer(JSON.parse(readFileSync(settingsOf(world.renamed[github]), "utf8")).repo);
if (!existsSync(settingsOf(github))) fail(404, "Not Found");
if (rest.startsWith("contents/")) {
  const { status: none, stdout } = spawnSync("git", ["-C", join(root, `${github}.git`), "show", `main:${rest.slice("contents/".length)}`]);
  if (none) fail(404, "Not Found");
  answer({ content: stdout.toString("base64") });
}
if (rest.startsWith("pulls")) answer((world.pulls ?? []).map((ref, index) => ({ number: index + 1, head: { ref } })));
if (args.includes("--jq") && rest === "") {
  const { repo } = JSON.parse(readFileSync(settingsOf(github), "utf8"));
  answer(`${repo.full_name}\n${repo.visibility}\n`);
}
const { status } = spawnSync(process.execPath, [join(import.meta.dirname, "../../github-settings/test/fake-gh.mjs"), ...args], { stdio: "inherit", env: { ...process.env, FAKE_GH: settingsOf(github) } });
process.exit(status);
