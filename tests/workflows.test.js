// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2025-2026 Polycode Limited
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "fs";
import { join } from "path";
import yaml from "js-yaml";
import { MAJOR } from "./major.js";

const WF = join(import.meta.dirname, "../.github/workflows");

function stripForYaml(content) {
  return content.replace(/\$\{\{[^}]*\}\}/g, "x").replace(/^(\s*run:\s*)(?!['"|>])([^\n]*:[^\n]*)$/gm, "$1'$2'"); // eslint-disable-line sonarjs/super-linear-regex
}

function load(name) {
  return yaml.load(stripForYaml(readFileSync(join(WF, name), "utf8")));
}

const files = readdirSync(WF)
  .filter((f) => f.endsWith(".yml"))
  .sort();

describe(".github/workflows", () => {
  it("contains exactly init, transform, summary-export, screenshot-publish, test, release", () => {
    expect(files).toEqual([
      "init.yml",
      "release.yml",
      "screenshot-publish.yml",
      "summary-export.yml",
      "test.yml",
      "transform.yml",
    ]);
  });

  describe.each(files)("%s", (name) => {
    it("is valid YAML with name + jobs", () => {
      const doc = load(name);
      expect(doc.name).toBeTruthy();
      expect(doc.jobs).toBeTruthy();
    });
  });
});

describe("the secrets of the reusable workflows", () => {
  const seeds = join(import.meta.dirname, "../seeds/workflows");

  it.each(["init.yml", "summary-export.yml", "transform.yml"])(
    "%s declares each one that it reads, as optional",
    (name) => {
      const raw = readFileSync(join(WF, name), "utf8");
      const { secrets = {} } = yaml.load(raw).on.workflow_call;
      const read = new Set([...raw.matchAll(/\$\{\{[^}]*?secrets\.(\w+)/g)].map(([, secret]) => secret));
      expect(Object.keys(secrets).sort()).toEqual([...read].sort());
      for (const [secret, { required }] of Object.entries(secrets)) expect(required, secret).toBe(false);
    },
  );

  it.each(["on-init.yml", "on-intent.yml", "on-review.yml", "on-schedule.yml"])(
    "%s passes each one by its name",
    (name) => {
      const [job] = Object.values(yaml.load(readFileSync(join(seeds, name), "utf8")).jobs);
      const called = yaml.load(readFileSync(join(WF, job.uses.split("/").at(-1).split("@")[0]), "utf8")).on
        .workflow_call;
      expect(job.secrets).toEqual(
        Object.fromEntries(Object.keys(called.secrets).map((secret) => [secret, `\${{ secrets.${secret} }}`])),
      );
    },
  );
});

describe("init.yml — the reusable seed refresh", () => {
  const doc = load("init.yml");

  it("runs the engine part of the major version", () => {
    const { inputs } = (doc.on || doc.true).workflow_call;
    expect(inputs.ref.default).toBe(`v${MAJOR}`);
    const { run } = doc.jobs.init.steps.find(({ name }) => name === "Run agentic-lib init");
    expect(run).toContain("ARGS=(add engine)");
    expect(run).toContain('[ "${MODE}" = "reset" ] && ARGS=(init --purge)');
  });
});

describe("transform.yml — THE reusable dispatch", () => {
  const raw = readFileSync(join(WF, "transform.yml"), "utf8");
  const doc = load("transform.yml");
  // js-yaml maps bare `on:` to `true`
  const on = doc.on || doc.true;

  it("is a workflow_call with inputs type/work_item/max_turns/model", () => {
    expect(on.workflow_call).toBeTruthy();
    const inputs = Object.keys(on.workflow_call.inputs).sort();
    expect(inputs).toEqual(["max_turns", "model", "type", "work_item"]);
  });

  it("has concurrency keyed on the work item (C8)", () => {
    expect(raw).toMatch(/concurrency:/);
    expect(raw).toMatch(/work_item/);
  });

  it("runs claude -p and gates on a fixes #N trailer (C3)", () => {
    expect(raw).toMatch(/claude -p/);
    expect(raw).toMatch(/--max-turns/);
    expect(raw).toMatch(/fixes #\$\{WI\}/i);
  });

  it("selects the Bedrock lane by env var", () => {
    expect(raw).toMatch(/CLAUDE_CODE_USE_BEDROCK/);
    expect(raw).toMatch(/ANTHROPIC_API_KEY/);
  });
});
