// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The access stack: the link that opens it in the browser, filled in for one repository, and what must hold for it before a
// person gets the link.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
export const templateText = () => read("template.json");
export const published = () => JSON.parse(read("published.json"));
export const TEMPLATE_PATH = "lib/onboard/template.json";
export const ROLE_VARIABLE = "AWS_DEPLOY_ROLE_ARN";

export const stackName = (project) => `${project}-access`;
export const roleArn = ({ account, project }) => `arn:aws:iam::${account}:role/${project}-deploy`;

// GitHub puts the ids of the owner and the repository in the subject of each repository that was made after this day.
// https://docs.github.com/en/actions/reference/security/oidc
const IDS_SINCE = Date.parse("2026-07-16T00:00:00Z");

// The subject of a job on main. `prefix` is GitHub's own answer. A cloud session cannot read it, and then it is made from
// what GitHub says of the repository.
export function subjectOf(repository, prefix) {
  const { full_name: name, id, owner, created_at: made } = repository;
  const [login, own] = name.split("/");
  const withIds = Date.parse(made) >= IDS_SINCE;
  return `${prefix ?? (withIds ? `repo:${login}@${owner.id}/${own}@${id}` : `repo:${name}`)}:ref:refs/heads/main`;
}

// The keys of a subject that the repository has in place of GitHub's own form, or null. The role trusts GitHub's own form, and a
// subject with other keys is another text. `answer` is GitHub's, as subjectOf takes its prefix from.
export function ownForm(answer) {
  if (answer?.use_default !== false) return null;
  const keys = answer.include_claim_keys ?? [];
  return keys.join() === "repo,context" ? null : keys;
}

// A value of the template with its functions worked out, for these parameters.
export function resolve(template, given, { account, region }) {
  const defaults = Object.entries(template.Parameters).map(([name, { Default }]) => [name, Default]);
  const values = { ...Object.fromEntries(defaults), ...given, "AWS::AccountId": account, "AWS::Region": region, "AWS::Partition": "aws" };
  const nothing = Symbol("no value");
  const holds = (condition) => !condition || work(template.Conditions[condition]);
  const work = (value) => {
    if (Array.isArray(value)) return value.map(work).filter((item) => item !== nothing);
    if (value === null || typeof value !== "object") return value;
    const [[name, inner], ...more] = [...Object.entries(value), []];
    if (more.length === 1) {
      if (name === "Ref" && inner === "AWS::NoValue") return nothing;
      if (name === "Condition") return work(template.Conditions[inner]);
      if (name === "Fn::If") return work(holds(inner[0]) ? inner[1] : inner[2]);
      if (name === "Fn::And") return inner.every(work);
      if (name === "Ref") return values[inner] ?? `<${inner}>`;
      if (name === "Fn::Sub") return inner.replace(/\$\{([^}]+)\}/g, (_all, key) => values[key] ?? `<${key}>`);
      if (name === "Fn::GetAtt") return `<${inner.join(".")}>`;
      if (name === "Fn::Equals") return work(inner[0]) === work(inner[1]);
      if (name === "Fn::Not") return !work(inner[0]);
    }
    return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, work(one)]));
  };
  return Object.fromEntries(Object.entries(template.Resources).filter(([, { Condition }]) => holds(Condition)).map(([id, resource]) => [id, work(resource)]));
}

const NAMES = ["RoleName", "BucketName", "RepositoryName", "Name", "PolicyName"];
// AWS keeps the firewall and the certificate of CloudFront in this region alone, so the stack of the part site is there.
export const SITE_REGION = "us-east-1";

const AUDIENCE = "token.actions.githubusercontent.com:aud";
const SUBJECT = "token.actions.githubusercontent.com:sub";
// A subject with no ids names the repository alone, and a name can go to another owner. The number of a repository cannot.
// https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_iam-condition-keys.html
const REPOSITORY_ID = "token.actions.githubusercontent.com:repository_id";
// The workflow file of the job. AWS has the key on the page above, and GitHub gives the claim for a job of a called workflow:
// https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-with-reusable-workflows
// So another workflow of main cannot take the role. The ref after the @ is of the file that is called, and the subject is of the
// workflow that calls. Both are main here, so a call by another ref of this repository is refused. Read from a live token on
// 2027-01-02: a call with ./ from a workflow on a branch gives <owner>/<name>/.github/workflows/<called file>@refs/heads/<branch>.
const WORKFLOW = "token.actions.githubusercontent.com:job_workflow_ref";
const DEPLOYS = ["deploy-stage.yml", "deploy-branch-stage.yml"];

// Whether a subject is main of this repository, with its ids or without them.
function isOwnSubject(subject, repository) {
  const [, login, own] = String(subject).match(/^repo:([^/@*?]+)(?:@\d+)?\/([^/@*?]+)(?:@\d+)?:ref:refs\/heads\/main$/) ?? [];
  return `${login}/${own}`.toLowerCase() === repository.toLowerCase();
}

// What is wrong with the stack for this repository. `parameters` are those of the link.
export function accessProblems(template, parameters, { account, region, project, repository, repositoryId }) {
  const problems = [];
  for (const [name, value] of Object.entries(parameters)) {
    const { AllowedPattern: pattern, AllowedValues: values } = template.Parameters[name] ?? {};
    if (!template.Parameters[name]) problems.push(`the template has no parameter ${name}`);
    else if ((pattern && !new RegExp(`^(?:${pattern})$`).test(value)) || (values && !values.includes(value))) problems.push(`the template does not take ${name} ${value}`);
  }
  const resources = resolve(template, parameters, { account, region });
  for (const [id, { Type, Properties = {} }] of Object.entries(resources)) {
    for (const { Effect, Principal, Condition = {} } of Properties.AssumeRolePolicyDocument?.Statement ?? []) {
      if (Effect !== "Allow" || Principal.Service === "cloudformation.amazonaws.com") continue;
      if (Principal.Federated) {
        if (Condition.StringEquals?.[AUDIENCE] !== "sts.amazonaws.com") problems.push(`${id} trusts another audience`);
        const subject = Condition.StringEquals?.[SUBJECT];
        if (!isOwnSubject(subject, repository)) problems.push(`${id} trusts ${subject ?? "a pattern"}, which is not main of ${repository}`);
        if (!repositoryId || Condition.StringEquals?.[REPOSITORY_ID] !== repositoryId) problems.push(`${id} does not ask for the number ${repositoryId} of ${repository}`);
        const workflows = [Condition.StringEquals?.[WORKFLOW] ?? []].flat();
        const own = DEPLOYS.map((file) => `${repository}/.github/workflows/${file}@refs/heads/main`);
        if (workflows.length === 0 || !workflows.every((one) => own.includes(one))) problems.push(`${id} can be used by another workflow than ${DEPLOYS.join(" and ")} of main`);
      } else if (Condition.ArnEquals?.["aws:PrincipalArn"] !== roleArn({ account, project })) problems.push(`${id} can be used by another role than ${project}-deploy`);
    }
    // The CDK finds its bootstrap by names of its own. The name of an inline policy is inside its role.
    const names = [...(Type === "AWS::IAM::Policy" ? [] : NAMES.map((key) => Properties[key])), Properties.Budget?.BudgetName].filter(Boolean);
    for (const name of names) if (!name.startsWith(`${project}-`) && !/^(cdk-|\/cdk-bootstrap\/)hnb659fds[-/]/.test(name)) problems.push(`${id} has the name ${name}, which does not start with ${project}-`);
  }
  return problems;
}

// The parameters that the link fills in. The address for the budget's mail is not one: the person types it on the page,
// so that it is in no link and in no file.
export const parametersOf = ({ project, repository, repositoryId, subject, provider = "make", bootstrap = "make", site = false }) => ({ Project: project, Repository: repository, Subject: subject, RepositoryId: repositoryId, GitHubProvider: provider, CdkBootstrap: bootstrap, ...(site && { Site: "yes" }) });

// Those of the second stack, which makes the bootstrap of one more region and nothing else.
export const bootstrapOf = ({ project, repository, repositoryId, subject }) => ({ Project: project, Repository: repository, Subject: subject, RepositoryId: repositoryId, Makes: "bootstrap" });

const consoleOf = (region) => `https://${region}.console.aws.amazon.com/cloudformation/home?region=${region}#/stacks/create`;

// https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/cfn-console-create-stacks-quick-create-links.html
export function quickCreateLink({ region, project, templateUrl, parameters }) {
  const query = { templateURL: templateUrl, stackName: stackName(project), ...Object.fromEntries(Object.entries(parameters).map(([name, value]) => [`param_${name}`, value])) };
  return `${consoleOf(region)}/review?${Object.entries(query).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("&")}`;
}
export const uploadPage = (region) => consoleOf(region);

const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex");

// Why the published template cannot be used, or null. `get` gives the bytes of an address, and `text` is the template here, which
// is the one that accessProblems reads.
export function publicationProblem({ sha256, templateUrl }, get, text = templateText()) {
  if (!templateUrl) return "this version of the template has no public address yet";
  if (hashOf(text) !== sha256) return `${TEMPLATE_PATH} is not the template whose hash is in published.json`;
  if (!/^https:\/\/[a-z0-9.-]+\.s3\.[a-z0-9-]+\.amazonaws\.com\//.test(templateUrl)) return `${templateUrl} is no address of S3`;
  let bytes;
  try {
    bytes = get(templateUrl);
  } catch (error) {
    return `${templateUrl} was not read: ${error.message.split("\n")[0]}`;
  }
  return hashOf(bytes) === sha256 ? null : `${templateUrl} holds another template than this repository`;
}
