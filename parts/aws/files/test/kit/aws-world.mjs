// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// An AWS account and a GitHub repository in one JSON file, behind programs named `aws`, `gh` and `cdk`. They answer the
// calls that bin/aws-setup and bin/aws-remove make, change the file on a write, and keep each call. A call that they do not
// know fails, so a new call of a program shows in the tests.

import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HERE } from "../../lib/repositories.mjs";

export const ACCOUNT = "111122223333";
export const SUBJECT = "repo:owner/app:ref:refs/heads/main";
const REGIONS = ["eu-west-2", "us-east-1", "ap-south-1"];
const tagged = (tags) => Object.entries(tags).map(([Key, Value]) => ({ Key, Value }));

export function makeWorld({ facts = "", ...given } = {}) {
  const root = mkdtempSync(join(tmpdir(), "aws-world-"));
  const programs = join(root, "programs");
  const repository = join(root, "app");
  for (const part of ["bin", "lib", "infra"]) cpSync(join(HERE, part), join(repository, part), { recursive: true });
  writeFileSync(join(repository, "repositories.toml"), `[supervisor]\nfolder = "app"\ngithub = "owner/app"\naws_account = "${ACCOUNT}"\naws_profile = "sandbox"\naws_region = "eu-west-2"\n${facts}`);
  mkdirSync(join(repository, "node_modules/.bin"), { recursive: true });
  mkdirSync(programs);
  for (const file of [join(programs, "aws"), join(programs, "gh"), join(repository, "node_modules/.bin/cdk")]) {
    writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${fileURLToPath(import.meta.url)}" "${basename(file)}" "$@"\n`);
    chmodSync(file, 0o755);
  }
  const file = join(root, "world.json");
  writeFileSync(file, JSON.stringify({ caller: ACCOUNT, provider: false, bootstrap: false, roles: {}, variables: {}, stacks: [], runs: [], closed: [], stuck: [], calls: [], ...given }));
  const read = () => JSON.parse(readFileSync(file, "utf8"));
  return {
    read,
    remove: () => rmSync(root, { recursive: true, force: true }),
    // Runs a program of the repository: { status, text, writes }. The writes are those of this run.
    run(program, ...args) {
      const before = read().calls.length;
      const env = { ...process.env, AWS_WORLD: file, PATH: `${programs}${delimiter}${process.env.PATH}` };
      delete env.AWS_PROFILE;
      const { status, stdout, stderr } = spawnSync(join(repository, "bin", program), args, { cwd: root, encoding: "utf8", env });
      const writes = read().calls.slice(before).filter(({ write }) => write).map(({ call }) => call);
      return { status, text: `${stdout}${stderr}`, writes };
    },
  };
}

// A stack as CloudFormation describes it.
export const stackOf = (name, tags, more = {}) => ({ region: "eu-west-2", StackName: name, StackId: `arn:aws:cloudformation:eu-west-2:${ACCOUNT}:stack/${name}/1`, Tags: tagged(tags), ...more });

function answer(program, words, world) {
  const option = (name) => words[words.indexOf(name) + 1];
  const role = () => world.roles[option("--role-name")];
  const absent = (text) => ({ error: text });
  const inRegion = () => world.stacks.filter(({ region }) => region === option("--region"));
  const json = (value) => ({ out: JSON.stringify(value) });
  const save = (change) => {
    change();
    return { write: true };
  };
  const document = () => JSON.parse(readFileSync(option("--policy-document").replace("file://", ""), "utf8"));
  const call = program === "aws" ? `aws ${words[0]} ${words[1]}` : program === "cdk" ? `cdk ${words[0]}` : `gh ${words[0]}`;

  const calls = {
    "aws sts get-caller-identity": () => (world.caller ? { out: world.caller } : absent("Token has expired and refresh failed")),
    "aws iam get-open-id-connect-provider": () => (world.provider ? json({ ClientIDList: world.audiences ?? ["sts.amazonaws.com"] }) : absent("An error occurred (NoSuchEntity)")),
    "aws iam create-open-id-connect-provider": () => save(() => (world.provider = true)),
    "aws iam get-role": () => {
      if (world.denied) return absent("An error occurred (AccessDenied)");
      const found = role();
      return found ? json({ Role: { Tags: tagged(found.tags), AssumeRolePolicyDocument: found.trust } }) : absent("An error occurred (NoSuchEntity)");
    },
    "aws iam create-role": () =>
      save(() => {
        const [first, second] = [words.indexOf("--tags") + 1, words.indexOf("--tags") + 2].map((at) => words[at].match(/^Key=(.*),Value=(.*)$/).slice(1));
        world.roles[option("--role-name")] = { tags: Object.fromEntries([first, second]), trust: JSON.parse(readFileSync(option("--assume-role-policy-document").replace("file://", ""), "utf8")), policies: {} };
      }),
    "aws iam update-assume-role-policy": () => save(() => (role().trust = document())),
    "aws iam tag-role": () => save(() => (role().tags = Object.fromEntries(words.slice(words.indexOf("--tags") + 1).map((word) => word.match(/^Key=(.*),Value=(.*)$/).slice(1))))),
    "aws iam put-role-policy": () => save(() => (role().policies[option("--policy-name")] = document())),
    "aws iam list-role-policies": () => json({ PolicyNames: Object.keys(role().policies) }),
    "aws iam list-attached-role-policies": () => (option("--role-name").startsWith("cdk-") ? json({ AttachedPolicies: [{ PolicyName: "AdministratorAccess" }] }) : json({ AttachedPolicies: [] })),
    "aws iam delete-role-policy": () => save(() => delete role().policies[option("--policy-name")]),
    "aws iam delete-role": () => (Object.keys(role().policies).length ? absent("DeleteConflict") : save(() => delete world.roles[option("--role-name")])),
    "aws ec2 describe-regions": () => json({ Regions: REGIONS.map((RegionName) => ({ RegionName })) }),
    "aws cloudformation describe-stacks": () => {
      if (option("--stack-name") === "CDKToolkit") return world.bootstrap ? json({ Stacks: [{}] }) : absent("Stack with id CDKToolkit does not exist");
      return world.closed.includes(option("--region")) ? absent("An error occurred (AccessDenied)") : json({ Stacks: inRegion() });
    },
    "aws cloudformation delete-stack": () => save(() => {}),
    // A stack that another one takes a value from stays until the other is gone.
    "aws cloudformation wait": () => {
      const stack = inRegion().find(({ StackId }) => StackId === option("--stack-name"));
      if (world.stuck.includes(stack.StackName) || world.stacks.some(({ needs }) => needs === stack.StackName)) return absent("Waiter StackDeleteComplete failed");
      world.stacks = world.stacks.filter((other) => other !== stack);
      return { out: "" };
    },
    "aws cloudformation list-stack-resources": () => json({ StackResourceSummaries: [{ ResourceStatus: "DELETE_SKIPPED", ResourceType: "AWS::S3::Bucket", PhysicalResourceId: "a-bucket" }, { ResourceStatus: "DELETE_COMPLETE" }] }),
    "cdk bootstrap": () => save(() => (world.bootstrap = true)),
    "gh api": () => {
      const path = words[1];
      if (path.endsWith("/oidc/customization/sub")) return { out: "repo:owner/app" };
      if (path.includes("/workflows/deploy.yml/runs")) return world.runs ? json({ workflow_runs: world.runs }) : absent("gh: Not Found (HTTP 404)");
      const variable = path.match(/^repos\/owner\/app\/actions\/variables\/(\w+)$/)?.[1];
      if (!variable) return absent(`unknown path ${path}`);
      return variable in world.variables ? json({ name: variable }) : absent("gh: Not Found (HTTP 404)");
    },
    "gh variable": () => save(() => (words[1] === "set" ? (world.variables[words[2]] = option("--body")) : delete world.variables[words[2]])),
  };
  return { call, ...(calls[call]?.() ?? absent(`the test world does not know: ${call}`)) };
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.env.AWS_WORLD) {
  const [program, ...words] = process.argv.slice(2);
  const world = JSON.parse(readFileSync(process.env.AWS_WORLD, "utf8"));
  const { call, out, error, write = false } = answer(program, words, world);
  world.calls.push({ call: call === "gh variable" ? `gh variable ${words[1]} ${words[2]}` : call, write });
  writeFileSync(process.env.AWS_WORLD, JSON.stringify(world));
  if (out) console.log(out);
  if (error) {
    console.error(error);
    process.exit(254);
  }
}
