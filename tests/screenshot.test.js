// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026-2027 Polycode Limited

import { readFileSync } from "fs";
import { join } from "path";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";

const workflow = yaml.load(
  readFileSync(join(import.meta.dirname, "../.github/workflows/screenshot-publish.yml"), "utf8"),
);
const runsCode = ({ steps }) => steps.some(({ run = "" }) => /\b(?:npm|npx|node)\b/.test(run));

describe("screenshot-publish.yml", () => {
  it("has no token that writes in a job that runs the code of the repository", () => {
    const jobs = Object.entries(workflow.jobs).filter(([, job]) => runsCode(job));
    expect(jobs).toHaveLength(1);
    for (const [name, job] of jobs) {
      expect(job.permissions ?? workflow.permissions, name).toEqual({ contents: "read" });
      expect(JSON.stringify(job), name).not.toContain("github.token");
      const [checkout] = job.steps;
      expect(checkout.with["persist-credentials"], name).toBe(false);
    }
  });

  it("publishes from a job of its own, when there is a screenshot", () => {
    const { publish } = workflow.jobs;
    expect(publish.permissions).toEqual({ contents: "write" });
    expect(runsCode(publish)).toBe(false);
    expect(publish.if).toBe("needs.screenshot.outputs.found != ''");
  });
});
