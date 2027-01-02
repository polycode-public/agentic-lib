// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Who starts a run of the engine. The tests evaluate the `if:` of each job as GitHub does, for the events of a person and
// for those of the repository.

import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const load = (path) => yaml.load(readFileSync(join(ROOT, path), "utf8"));
const SEEDS = readdirSync(join(ROOT, "seeds/workflows")).map((name) => `seeds/workflows/${name}`);
const TRANSFORM = load(".github/workflows/transform.yml").jobs;

const KNOWN = ["OWNER", "MEMBER", "COLLABORATOR"];
const OTHERS = ["CONTRIBUTOR", "FIRST_TIMER", "FIRST_TIME_CONTRIBUTOR", "MANNEQUIN", "NONE", undefined];
// What no person outside the repository starts.
const OF_THE_REPOSITORY = ["workflow_dispatch", "schedule", "push", "workflow_call"];

// An expression of GitHub Actions as JavaScript: a missing property is null, and the operators are the same ones.
function holds(expression, github) {
  const source = expression.replace(
    /\bgithub((?:\.\w+)+)/g,
    (_all, path) => `(github${path.replaceAll(".", "?.")} ?? null)`,
  );
  const contains = (where, what) => (Array.isArray(where) ? where.includes(what) : String(where ?? "").includes(what));
  // The source is a workflow of this repository.
  // eslint-disable-next-line sonarjs/code-eval
  return Boolean(new Function("github", "contains", "fromJSON", `return (${source});`)(github, contains, JSON.parse));
}

// An event that the seed acts on, with an author of this association.
const EVENTS = {
  issue_comment: (author_association) => ({
    issue: { number: 7, pull_request: {}, author_association: "OWNER" },
    comment: { body: "@agentic-lib please", author_association },
  }),
  pull_request_review: (author_association) => ({
    pull_request: { number: 7, author_association: "OWNER" },
    review: { state: "changes_requested", author_association },
  }),
  issues: (author_association) => ({ issue: { number: 7, author_association }, label: { name: "ready" } }),
};

// A job that gets a secret, or the right to write.
function hasPower(workflow, job) {
  const rights = job.permissions ?? workflow.permissions ?? "write-all";
  const writes = typeof rights === "string" ? rights !== "read-all" : Object.values(rights).includes("write");
  return writes || Boolean(job.secrets) || JSON.stringify(job).includes("secrets.");
}

// The jobs of a workflow that an event of a person starts for somebody who is no owner, member or collaborator.
function openJobs(workflow) {
  const { on } = workflow;
  const events = typeof on === "string" ? [on] : Array.isArray(on) ? on : Object.keys(on); // eslint-disable-line sonarjs/no-nested-conditional
  return events
    .filter((event) => !OF_THE_REPOSITORY.includes(event))
    .flatMap((event) =>
      Object.entries(workflow.jobs)
        .filter(([, job]) => hasPower(workflow, job))
        .filter(([, job]) => {
          // An event that this test cannot build counts as open.
          if (!EVENTS[event] || !job.if) return true;
          return OTHERS.some((association) => holds(job.if, { event_name: event, event: EVENTS[event](association) }));
        })
        .map(([name]) => `${name} on ${event}`),
    );
}

describe("the workflows of the seeds", () => {
  it.each(SEEDS)("%s starts for an owner, a member and a collaborator alone", (path) => {
    expect(openJobs(load(path))).toEqual([]);
  });

  it.each([
    ["on-review", "issue_comment"],
    ["on-review", "pull_request_review"],
    ["on-intent", "issues"],
  ])("%s starts on %s for each of the three", (name, event) => {
    const [job] = Object.values(load(`seeds/workflows/${name}.yml`).jobs);
    for (const association of KNOWN)
      expect(holds(job.if, { event_name: event, event: EVENTS[event](association) }), association).toBe(true);
  });

  it.each([
    ["on-review", "workflow_dispatch"],
    ["on-intent", "workflow_dispatch"],
    ["on-intent", "push"],
  ])("%s starts on %s", (name, event) => {
    const [job] = Object.values(load(`seeds/workflows/${name}.yml`).jobs);
    expect(holds(job.if, { event_name: event, event: {} })).toBe(true);
  });

  it.each(SEEDS)("%s starts on no push of a tag", (path) => {
    // With neither branches nor tags, a push of a tag starts a workflow, whatever its `paths` say.
    const { on } = load(path);
    if (on.push) expect(on.push.branches ?? on.push["branches-ignore"]).toBeTruthy();
    expect(on.push?.tags).toBeUndefined();
  });

  it("is open when it has no test, a test of another author, or an event that this file does not know", () => {
    const job = { uses: "x", secrets: "inherit" };
    expect(openJobs({ on: { issues: {} }, jobs: { a: job } })).toEqual(["a on issues"]);
    const other = { ...job, if: `contains(fromJSON('["OWNER"]'), github.event.issue.author_association)` };
    expect(openJobs({ on: ["issue_comment"], jobs: { a: other } })).toEqual(["a on issue_comment"]);
    expect(openJobs({ on: "discussion_comment", jobs: { a: other } })).toEqual(["a on discussion_comment"]);
    const reader = { on: "pull_request", permissions: { contents: "read" }, jobs: { a: { steps: [] } } };
    expect(openJobs(reader)).toEqual([]);
  });

  // By default one run waits in a group, and the next one cancels it. With queue: max, up to 100 wait, the first one first:
  // https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency
  it("each group of the seeds and of transform.yml keeps each run that waits", () => {
    const groups = [...SEEDS, ".github/workflows/transform.yml"].flatMap((path) => {
      const { concurrency, jobs } = load(path);
      return [concurrency, ...Object.values(jobs).map((job) => job.concurrency)]
        .filter(Boolean)
        .map((group) => [path, group["cancel-in-progress"], group.queue]);
    });
    expect(groups).toHaveLength(5);
    for (const group of groups) expect(group).toEqual([group[0], false, "max"]);
  });

  it.each([...SEEDS, ".github/workflows/transform.yml"])("%s has its concurrency group in the job", (path) => {
    const { concurrency, jobs } = load(path);
    expect(concurrency).toBeUndefined();
    const first = Object.values(jobs).filter((job) => job.if && !job.needs);
    for (const job of jobs.transform ? [jobs.transform, jobs.bedrock] : first)
      expect(job.concurrency.group).toBeTruthy();
  });

  it("on-schedule gives fix-ci the number of a pull request", () => {
    const { on, jobs } = load("seeds/workflows/on-schedule.yml");
    expect(on.workflow_dispatch.inputs.type.options).toContain("fix-ci");
    expect(on.workflow_dispatch.inputs.work_item.type).toBe("string");
    expect(jobs.tend.with.work_item).toBe("${{ inputs.work_item || '0' }}");
  });
});

describe("transform.yml", () => {
  const starts = (event_name, event = {}) => holds(TRANSFORM.read.if, { event_name, event });

  it.each(Object.keys(EVENTS))("starts on %s of its caller for the three alone", (event) => {
    for (const association of KNOWN) expect(starts(event, EVENTS[event](association)), association).toBe(true);
    for (const association of OTHERS) expect(starts(event, EVENTS[event](association)), association).toBe(false);
  });

  it("starts by hand, on a schedule and on a push, and on no event without an author that it knows", () => {
    for (const event of ["workflow_dispatch", "schedule", "push"]) expect(starts(event), event).toBe(true);
    for (const event of ["pull_request", "pull_request_target", "fork", "discussion_comment"])
      expect(starts(event, { pull_request: { author_association: "NONE" } }), event).toBe(false);
  });

  it("leaves no token on the runner", () => {
    const steps = Object.values(TRANSFORM).flatMap((job) => job.steps);
    const checkouts = steps.filter(({ uses }) => uses?.startsWith("actions/checkout@"));
    expect(checkouts.map((step) => step.with["persist-credentials"])).toEqual([false, false, false, false, false]);
  });

  it.each(["on-intent", "on-review", "on-schedule"])("asks for no permission that %s does not give", (name) => {
    // GitHub starts no run when a job of the called workflow names more than the caller gives.
    const given = load(`seeds/workflows/${name}.yml`).permissions;
    const older = { "contents": "write", "pull-requests": "write", "id-token": "write" };
    expect(load(".github/workflows/transform.yml").permissions).toBeUndefined();
    for (const [job, { permissions = {} }] of Object.entries(TRANSFORM))
      for (const [scope, right] of Object.entries(permissions))
        for (const caller of [given, older]) expect([right, "write"], `${job}: ${scope}`).toContain(caller[scope]);
    expect(TRANSFORM.read.permissions).toBeUndefined();
  });

  it.each(["on-intent", "on-schedule"])("can read the issue that %s gives, also in a private repository", (name) => {
    expect(load(`seeds/workflows/${name}.yml`).permissions.issues).toBe("read");
  });

  it("starts no other job when the first one does not start", () => {
    const { read, ...others } = TRANSFORM;
    expect(read.needs).toBeUndefined();
    for (const [name, { needs, if: test = "" }] of Object.entries(others)) {
      expect([needs].flat(), name).toContain("read");
      // With one of these, a job starts also after one that was skipped. So it asks for the end of a job that ran claude.
      const [, lanes = test] = /^\$\{\{ !cancelled\(\) && \((.*)\) \}\}$/.exec(test) ?? [];
      expect(lanes, name).not.toMatch(/always\(|cancelled\(|failure\(/);
      if (lanes !== test)
        expect(lanes).toBe("needs.transform.result == 'success' || needs.bedrock.result == 'success'");
    }
  });
});

describe("the texts for claude", () => {
  it.each(["components/prompts/tend.md", "components/agents/definition-of-done.md", "seeds/AGENTS.md"])(
    "%s leaves the pull request to the workflow",
    (path) => {
      const text = readFileSync(join(ROOT, path), "utf8").replace(/\s+/g, " ");
      expect(text).toMatch(/workflow (?:then )?commits (?:it|them) and opens the \**draft (?:PR|pull request)/i);
      expect(text).not.toMatch(/(?:and|; )open (?:a|the) (?:draft )?PR/i);
    },
  );
});
