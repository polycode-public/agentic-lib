// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Reads the workflows and the local actions: each action pinned by commit, permissions in each workflow, no value of a
// stranger in a script, and no run with the token of this repository on the code of a stranger.

import { get, readYaml } from "./yaml.mjs";

export const isWorkflow = (file) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(file);
export const isAction = (file) => /(^|\/)action\.ya?ml$/.test(file);

const PINNED = /^[^@\s]+@[0-9a-f]{40}$/;
// The fields that a person with no right to write here can set: titles, texts, branch names, names and addresses.
const STRANGER =
  /(?<![\w.])github\s*\.\s*(head_ref|ref_name|ref(?![\w])|event(?![\w.])|event\.(?!repository\.|organization\.|sender\.|pull_request\.base\.)[\w.*]*?\.(title|body|label|head_ref|head_branch|message|name|email|page_name|default_branch|display_title|ref)(?![\w])|event\.(client_payload|ref(?![\w])))|toJSON\s*\(\s*github\s*\)/i;
const PRIVILEGED = ["pull_request_target", "workflow_run"];
// The refs that are of this repository, whoever starts the run.
const OWN_REF = /^\$\{\{\s*github\.(sha|workflow_sha|repository|event\.repository\.default_branch|event\.pull_request\.base\.(sha|ref))\s*\}\}$/;
const STRANGER_CHECKOUT = /\bgh\s+pr\s+checkout\b|\bpull\/[^\s]*\/(head|merge)\b|\bgit\s+(fetch|checkout|switch|pull)\b.*(head_ref|\.head[._]|refs\/pull)/;

function strangersIn(value) {
  const found = [];
  const text = value.lines ? value.lines.join("\n") : value.text;
  for (const match of text.matchAll(/\$\{\{([\s\S]*?)\}\}/g)) {
    const expression = match[1].replace(/\[\s*'([\w-]+)'\s*\]/g, ".$1").replace(/\[[^\]'"]*\]/g, ".*").replace(/'[^']*'/g, "''");
    if (!STRANGER.test(expression)) continue;
    const line = value.line + (value.lines ? text.slice(0, match.index).split("\n").length - 1 : 0);
    found.push({ line, expression: match[1].trim().replace(/\s+/g, " ") });
  }
  return found;
}

// Each list of steps: of the jobs of a workflow, or of a composite action. And each job that calls another workflow.
function stepsOf(root) {
  const jobs = get(root, "jobs")?.map ?? [];
  const lists = [...jobs.map(({ value }) => get(value, "steps")), get(get(root, "runs"), "steps")];
  return { steps: lists.flatMap((list) => list?.seq ?? []), calls: jobs.map(({ value }) => value) };
}

function pinFault(uses, tagAllowed) {
  const ref = uses.text;
  if (ref.startsWith("./")) return undefined;
  if (ref.startsWith("docker://")) return /@sha256:[0-9a-f]{64}$/.test(ref) ? undefined : "an image with no digest @sha256:";
  if (tagAllowed.some((allowed) => ref.startsWith(`${allowed.replace(/[/@]$/, "")}/`) || ref.startsWith(`${allowed.replace(/[/@]$/, "")}@`))) return undefined;
  if (!PINNED.test(ref)) return "not pinned by commit: write the 40 characters of the commit, then # and the version";
  if (!/\d/.test(uses.comment)) return "no version in a comment after the commit";
  return undefined;
}

export function workflowFindings(file, source, { tagAllowed = [] } = {}) {
  const { root, faults } = readYaml(source);
  const findings = faults.map(({ line, text }) => ({ file, line, what: "unreadable", text }));
  const add = (line, what, text) => findings.push({ file, line, what, text });
  const { steps, calls } = stepsOf(root);

  for (const holder of [...steps, ...calls]) {
    const uses = get(holder, "uses");
    if (!uses) continue;
    const fault = pinFault(uses, tagAllowed);
    if (fault) add(uses.line, uses.text, `${uses.text}: ${fault}`);
  }

  for (const step of steps) {
    const scripts = [get(step, "run")];
    if (get(step, "uses")?.text.startsWith("actions/github-script@")) scripts.push(get(get(step, "with"), "script"));
    for (const script of scripts.filter(Boolean)) {
      for (const { line, expression } of strangersIn(script)) {
        add(line, expression, `a value of a stranger stands in a script: \${{ ${expression} }}. Give it in env: and use the variable`);
      }
    }
  }

  if (!isWorkflow(file)) return findings;

  const jobs = get(root, "jobs")?.map ?? [];
  const top = get(root, "permissions");
  if (top?.text === "write-all") add(top.line, "write-all", "permissions: write-all. Name each permission that a job needs");
  for (const { key, line, value } of jobs) {
    const own = get(value, "permissions");
    if (own?.text === "write-all") add(own.line, "write-all", "permissions: write-all. Name each permission that the job needs");
    if (!top && !own) add(line, "permissions", `the job ${key} has no permissions, and the workflow has none for all jobs`);
  }

  const on = root.map?.find(({ key }) => key === "on" || key === "true")?.value;
  const events = on?.map?.map(({ key }) => key) ?? on?.seq?.map(({ text }) => text) ?? (on?.text ?? "").split(/[^\w]+/);
  const privileged = PRIVILEGED.filter((event) => events.includes(event));
  if (privileged.length === 0) return findings;
  const refused = (line, what) => add(line, privileged[0], `${privileged.join(" and ")} gives the run the secrets and the token of this repository, and ${what}`);
  for (const step of steps) {
    if (get(step, "uses")?.text.startsWith("actions/checkout@")) {
      for (const key of ["ref", "repository"]) {
        const value = get(get(step, "with"), key);
        if (value?.text.includes("${{") && !OWN_REF.test(value.text)) refused(value.line, `this checkout takes ${key}: ${value.text}`);
        if (/refs\/pull\//.test(value?.text ?? "") && !value.text.includes("${{")) refused(value.line, `this checkout takes the code of a pull request`);
      }
    }
    const run = get(step, "run");
    for (const [index, line] of (run?.lines ?? [run?.text ?? ""]).entries()) {
      if (STRANGER_CHECKOUT.test(line)) refused(run.line + index, "this script gets the code of a pull request");
    }
  }
  return findings;
}
