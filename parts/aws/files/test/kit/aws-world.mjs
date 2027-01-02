// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// An AWS account and a GitHub repository in one JSON file, behind programs named `aws`, `gh` and `cdk`. They answer the
// calls that bin/aws-setup and bin/aws-remove make, and those of a deploy, change the file on a write, and keep each call. A
// call that they do not know fails, so a new call of a program shows in the tests. `cdk deploy --app <folder>` puts the
// templates of the folder in the world with a copy of each function beside the file, so that a test can serve what is live.

import "./own-env.mjs";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HERE } from "../../lib/repositories.mjs";

export const ACCOUNT = "111122223333";
export const SUBJECT = "repo:owner/app:ref:refs/heads/main";
export const REPOSITORY_ID = "34";
const REGIONS = ["eu-west-2", "us-east-1", "ap-south-1"];
const tagged = (tags) => Object.entries(tags).map(([Key, Value]) => ({ Key, Value }));

// `profile` is the fact aws_profile, and null gives the facts of a repository that a person set up with a browser alone.
export function makeWorld({ facts = "", profile = "sandbox", ...given } = {}) {
  const root = mkdtempSync(join(tmpdir(), "aws-world-"));
  const programs = join(root, "programs");
  const repository = join(root, "app");
  // The part headless has settings that its setup reads.
  for (const part of ["bin", "lib", "infra", "headless"].filter((name) => existsSync(join(HERE, name)))) cpSync(join(HERE, part), join(repository, part), { recursive: true });
  writeFileSync(join(repository, "repositories.toml"), `[supervisor]\nfolder = "app"\ngithub = "owner/app"\naws_account = "${ACCOUNT}"\n${profile ? `aws_profile = "${profile}"\n` : ""}aws_region = "eu-west-2"\n${facts}`);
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
    // An object at the end gives more of the environment.
    run(program, ...given) {
      const more = typeof given.at(-1) === "object" ? given.at(-1) : {};
      const args = given.filter((word) => word !== more);
      const before = read().calls.length;
      const env = { ...process.env, AWS_WORLD: file, PATH: `${programs}${delimiter}${process.env.PATH}` };
      for (const name of ["AWS_PROFILE", "AWS_ACCESS_KEY_ID", "AWS_CONTAINER_CREDENTIALS_FULL_URI"]) delete env[name];
      delete env.DEPLOY_STAGE;
      Object.assign(env, more);
      const { status, stdout, stderr } = spawnSync(join(repository, "bin", program), args, { cwd: root, encoding: "utf8", env });
      const writes = read().calls.slice(before).filter(({ write }) => write).map(({ call }) => call);
      return { status, text: `${stdout}${stderr}`, writes };
    },
  };
}

// A stack as CloudFormation describes it.
export const stackOf = (name, tags, more = {}) => ({ region: "eu-west-2", StackName: name, StackId: `arn:aws:cloudformation:${more.region ?? "eu-west-2"}:${ACCOUNT}:stack/${name}/1`, Tags: tagged(tags), ...more });

// Puts one stack of a folder of templates in the world. Each output that is no plain text gets the value of `outputs`, or the address of the world.
function deployOne(world, folder, { properties, environment }, name) {
  const template = JSON.parse(readFileSync(join(folder, properties.templateFile), "utf8"));
  const code = Object.values(template.Resources).filter(({ Type }) => Type === "AWS::Lambda::Function").map(({ Properties }) => Properties.Code.S3Key?.replace(".zip", "")).filter(Boolean);
  const functions = join(dirname(process.env.AWS_WORLD), "functions");
  for (const key of code) cpSync(join(folder, `asset.${key}`), join(functions, key), { recursive: true });
  const before = world.stacks.find(({ StackName }) => StackName === name);
  const at = new Date().toISOString();
  const stack = stackOf(name, properties.tags ?? {}, {
    region: environment.split("/").at(-1),
    StackStatus: before ? "UPDATE_COMPLETE" : "CREATE_COMPLETE",
    CreationTime: before?.CreationTime ?? at,
    LastUpdatedTime: at,
    Outputs: Object.entries(template.Outputs ?? {}).map(([OutputKey, { Value }]) => ({ OutputKey, OutputValue: typeof Value === "string" ? Value : (world.outputs?.[OutputKey] ?? world.address) })),
    functions: code,
    template,
  });
  world.stacks = [...world.stacks.filter((other) => other !== before), stack];
}

// `refusal` is what AWS refuses in one stack: { stack, id, type, reason }. A new stack stays as an empty one, and another keeps what it had.
function takeBack(world, { properties, environment }, name) {
  const { id, type, reason } = world.refusal;
  const before = world.stacks.find(({ StackName, StackStatus }) => StackName === name && StackStatus !== "ROLLBACK_COMPLETE");
  const at = new Date().toISOString();
  const stack = { ...(before ?? stackOf(name, properties.tags ?? {}, { region: environment.split("/").at(-1), CreationTime: at })), StackStatus: before ? "UPDATE_ROLLBACK_COMPLETE" : "ROLLBACK_COMPLETE", LastUpdatedTime: at };
  const word = before ? "UPDATE" : "CREATE";
  const event = (LogicalResourceId, ResourceType, ResourceStatus, ResourceStatusReason, PhysicalResourceId = "") => ({ LogicalResourceId, ResourceType, ResourceStatus, ResourceStatusReason, PhysicalResourceId });
  const own = (status) => event(name, "AWS::CloudFormation::Stack", status, undefined, stack.StackId);
  const older = [own("UPDATE_ROLLBACK_COMPLETE"), event("Older", "AWS::S3::Bucket", "UPDATE_FAILED", "an older fault"), own("UPDATE_IN_PROGRESS")];
  stack.events = [own(stack.StackStatus), event("Files", "AWS::S3::Bucket", `${word}_FAILED`, `Resource ${word === "CREATE" ? "creation" : "update"} cancelled`), event(id, type, `${word}_FAILED`, reason), own(`${word}_IN_PROGRESS`), ...older];
  world.stacks = [...world.stacks.filter(({ StackName }) => StackName !== name), stack];
}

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
  const bucketsOf = () => (world.stacks.some(({ StackId }) => StackId === option("--stack-name")) && world.buckets?.[option("--stack-name").split("/")[1]]) || [];
  const document = () => JSON.parse(readFileSync(option("--policy-document").replace("file://", ""), "utf8"));
  // No machine has a profile with an empty name, and a runner has none at all.
  if (program === "aws" && (process.env.AWS_PROFILE === "" || (process.env.AWS_PROFILE && process.env.AWS_ACCESS_KEY_ID))) return { call: "aws", error: `The config profile (${process.env.AWS_PROFILE}) could not be found` };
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
      const named = words.includes("--stack-name") ? option("--stack-name") : null;
      if (named === "CDKToolkit") return world.bootstrap === true || (world.bootstrap || []).includes(option("--region")) ? json({ Stacks: [{}] }) : absent("Stack with id CDKToolkit does not exist");
      if (named) {
        const found = inRegion().find(({ StackName, StackId }) => StackName === named || StackId === named);
        // A stack that is at work is ready at the next question. One whose change set never ran stays as it is.
        const shown = found && { ...found };
        if (found?.StackStatus?.endsWith("_IN_PROGRESS") && found.StackStatus !== "REVIEW_IN_PROGRESS") found.StackStatus = "UPDATE_COMPLETE";
        return found ? json({ Stacks: [shown] }) : absent(`Stack with id ${named} does not exist`);
      }
      return world.closed.includes(option("--region")) ? absent("An error occurred (AccessDenied)") : json({ Stacks: inRegion() });
    },
    "aws cloudformation describe-stack-events": () => json({ StackEvents: inRegion().find(({ StackId }) => StackId === option("--stack-name")).events ?? [] }),
    // `quota` is how many requests the functions can work on at once, and `kept` what each function keeps of it: { <function>: 5 }.
    "aws lambda get-account-settings": () => {
      const quota = world.quota ?? 1000;
      return json({ AccountLimit: { ConcurrentExecutions: quota, UnreservedConcurrentExecutions: quota - Object.values(world.kept ?? {}).reduce((sum, count) => sum + count, 0) } });
    },
    "aws lambda get-function-concurrency": () => (world.kept?.[option("--function-name")] === undefined ? absent("An error occurred (ResourceNotFoundException)") : json({ ReservedConcurrentExecutions: world.kept[option("--function-name")] })),
    "aws cloudformation delete-stack": () => save(() => {}),
    // A stack that another one takes a value from stays until the other is gone.
    "aws cloudformation wait": () => {
      const stack = inRegion().find(({ StackId }) => StackId === option("--stack-name"));
      if (world.stuck.includes(stack.StackName) || world.stacks.some(({ needs }) => needs === stack.StackName)) return absent("Waiter StackDeleteComplete failed");
      world.stacks = world.stacks.filter((other) => other !== stack);
      return { out: "" };
    },
    // `buckets` holds those of a stack: { <stack>: [{ name, files, keeps }] }.
    "aws cloudformation list-stack-resources": () => json({ StackResourceSummaries: [...bucketsOf().map(({ name }) => ({ ResourceStatus: "CREATE_COMPLETE", ResourceType: "AWS::S3::Bucket", LogicalResourceId: `Of${name}`, PhysicalResourceId: name })), { ResourceStatus: "DELETE_SKIPPED", ResourceType: "AWS::S3::Bucket", PhysicalResourceId: "a-bucket" }, { ResourceStatus: "DELETE_COMPLETE" }] }),
    "aws cloudformation get-template": () => json({ TemplateBody: { Resources: Object.fromEntries(bucketsOf().map(({ name, keeps }) => [`Of${name}`, { Type: "AWS::S3::Bucket", DeletionPolicy: keeps ? "Retain" : "Delete" }])) } }),
    "aws s3api list-object-versions": () => json(Object.values(world.buckets).flat().find(({ name }) => name === option("--bucket")).files ? { Versions: [{ Key: "index.html" }] } : {}),
    // `refused` holds the regions in which the deploy role may take no role of the bootstrap.
    "aws sts assume-role": () => (world.refused?.some((region) => option("--role-arn").endsWith(`-${region}`)) ? absent("An error occurred (AccessDenied)") : json({ Credentials: { AccessKeyId: "role", SecretAccessKey: option("--role-arn"), SessionToken: "token" } })),
    "aws ssm get-parameter": () => {
      if (world.denied) return absent("An error occurred (AccessDeniedException)");
      const value = world.parameters?.[option("--name")];
      return value === undefined ? absent("An error occurred (ParameterNotFound)") : json({ Parameter: { Value: value } });
    },
    "aws ssm get-parameters-by-path": () => json(Object.keys(world.parameters ?? {}).filter((name) => name.startsWith(`${option("--path")}/`))),
    "aws ssm delete-parameter": () => save(() => delete world.parameters[option("--name")]),
    "aws ssm put-parameter": () => save(() => (world.parameters = { ...world.parameters, [option("--name")]: option("--value") })),
    // `failing` names a stack at which the deploy stops, after those before it have changed.
    "cdk deploy": () => {
      const folder = option("--app");
      const { artifacts } = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"));
      const named = words.slice(1, words.findIndex((word, index) => index > 0 && word.startsWith("--") && word !== "--all")).filter((word) => word !== "--all");
      const stacks = Object.entries(artifacts).filter(([name, { type }]) => type === "aws:cloudformation:stack" && (named.length === 0 || named.includes(name)));
      world.parameters_given = words.filter((_word, index) => words[index - 1] === "--parameters");
      for (const [id, artifact] of stacks) {
        const name = artifact.properties.stackName ?? id;
        if (world.failing === name) {
          delete world.failing;
          return { ...absent(`${name}: UPDATE_ROLLBACK_COMPLETE`), write: true };
        }
        if (world.refusal?.stack === name) {
          takeBack(world, artifact, name);
          return { ...absent(`${name} failed`), write: true };
        }
        deployOne(world, folder, artifact, name);
      }
      return { write: true };
    },
    // `bootstrap` is true for each region, or the list of those that have one.
    "cdk bootstrap": () => save(() => (world.bootstrap = [...(world.bootstrap || []), words[1].split("/").at(-1)])),
    "gh api": () => {
      const path = words[1];
      if (path.startsWith("repos/owner/app/branches")) return { out: world.branches.join("\n") };
      if (path.endsWith("/oidc/customization/sub")) return { out: spawnSync("jq", ["-r", option("--jq")], { input: JSON.stringify(world.oidc ?? { use_default: true, sub_claim_prefix: "repo:owner/app" }), encoding: "utf8" }).stdout.trim() };
      if (path === "repos/owner/app") return { out: option("--jq") === ".full_name" ? (world.fullName ?? "owner/app") : REPOSITORY_ID };
      if (path.includes("/workflows/deploy.yml/runs")) return world.runs ? json({ workflow_runs: world.runs }) : absent("gh: Not Found (HTTP 404)");
      const variable = path.match(/^repos\/owner\/app\/actions\/variables\/(\w+)$/)?.[1];
      if (!variable) return absent(`unknown path ${path}`);
      return variable in world.variables ? json({ name: variable, value: world.variables[variable] }) : absent("gh: Not Found (HTTP 404)");
    },
    "gh variable": () => save(() => (words[1] === "set" ? (world.variables[words[2]] = option("--body")) : delete world.variables[words[2]])),
  };
  return { call, ...(calls[call]?.() ?? absent(`the test world does not know: ${call}`)) };
}

if (existsSync(process.argv[1] ?? "") && import.meta.filename === realpathSync(process.argv[1]) && process.env.AWS_WORLD) {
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
