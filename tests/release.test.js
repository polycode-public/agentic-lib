// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// release.yml is the first user of the part npm: its jobs are those of the part's workflow, and the move of the major tag.

import { readFileSync } from "fs";
import { join } from "path";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const load = (path) => yaml.load(readFileSync(join(ROOT, path), "utf8"));
const release = load(".github/workflows/release.yml");
const part = load("parts/npm/files/.github/workflows/npm-release.yml");

// What differs by design: the folder of the program, the script that proves the package, and the Node version by .nvmrc.
const plain = (job) =>
  JSON.parse(
    JSON.stringify({ ...job, "timeout-minutes": 0 })
      .replaceAll("parts/npm/files/bin/", "bin/")
      .replaceAll(" --run tests/installed.mjs", "")
      .replaceAll('"node-version":24', '"node-version-file":".nvmrc"'),
  );

describe("release.yml", () => {
  it.each(["publish", "prove"])("has the job %s of the part npm", (name) => {
    expect(plain(release.jobs[name])).toEqual(plain(part.jobs[name]));
  });

  it("has the job test of the part npm, which also builds", () => {
    const { steps, ...rest } = plain(part.jobs.test);
    const own = steps.filter(({ run }) => run !== "npm run build --if-present");
    expect(plain(release.jobs.test)).toEqual({ ...rest, steps: own });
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
