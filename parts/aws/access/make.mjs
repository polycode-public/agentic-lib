// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Makes the CloudFormation template that gives a repository its access to AWS with no command line. Its deploy role is that
// of infra/iam/, which bin/aws-setup and bin/site-setup of the part site also use, and its bootstrap is that of the CDK in
// node_modules. One template serves two stacks: the access with the bootstrap of its region, and the bootstrap alone for a
// second region.
//
//   node parts/aws/access/make.mjs    writes template.json and published.json in parts/aws/files/lib/onboard/
//
// A new template has a new hash, so it needs a new publication: the address in published.json is then empty.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import yaml from "js-yaml";

const PART = join(import.meta.dirname, "../files");
const SITE = join(import.meta.dirname, "../../site/files");
const BOOTSTRAP = join(import.meta.dirname, "../../../node_modules/aws-cdk/lib/api/bootstrap/bootstrap-template.yaml");
export const TEMPLATE = join(PART, "lib/onboard/template.json");
export const PUBLISHED = join(PART, "lib/onboard/published.json");

const QUALIFIER = "hnb659fds";
// What the command `cdk bootstrap` takes when it gets no option. S3 then has the key, which costs nothing.
const ANSWERS = { ShouldDenyExternalId: true, UsePublicAccessBlockConfiguration: true, UseAwsManagedKey: true };
const KEY = "AWS_MANAGED_KEY";

const nothing = Symbol("no value");

// A value of the bootstrap with its conditions answered and its parameters filled.
function settle(value) {
  if (typeof value === "string") return value.replaceAll("${Qualifier}", QUALIFIER).replaceAll("${FileAssetsBucketKmsKeyId}", KEY);
  if (Array.isArray(value)) return value.map(settle).filter((item) => item !== nothing);
  if (value === null || typeof value !== "object") return value;
  if (value.Ref === "AWS::NoValue") return nothing;
  if (value["Fn::If"]) {
    const [condition, yes, no] = value["Fn::If"];
    return settle(ANSWERS[condition] ? yes : no);
  }
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, settle(inner)]).filter(([, inner]) => inner !== nothing));
}

// The bootstrap lets each role of the account in that has a policy for it. Here only the deploy role of this repository
// comes in, because the bootstrap goes away with the stack, and nobody else may come to need it.
function forThisRepositoryAlone(statement) {
  if (statement.Principal?.AWS?.Ref !== "AWS::AccountId") return statement;
  return { ...statement, Condition: { ...statement.Condition, ArnEquals: { "aws:PrincipalArn": { "Fn::Sub": "arn:aws:iam::${AWS::AccountId}:role/${Project}-deploy" } } } };
}

function bootstrapResources() {
  const { Resources } = yaml.load(readFileSync(BOOTSTRAP, "utf8"));
  const made = Object.entries(Resources).filter(([, { Condition }]) => !Condition);
  return Object.fromEntries(
    made.map(([id, resource]) => {
      const { Type, Properties } = settle(resource);
      const trust = Properties.AssumeRolePolicyDocument;
      if (trust) trust.Statement = trust.Statement.map(forThisRepositoryAlone);
      // A stack that is removed leaves nothing. S3 refuses to delete a bucket that has files, so the person empties it first.
      if (Type === "AWS::ECR::Repository") Properties.EmptyOnDelete = true;
      const ends = Type === "AWS::S3::Bucket" ? { DeletionPolicy: "Delete", UpdateReplacePolicy: "Delete" } : {};
      return [id, { Type, Condition: "MakeBootstrap", ...ends, Properties }];
    }),
  );
}

const FILLS = { __ACCOUNT__: "${AWS::AccountId}", __REGION__: "${AWS::Region}", __PROJECT__: "${Project}", __SUBJECT__: "${Subject}", __REPOSITORY_ID__: "${RepositoryId}", __REPOSITORY__: "${Repository}" };
function policy(name, part = PART) {
  const text = Object.entries(FILLS).reduce((all, [from, to]) => all.replaceAll(from, to), readFileSync(join(part, `infra/iam/${name}.json`), "utf8"));
  return JSON.parse(text, (_key, value) => (typeof value === "string" && value.includes("${") ? { "Fn::Sub": value } : value));
}

const choice = (Description) => ({ Type: "String", AllowedValues: ["make", "there"], Default: "make", Description });
const mail = (NotificationType, Threshold) => ({
  Notification: { NotificationType, ComparisonOperator: "GREATER_THAN", Threshold, ThresholdType: "PERCENTAGE" },
  Subscribers: [{ SubscriptionType: "EMAIL", Address: { Ref: "BudgetMail" } }],
});

export function makeTemplate() {
  return {
    AWSTemplateFormatVersion: "2010-09-09",
    Description: "Lets the main branch of one GitHub repository deploy to this account with the AWS CDK. No key is made.",
    Parameters: {
      Project: { Type: "String", AllowedPattern: "[A-Za-z][A-Za-z0-9-]{0,39}", Description: "The start of each name: the folder of the repository" },
      Repository: { Type: "String", AllowedPattern: "[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", Description: "The owner and the name, each letter as GitHub writes it" },
      Subject: {
        Type: "String",
        AllowedPattern: "repo:[A-Za-z0-9_.@-]+/[A-Za-z0-9_.@-]+:ref:refs/heads/main",
        Description: "What GitHub says of a job on main of this repository. Keep it as the link gives it",
      },
      RepositoryId: { Type: "String", AllowedPattern: "[0-9]+", Description: "GitHub's number for this repository. Another repository that gets the same name later has another number" },
      GitHubProvider: choice("The identity provider token.actions.githubusercontent.com. An account has one: choose there when IAM lists it"),
      CdkBootstrap: choice("The bootstrap of the CDK in this region. Choose there when CloudFormation lists the stack CDKToolkit"),
      Makes: { Type: "String", AllowedValues: ["access", "bootstrap"], Default: "access", Description: "access: the role and the rest. bootstrap: only the bootstrap of a second region, for the role of the first stack" },
      Site: { Type: "String", AllowedValues: ["no", "yes"], Default: "no", Description: "Whether the role may also deploy to us-east-1, where the part site has its stack" },
      BudgetLimit: { Type: "Number", MinValue: 1, Default: 10, Description: "US dollars in a month. A mail goes out at 80 percent" },
      BudgetMail: { Type: "String", Default: "", AllowedPattern: "|[^@\\s]+@[^@\\s]+", Description: "The address for the mail of the budget. Empty: no budget" },
    },
    Conditions: {
      MakeAccess: { "Fn::Equals": [{ Ref: "Makes" }, "access"] },
      MakeProvider: { "Fn::And": [{ Condition: "MakeAccess" }, { "Fn::Equals": [{ Ref: "GitHubProvider" }, "make"] }] },
      MakeSite: { "Fn::Equals": [{ Ref: "Site" }, "yes"] },
      MakeBootstrap: { "Fn::Equals": [{ Ref: "CdkBootstrap" }, "make"] },
      MakeBudget: { "Fn::And": [{ Condition: "MakeAccess" }, { "Fn::Not": [{ "Fn::Equals": [{ Ref: "BudgetMail" }, ""] }] }] },
    },
    Resources: {
      Provider: {
        Type: "AWS::IAM::OIDCProvider",
        Condition: "MakeProvider",
        // An account has one, and each repository that comes later uses it. So it stays when this stack goes, and a stack that
        // was not made leaves none, or the next try would fail at it.
        DeletionPolicy: "RetainExceptOnCreate",
        Properties: { Url: "https://token.actions.githubusercontent.com", ClientIdList: ["sts.amazonaws.com"] },
      },
      DeployRole: {
        Type: "AWS::IAM::Role",
        Condition: "MakeAccess",
        Properties: {
          RoleName: { "Fn::Sub": "${Project}-deploy" },
          Description: { "Fn::Sub": "Deploys of ${Repository} from main, by the CDK bootstrap roles" },
          MaxSessionDuration: 3600,
          AssumeRolePolicyDocument: policy("trust-deploy"),
          Policies: [
            { PolicyName: "deploy", PolicyDocument: policy("deploy") },
            { "Fn::If": ["MakeSite", { PolicyName: "site", PolicyDocument: policy("site", SITE) }, { Ref: "AWS::NoValue" }] },
          ],
          Tags: [
            { Key: "project", Value: { Ref: "Project" } },
            { Key: "repository", Value: { Ref: "Repository" } },
          ],
        },
      },
      Budget: {
        Type: "AWS::Budgets::Budget",
        Condition: "MakeBudget",
        Properties: {
          Budget: { BudgetName: { "Fn::Sub": "${Project}-monthly" }, BudgetType: "COST", TimeUnit: "MONTHLY", BudgetLimit: { Amount: { Ref: "BudgetLimit" }, Unit: "USD" } },
          NotificationsWithSubscribers: [mail("ACTUAL", 80), mail("FORECASTED", 100)],
        },
      },
      ...bootstrapResources(),
    },
    Outputs: { RoleArn: { Condition: "MakeAccess", Description: "The value of the repository variable AWS_DEPLOY_ROLE_ARN", Value: { "Fn::GetAtt": ["DeployRole", "Arn"] } } },
  };
}

export const textOf = (value) => `${JSON.stringify(value, null, 2)}\n`;
export const hashOf = (text) => createHash("sha256").update(text).digest("hex");

if (existsSync(process.argv[1] ?? "") && import.meta.filename === realpathSync(process.argv[1])) {
  const text = textOf(makeTemplate());
  const sha256 = hashOf(text);
  const before = existsSync(PUBLISHED) ? JSON.parse(readFileSync(PUBLISHED, "utf8")) : {};
  writeFileSync(TEMPLATE, text);
  writeFileSync(PUBLISHED, textOf({ sha256, templateUrl: before.sha256 === sha256 ? before.templateUrl : "" }));
  console.log(`${sha256}, ${text.length} bytes`);
}
