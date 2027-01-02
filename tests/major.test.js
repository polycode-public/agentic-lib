// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// A repository with the engine reads this package at three places: the reusable workflows and the checkout of the prompts
// at the tag of the major version, and the scripts on npm at the major version. Each names the version of package.json.
// And each action of those workflows runs on Node.js 24, because GitHub warns about an older one.

import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";
import { MAJOR } from "./major.js";

const ROOT = join(import.meta.dirname, "..");
const filesIn = (folder) =>
  readdirSync(join(ROOT, folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(ROOT.length + 1));
const WORKFLOWS = [".github/workflows", "seeds/workflows"].flatMap(filesIn);
const FILES = [...WORKFLOWS, ...["seeds", "parts/engine", "components"].flatMap(filesIn)];

// Each version of this package that a text names, as it is there: a tag, a tag on GitHub for npx, or a version on npm.
const NAMED = [
  /agentic-lib\/\.github\/workflows\/[\w-]+\.ya?ml@(v[\w.-]+)/g,
  /github:polycode-public\/agentic-lib#([\w.-]+)/g,
  /@polycode-public\/agentic-lib@([\w.-]+)/g,
  /repository: polycode-public\/agentic-lib\s+ref: (\S+)/g,
];
const versionsIn = (text) => NAMED.flatMap((shape) => [...text.matchAll(shape)].map(([, version]) => version));
const otherVersions = (text) => versionsIn(text).filter((version) => version.replace(/^v/, "") !== MAJOR);

describe("the major version", () => {
  it.each([...new Set(FILES)])("%s names no other one than package.json", (file) => {
    expect(otherVersions(readFileSync(join(ROOT, file), "utf8"))).toEqual([]);
  });

  it("is named by each seed workflow that calls this package, by the checkout of the prompts and by each script", () => {
    const count = (file) => versionsIn(readFileSync(join(ROOT, file), "utf8")).length;
    for (const name of ["on-init", "on-intent", "on-review", "on-schedule"])
      expect(count(`seeds/workflows/${name}.yml`), name).toBe(1);
    expect(count(".github/workflows/transform.yml")).toBe(1);
    expect(count("parts/engine/files/package.json")).toBe(4);
    expect(count("seeds/package.json")).toBe(6);
  });

  it("is missed in no form that a file can have", () => {
    const wrong = [
      "uses: polycode-public/agentic-lib/.github/workflows/transform.yml@v8",
      "npx -y github:polycode-public/agentic-lib#v8 init",
      "npx -y @polycode-public/agentic-lib@8 init",
      "npx -y @polycode-public/agentic-lib@latest init",
      "repository: polycode-public/agentic-lib\n          ref: v8",
    ];
    for (const text of wrong) expect(otherVersions(text), text).toHaveLength(1);
  });
});

describe("the scripts of a repository with the engine", () => {
  const scriptsOf = (file) => Object.entries(JSON.parse(readFileSync(join(ROOT, file), "utf8")).scripts);

  it.each(["seeds/package.json", "parts/engine/files/package.json"])("%s runs the package from npm", (file) => {
    const own = scriptsOf(file).filter(([, command]) => command.includes("agentic-lib"));
    for (const [name, command] of own)
      expect(command, name).toMatch(new RegExp(`^npx -y --min-release-age=0 @polycode-public/agentic-lib@${MAJOR} `));
  });

  it("init lays the engine, because plain init lays the kit", () => {
    const scripts = Object.fromEntries(scriptsOf("seeds/package.json"));
    expect(scripts.init).toMatch(/ add engine$/);
    expect(scripts["init:dry"]).toMatch(/ add engine --dry-run$/);
  });
});

// The first major version of each action that runs on Node.js 24.
const NODE_24 = {
  "actions/checkout": 5,
  "actions/setup-node": 5,
  "actions/upload-artifact": 6,
  "actions/download-artifact": 7,
  "actions/create-github-app-token": 3,
  "aws-actions/configure-aws-credentials": 6,
};

// The actions of a workflow that are too old, or that this list does not know. `# v7` gives the version of a commit.
function oldActions(text) {
  return [...text.matchAll(/uses: ([\w.-]+\/[\w.-]+)@(\S+)(?: # v(\d+))?/g)]
    .filter(([, action, ref, comment]) => {
      const major = Number(comment ?? /^v(\d+)/.exec(ref)?.[1]);
      return !(major >= NODE_24[action]);
    })
    .map(([, action, ref]) => `${action}@${ref}`);
}

describe("Node.js 24", () => {
  it.each(WORKFLOWS)("is what each action of %s runs on", (file) => {
    expect(oldActions(readFileSync(join(ROOT, file), "utf8"))).toEqual([]);
  });

  it("is missed by an older action, one with no version and one that is not in the list", () => {
    const old = ["actions/checkout@v4", `actions/setup-node@${"a".repeat(40)}`, "owner/other@v9"];
    expect(oldActions(old.map((action) => `- uses: ${action}`).join("\n"))).toEqual(old);
  });

  it.each(WORKFLOWS)("is the version that %s sets up", (file) => {
    const { jobs } = yaml.load(readFileSync(join(ROOT, file), "utf8"));
    const versions = Object.values(jobs).flatMap(({ steps = [] }) => steps.map((step) => step.with?.["node-version"]));
    expect(versions.filter((version) => version !== undefined && version !== 24)).toEqual([]);
  });
});
