// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The program bin/npm-release, which describes its use.

import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { ENVIRONMENT, environmentFaults, TAGS } from "../npm-release/environment.mjs";
import { faultsOf, githubOf, npmFault, readPackage, registryOf } from "../npm-release/package.mjs";
import { provenanceFaults, versionState } from "../npm-release/registry.mjs";
import { placeholderFiles, setupSteps } from "../npm-release/setup.mjs";

const HERE = process.cwd();
const PACKED = join(HERE, "target/npm-release");
const PLACEHOLDER = join(HERE, "target/npm-placeholder");
const TRIES = 40;
const WORKFLOW = "npm-release.yml";

class Fault extends Error {}

function usage() {
  console.error("usage: bin/npm-release check [<tag>] | pack | publish <dir> | prove | environment | setup   [--run <file>] [--wait <seconds>] [--workflow <file>]");
  process.exit(2);
}

// The output of npm goes to the log of the run, and the answer is the standard output when `read` is set.
function npm(args, { cwd = HERE, read = false } = {}) {
  const { status, stdout, stderr, error } = spawnSync("npm", args, { cwd, encoding: "utf8", maxBuffer: 2 ** 28, stdio: ["inherit", read ? "pipe" : "inherit", "pipe"] });
  if (error) throw error;
  process.stderr.write(stderr);
  return { ok: status === 0, out: stdout ?? "", err: stderr };
}

function output(values) {
  for (const [name, value] of Object.entries(values)) {
    console.log(`${name}: ${value}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
  }
}

// Runs `use` in an empty folder outside the repository, so that no file and no .npmrc of the repository helps the package.
async function inCleanFolder(use) {
  const folder = mkdtempSync(join(tmpdir(), "npm-release-"));
  try {
    writeFileSync(join(folder, "package.json"), '{ "private": true }\n');
    return await use(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function runInstalled(folder, name, script) {
  const { status } = spawnSync(process.execPath, [resolve(HERE, script), name], { cwd: folder, stdio: "inherit" });
  if (status !== 0) throw new Error(`${script} ends with ${status} on the installed package`);
}

// Whether the commit that is checked out is on the default branch of origin. The checkout of a workflow has one commit, and
// the fetch brings what the branch has after it.
function isOnDefaultBranch() {
  const git = (...args) => spawnSync("git", args, { cwd: HERE, encoding: "utf8" });
  const fetched = git("fetch", "--quiet", "--no-tags", "origin", "HEAD");
  const { status, stderr } = fetched.status === 0 ? git("merge-base", "--is-ancestor", "HEAD", "FETCH_HEAD") : fetched;
  if (fetched.status !== 0 || status > 1) throw new Error(`the default branch of origin was not read: ${stderr?.trim()}`);
  return status === 0;
}

async function check({ manifest, lockVersion }, [tag]) {
  const { name, version } = manifest;
  const faults = faultsOf({ manifest, lockVersion }, { tag, repository: process.env.GITHUB_REPOSITORY });
  const old = npmFault(npm(["--version"], { read: true }).out.trim());
  if (old) faults.push(old);
  if (faults.length > 0) throw new Fault(faults.join("\n"));
  if (tag !== undefined && !isOnDefaultBranch()) throw new Fault(`the commit of ${tag} is not on the default branch, so nobody reviewed it there. Delete the tag, and make it on a commit of that branch`);
  const state = await versionState(registryOf(manifest), name, version);
  if (state === "unknown") throw new Fault(`npm has no package ${name}, and a trusted publisher needs one that exists. A person runs bin/npm-release setup one time`);
  output({ name, version, state });
}

async function pack({ manifest }, _args, { run }) {
  rmSync(PACKED, { recursive: true, force: true });
  mkdirSync(PACKED, { recursive: true });
  if (!npm(["pack", "--pack-destination", PACKED]).ok) throw new Error("npm pack failed");
  const file = packedFile(PACKED);
  await inCleanFolder((folder) => {
    if (!npm(["install", "--no-audit", "--no-fund", file], { cwd: folder }).ok) throw new Error(`the packed file ${file} does not install`);
    runInstalled(folder, manifest.name, run);
  });
  console.log(`${relative(HERE, file)} installs in a clean folder and runs`);
}

function packedFile(folder) {
  const files = readdirSync(folder).filter((file) => file.endsWith(".tgz"));
  if (files.length !== 1) throw new Fault(`${folder} has ${files.length} packed files, and a release has 1`);
  return resolve(folder, files[0]);
}

async function publish({ manifest }, [folder]) {
  if (!folder) usage();
  const { name, version } = manifest;
  const file = packedFile(folder);
  if ((await versionState(registryOf(manifest), name, version)) === "published") {
    console.log(`npm has ${name}@${version} already. This run publishes nothing`);
    return;
  }
  // --provenance stops the publication when npm cannot sign it. Without the flag npm would publish with no provenance.
  if (!npm(["publish", file, "--access", "public", "--provenance"]).ok) throw new Error(`npm did not publish ${name}@${version}`);
  console.log(`published ${name}@${version}`);
}

async function prove({ manifest }, _args, { run, wait }) {
  const { name, version } = manifest;
  const wanted = `${name}@${version}`;
  const { GITHUB_REPOSITORY: repository = githubOf(manifest.repository), GITHUB_REF_NAME: tag, GITHUB_SHA: commit } = process.env;
  // npm shows a new version, and then its provenance, some time after the publication.
  const retry = async (what, attempt) => {
    for (let tries = 1; ; tries += 1) {
      const answer = attempt();
      if (answer !== undefined) return answer;
      if (tries === TRIES) throw new Error(`npm does not show ${what} after ${tries} tries`);
      console.log(`npm does not show ${what} yet: try ${tries} of ${TRIES}`);
      await sleep(wait * 1000);
    }
  };
  await inCleanFolder(async (folder) => {
    await retry(wanted, () => {
      const { ok, err } = npm(["install", "--no-audit", "--no-fund", "--prefer-online", "--registry", registryOf(manifest), wanted], { cwd: folder });
      if (ok) return true;
      if (/\bcode (?:E404|ETARGET)\b/.test(err)) return undefined;
      throw new Error(`${wanted} does not install from npm`);
    });
    runInstalled(folder, name, run);
    const faults = await retry(`the provenance of ${wanted}`, () => {
      const { out } = npm(["audit", "signatures", "--json", "--include-attestations", "--prefer-online", "--registry", registryOf(manifest)], { cwd: folder, read: true });
      if (!out.trim()) throw new Error("npm audit signatures gave no answer");
      return provenanceFaults(JSON.parse(out), { name, version, repository, tag, commit });
    });
    if (faults.length > 0) throw new Fault(faults.join("\n"));
  });
  console.log(`${wanted} installs from npm and runs, and its provenance names ${[repository, tag, commit].filter(Boolean).join(", ")}`);
}

// What GitHub has at a path, and null for a 404. gh has the sign-in of the person, and GH_TOKEN in a run.
function github(path) {
  const { status, stdout, stderr, error } = spawnSync("gh", ["api", path], { cwd: HERE, encoding: "utf8" });
  if (error) throw new Error(`gh does not run, and the environment is read with it: ${error.message}`);
  if (status === 0) return JSON.parse(stdout);
  if (/\(HTTP 404\)/.test(stderr)) return null;
  throw new Error(`GitHub did not answer for ${path}: ${stderr.trim()}`);
}

async function environment({ manifest }) {
  const repository = process.env.GITHUB_REPOSITORY ?? githubOf(manifest.repository);
  if (!repository) throw new Fault("package.json needs repository.url with the address on GitHub");
  const faults = await environmentFaults(github, repository);
  if (faults.length > 0) throw new Fault(`${faults.join("\n")}\nA person makes it with the steps of bin/npm-release setup`);
  console.log(`the environment ${ENVIRONMENT} of ${repository} lets only the tags ${TAGS} in`);
}

async function setup({ manifest }, _args, { workflow }) {
  const { name, version } = manifest;
  const faults = faultsOf({ manifest });
  if (faults.length > 0) throw new Fault(faults.join("\n"));
  const repository = githubOf(manifest.repository);
  const origin = githubOf(originOf());
  if (origin && origin !== repository) throw new Fault(`repository.url of package.json is ${repository}, and the remote origin is ${origin}: npm trusts one repository, so make them the same`);
  rmSync(PLACEHOLDER, { recursive: true, force: true });
  mkdirSync(PLACEHOLDER, { recursive: true });
  for (const [file, text] of Object.entries(placeholderFiles(manifest))) writeFileSync(join(PLACEHOLDER, file), text);
  const steps = setupSteps({ name, version, repository, workflow, folder: `./${relative(HERE, PLACEHOLDER)}`, program: relative(HERE, process.argv[1]) });
  console.log(steps.map((step, index) => `${index + 1}. ${step}`).join("\n"));
}

function originOf() {
  try {
    return execFileSync("git", ["remote", "get-url", "origin"], { cwd: HERE, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return undefined;
  }
}

const COMMANDS = { check, pack, publish, prove, environment, setup };

function read() {
  const options = {
    run: { type: "string", default: "test/npm/installed.mjs" },
    wait: { type: "string", default: "15" },
    workflow: { type: "string", default: WORKFLOW },
  };
  try {
    const { values, positionals } = parseArgs({ options, allowPositionals: true });
    const wait = Number(values.wait);
    return Object.hasOwn(COMMANDS, positionals[0] ?? "") && wait >= 0 ? { command: COMMANDS[positionals[0]], args: positionals.slice(1), values: { ...values, wait } } : usage();
  } catch (error) {
    console.error(error.message);
    return usage();
  }
}

const { command, args, values } = read();
try {
  await command(readPackage(HERE), args, values);
} catch (error) {
  const lines = error.message.split("\n");
  for (const line of lines) console.error(process.env.GITHUB_ACTIONS ? `::error::${line}` : line);
  process.exitCode = 1;
}
