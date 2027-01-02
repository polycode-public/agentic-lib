// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2025-2026 Polycode Limited
import "../kit/test/kit/own-env.mjs";
import { describe, it, expect } from "vitest";
import { spawnSync } from "child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import yaml from "js-yaml";
import { workflowFindings } from "../parts/security-checks/files/lib/security-checks/workflows.mjs";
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

// Each workflow of this repository, and each one that it lays in another.
const ROOT = join(import.meta.dirname, "..");
const ALL = [
  ".github/workflows",
  "seeds/workflows",
  "kit/.github/workflows",
  ...readdirSync(join(ROOT, "parts")).map((part) => `parts/${part}/files/.github/workflows`),
]
  .filter((folder) => existsSync(join(ROOT, folder)))
  .flatMap((folder) => readdirSync(join(ROOT, folder)).map((name) => `${folder}/${name}`))
  .filter((path) => path.endsWith(".yml"));

// The lines, but for comments, with a host of ours or with an address that is a default: `default: https://...`, `|| 'https://...'`.
function hostsIn(text) {
  const lines = text.split("\n").filter((line) => !line.trimStart().startsWith("#"));
  return lines.filter(
    (line) => /polycode\.co\.uk|intent[iï]on\.com/.test(line) || /(?:default:|\|\|) ?["']?https?:/.test(line),
  );
}

it("a host of ours and an address that is a default are found, and a comment passes", () => {
  for (const wrong of [
    'default: "https://graph.example.com"',
    "URL: ${{ vars.URL || 'https://graph.example.com' }}",
    "run: curl https://graph.polycode.co.uk/x",
  ])
    expect(hostsIn(wrong), wrong).toHaveLength(1);
  expect(hostsIn("# see https://graph.polycode.co.uk\nURL: ${{ vars.URL }}\n")).toEqual([]);
});

describe.each(ALL)("%s", (path) => {
  const text = readFileSync(join(ROOT, path), "utf8");
  const workflow = yaml.load(text);
  const steps = Object.values(workflow.jobs).flatMap((job) => job.steps ?? []);

  // A key goes to the address that a run uses. So the person gives each address, and a run with none sends nothing.
  it("has no host of ours, and no address as the default of an input or a variable", () => {
    expect(hostsIn(text)).toEqual([]);
  });

  it("has no expression in a script, so a value of an event or an input is no code", () => {
    const scripts = steps.flatMap((step) => [step.run, step.with?.script]).filter(Boolean);
    expect(scripts.filter((script) => script.includes("${{"))).toEqual([]);
  });

  it("does not start on pull_request_target, which gives the code of a stranger the token of the repository", () => {
    const on = workflow.on ?? workflow.true;
    const events = typeof on === "string" ? [on] : Array.isArray(on) ? on : Object.keys(on); // eslint-disable-line sonarjs/no-nested-conditional
    expect(events).not.toContain("pull_request_target");
  });

  it("runs no hook of the repository when it commits or pushes", () => {
    for (const { name, run = "", env = {} } of steps) {
      const lines = run.split("\n").filter((line) => /^[^#]*\bgit\b.* (?:commit|push) /.test(line));
      const given = Object.entries(env).some(
        ([key, value]) =>
          value === "core.hooksPath" && env[key.replace("KEY", "VALUE")] === "/dev/null" && env.GIT_CONFIG_COUNT,
      );
      const exported = /GIT_CONFIG_KEY_(\d)="core\.hooksPath" GIT_CONFIG_VALUE_\1="\/dev\/null"/.test(run);
      if (given || exported) continue;
      expect(
        lines.filter((line) => !line.includes("-c core.hooksPath=/dev/null")),
        name,
      ).toEqual([]);
    }
  });

  // A run on main that obeys the text of a stranger can write a cache of main, and unpacking a cache writes files and runs none of
  // our checks. setup-node makes a cache by itself when package.json names npm as its package manager.
  it("restores no cache in a job that can write, or that has a secret of any name", () => {
    const expressions = (part) => [...JSON.stringify(part ?? {}).matchAll(/\$\{\{(.*?)\}\}/g)].map(([, text]) => text);
    // `steps.<id>.outputs.secrets` is no secret, and `secrets['A']` and `toJSON(secrets)` are.
    const hasSecret = (part) => expressions(part).some((text) => /(?<![\w.-])secrets\b/.test(text));
    const found = Object.entries(workflow.jobs).flatMap(([name, job]) => {
      const rights = job.permissions ?? workflow.permissions ?? {};
      const canWrite = rights === "write-all" || Object.values(rights).includes("write");
      if (!canWrite && !hasSecret(job) && !hasSecret(workflow.env)) return [];
      return (job.steps ?? [])
        .filter(({ uses = "", with: given = {} }) => {
          if (/^actions\/cache/.test(uses)) return true;
          return uses.startsWith("actions/setup-node@") && (given.cache || given["package-manager-cache"] !== false);
        })
        .map(({ uses }) => `${name}: ${uses.split("@")[0]}`);
    });
    expect(found).toEqual([]);
  });

  it("passes the check of the part security-checks", () => {
    const findings = workflowFindings(`.github/workflows/${path.split("/").at(-1)}`, text, {
      tagAllowed: ["polycode-public/agentic-lib"],
    });
    // The check reads the steps of an alias at their anchor. The job read of transform.yml names no permissions, by design.
    const known = /^an alias:|^the job read has no permissions/;
    expect(findings.filter((finding) => !known.test(finding.text))).toEqual([]);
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

describe("summary-export.yml", () => {
  const { steps, env } = yaml.load(readFileSync(join(WF, "summary-export.yml"), "utf8")).jobs.export;
  // The first step, as a runner starts it: { code, out, skips }.
  function guard(given) {
    const folder = mkdtempSync(join(tmpdir(), "summary-"));
    const output = join(folder, "output");
    writeFileSync(output, "");
    const { status, stdout } = spawnSync("bash", ["-e", "-c", steps[0].run], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, KEY: "", GID: "", MARGINALIA_URL: "", ...given },
    });
    const skips = readFileSync(output, "utf8").includes("skip=true");
    rmSync(folder, { recursive: true });
    return { code: status, out: stdout, skips };
  }

  it("stops before it sends the key when no address is set, and names the variable", () => {
    const { code, out } = guard({ KEY: "k", GID: "g" });
    expect(code).toBe(1);
    expect(out).toMatch(/Set the repository variable MARGINALIA_BASE_URL.*Nothing was sent/);
    expect(steps[0].run).not.toContain("curl");
  });

  it("goes on with an address, from the input or the variable, and leaves a repository with no graph alone", () => {
    expect(env.MARGINALIA_URL).toBe("${{ inputs.marginalia_url || vars.MARGINALIA_BASE_URL }}");
    expect(guard({ KEY: "k", GID: "g", MARGINALIA_URL: "https://graph.example.com" })).toMatchObject({
      code: 0,
      skips: false,
    });
    expect(guard({})).toMatchObject({ code: 0, skips: true });
  });
});

describe("init.yml — the reusable seed refresh", () => {
  const doc = load("init.yml");

  it("runs the engine part of the major version", () => {
    const { inputs } = (doc.on || doc.true).workflow_call;
    expect(inputs.ref.default).toBe(`v${MAJOR}`);
    const { run } = doc.jobs.init.steps.find(({ name }) => name === "Run agentic-lib init");
    expect(run).toContain("ARGS=(add engine)");
    expect(run).toContain('[ "${MODE}" = "reset" ] && ARGS=(init --purge)');
    // Its result is a pull request, where a person sees each file that changes.
    expect(run).toContain("ARGS+=(--adopt)");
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
