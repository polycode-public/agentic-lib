// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// release.yml is the first user of the part npm: its jobs are those of the part's workflow, and the move of the major tag.

import "../kit/test/kit/own-env.mjs";
import { execFileSync, spawnSync } from "child_process";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import yaml from "js-yaml";
import { afterAll, describe, expect, it } from "vitest";
import { newFolder, removeFolders } from "./kit-world.js";

const ROOT = join(import.meta.dirname, "..");
const load = (path) => yaml.load(readFileSync(join(ROOT, path), "utf8"));
const release = load(".github/workflows/release.yml");
const part = load("parts/npm/files/.github/workflows/npm-release.yml");
const testing = load(".github/workflows/test.yml");
const BROWSER = "npx playwright install --with-deps chromium";

// What differs by design: the folder of the program, the script that proves the package, and the Node version by .nvmrc.
const plain = (job) =>
  JSON.parse(
    JSON.stringify({ ...job, "timeout-minutes": 0 })
      .replaceAll("parts/npm/files/bin/", "bin/")
      .replaceAll(" --run tests/installed.mjs", "")
      .replaceAll('"node-version":24', '"node-version-file":".nvmrc"'),
  );

afterAll(removeFolders);

describe("release.yml", () => {
  it("moves the major tag to a newer version, and never back to an older one", () => {
    const folder = newFolder();
    const git = (...args) => execFileSync("git", args, { cwd: folder, encoding: "utf8", stdio: "pipe" }).trim();
    const own = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"];
    git("init", "-q", "--bare", "origin");
    git("init", "-q", "-b", "main", "work");
    git("-C", "work", "remote", "add", "origin", join(folder, "origin"));
    const commits = {};
    for (const version of ["9.1.0", "9.2.0", "9.10.0"]) {
      writeFileSync(join(folder, "work/package.json"), JSON.stringify({ version }));
      git("-C", "work", "add", "package.json");
      git("-C", "work", ...own, "commit", "-q", "-m", version);
      git("-C", "work", "tag", `v${version}`);
      commits[version] = git("-C", "work", "rev-parse", "HEAD");
    }
    git("-C", "work", "push", "-q", "origin", "main", "--tags");
    const script = release.jobs["major-tag"].steps.at(-1).run;
    let run = 0;
    const moved = (version) => {
      run += 1;
      const checkout = `checkout-${run}`;
      mkdirSync(join(folder, checkout));
      git("clone", "-q", "--depth", "1", "--branch", `v${version}`, `file://${join(folder, "origin")}`, checkout);
      const { status, stderr } = spawnSync("bash", ["-c", script], { cwd: join(folder, checkout), encoding: "utf8" });
      expect({ status, stderr: status === 0 ? "" : stderr }).toEqual({ status: 0, stderr: "" });
      return git("-C", "origin", "rev-parse", "v9");
    };
    for (const [version, at] of [
      ["9.1.0", "9.1.0"],
      ["9.2.0", "9.2.0"],
      ["9.1.0", "9.2.0"],
      ["9.10.0", "9.10.0"],
      ["9.2.0", "9.10.0"],
      ["9.10.0", "9.10.0"],
    ])
      expect(moved(version)).toBe(commits[at]);
  });

  it.each(["publish", "prove"])("has the job %s of the part npm", (name) => {
    expect(plain(release.jobs[name])).toEqual(plain(part.jobs[name]));
  });

  it("starts at a tag vN.N.N alone", () => {
    expect(release.on).toEqual({ push: { tags: ["v[0-9]+.[0-9]+.[0-9]+"] } });
  });

  it("has the job test of the part npm, which also builds, and the tests of the kit with their browser", () => {
    const { steps, ...rest } = plain(part.jobs.test);
    const own = steps.filter(({ run }) => run !== "npm run build --if-present");
    const at = own.findIndex(({ run }) => run === "npm test") + 1;
    own.splice(at, 0, { run: "npm run test:kit" });
    own.splice(own.findIndex(({ run }) => run === "npm ci") + 1, 0, { run: BROWSER });
    expect(plain(release.jobs.test)).toEqual({ ...rest, steps: own });
    // A package with no Playwright has the workflow of the part, so the step is not there.
    expect(JSON.stringify(part)).not.toContain("playwright");
  });

  it("runs each test of test.yml before the publication", () => {
    const commands = ({ steps }) => steps.map(({ run = "" }) => run).filter((run) => /^npm (test|run test)/.test(run));
    expect(commands(release.jobs.test)).toEqual(commands(testing.jobs.test));
  });

  it("is the one that publishes: test.yml has the browser, and no way to npm", () => {
    const runs = testing.jobs.test.steps.map(({ run }) => run);
    expect(runs.indexOf(BROWSER)).toBeGreaterThan(runs.indexOf("npm ci"));
    expect(runs.indexOf("npm run test:kit")).toBeGreaterThan(runs.indexOf(BROWSER));
    expect(testing.permissions).toEqual({ contents: "read" });
    const said = JSON.stringify(testing);
    for (const way of ["id-token", "write-all", "npm publish", "npm-release", "npm stage", "secrets.", "environment"])
      expect(said).not.toContain(way);
  });

  it("moves the major tag after the proof, and only that job writes to the repository", () => {
    expect(release.jobs["major-tag"].needs).toBe("prove");
    const writers = Object.keys(release.jobs).filter((name) => release.jobs[name].permissions?.contents === "write");
    expect(writers).toEqual(["major-tag"]);
    expect(release.permissions).toEqual({ contents: "read" });
  });

  it("needs the same version in package.json and package-lock.json", () => {
    const lock = load("package-lock.json");
    const { version } = load("package.json");
    expect([lock.version, lock.packages[""].version]).toEqual([version, version]);
  });
});
