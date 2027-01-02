// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The stacks of a branch, an option that is off until the repository variable DEPLOY_BRANCHES is "on".

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

// Two branches whose names differ in a character that a stack name cannot have get two stages, by the hash.
export function stageOfBranch(branch) {
  const words = branch.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-/, "").slice(0, 10).replace(/-$/, "");
  return ["b", words, createHash("sha256").update(branch).digest("hex").slice(0, 6)].filter(Boolean).join("-");
}

// The problems of a folder of templates that the code of a branch wrote. Only names of its own stage may be in it, and nothing
// that the CDK would run here, because this step has the keys of AWS and the branch must not get them.
export function problemsOfAssembly(folder, { prefix, repository, stage, account }, regions) {
  const manifest = join(folder, "manifest.json");
  if (!existsSync(manifest)) return [`${folder} holds no templates`];
  const problems = [];
  // The CDK reads the list of the uploads from the file that the manifest names, whatever its name is.
  const lists = new Set(readdirSync(folder).filter((name) => name.endsWith(".assets.json")));
  const { artifacts = {} } = JSON.parse(readFileSync(manifest, "utf8"));
  for (const [id, { type, environment, properties = {} }] of Object.entries(artifacts)) {
    if (type === "cdk:cloud-assembly") problems.push(`${id}: a nested set of templates`);
    if (type === "cdk:asset-manifest") {
      if (properties.file === basename(properties.file ?? "") && existsSync(join(folder, properties.file))) lists.add(properties.file);
      else problems.push(`${id}: a list of uploads that is not in the folder`);
    }
    if (type !== "aws:cloudformation:stack") continue;
    const name = properties.stackName ?? id;
    if (!name.startsWith(`${prefix}-`)) problems.push(`${name}: the name does not start with ${prefix}-`);
    if (!regions.some((region) => environment === `aws://${account}/${region}`)) problems.push(`${name}: it goes to ${environment}`);
    if (properties.tags?.repository !== repository || properties.tags?.stage !== stage) problems.push(`${name}: it has not the tags by which the sweep finds it`);
  }
  for (const file of lists) {
    const { files = {}, dockerImages = {} } = JSON.parse(readFileSync(join(folder, file), "utf8"));
    if (Object.keys(dockerImages).length > 0) problems.push(`${file}: an image, which is built by a command of the branch`);
    for (const { source } of Object.values(files)) {
      if (source.executable) problems.push(`${file}: a command of the branch`);
      else if (/^\/|(^|\/)\.\.(\/|$)/.test(source.path ?? "")) problems.push(`${file}: a path outside the folder`);
    }
  }
  return problems;
}

// The names of the parameters of each template in a folder: { <stack>: [<name>] }.
export function parametersIn(folder) {
  const { artifacts = {} } = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"));
  const stacks = Object.entries(artifacts).filter(([, { type }]) => type === "aws:cloudformation:stack");
  return Object.fromEntries(stacks.map(([id, { properties }]) => [properties.stackName ?? id, Object.keys(JSON.parse(readFileSync(join(folder, basename(properties.templateFile)), "utf8")).Parameters ?? {})]));
}

// The regions in which a branch can have left a stack, also after main dropped its own stack there: those that a policy of
// infra/iam/ gives the deploy role, and us-east-1, where AWS keeps the firewall of CloudFront.
export function regionsOfRole(root) {
  const folder = join(root, "infra/iam");
  const text = readdirSync(folder).map((name) => readFileSync(join(folder, name), "utf8")).join("\n");
  return [...new Set(["us-east-1", ...[...text.matchAll(/cdk-hnb659fds-deploy-role-__ACCOUNT__-([a-z]{2}(?:-[a-z]+)+-\d+)/g)].map(([, region]) => region)])];
}

// The stacks to remove, each with the reason. A stack at work is left for the next sweep.
export function dueOf(stacks, { repository, branches, hours, now = Date.now() }) {
  const stages = new Set(branches.map(stageOfBranch));
  const due = [];
  for (const stack of stacks) {
    const { StackId: id, StackName: name, StackStatus, CreationTime, LastUpdatedTime, ParentId, Tags = [] } = stack;
    const tags = Object.fromEntries(Tags.map(({ Key, Value }) => [Key, Value]));
    if (tags.repository !== repository || !tags.stage?.startsWith("b-") || ParentId || StackStatus.endsWith("_IN_PROGRESS")) continue;
    const age = (now - Date.parse(LastUpdatedTime ?? CreationTime)) / 3600000;
    if (!stages.has(tags.stage)) due.push({ id, name, stack, stage: tags.stage, why: "its branch is gone" });
    else if (age >= hours) due.push({ id, name, stack, stage: tags.stage, why: `its last deploy was ${Math.floor(age)} hours ago` });
  }
  return due;
}

// Removes the stacks. One that gives a value to another stays until the other is gone, so it tries again while one goes.
export async function sweep(live, due) {
  let left = due;
  while (left.length > 0) {
    const again = [];
    for (const one of left) {
      console.log(`write: delete the stack ${one.name}, because ${one.why}`);
      try {
        await one.empty?.();
        live.remove(one.id);
        live.removed(one.id);
      } catch (error) {
        again.push({ ...one, error });
      }
    }
    if (again.length === left.length) throw new Error(again.map(({ name, error }) => `${name} did not go: ${error.message}`).join("\n"));
    left = again;
  }
}
