// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The access stack gives the role that bin/aws-setup gives, its link is right, and bin/onboard gives one step at a time.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { accessProblems, parametersOf, publicationProblem, published, quickCreateLink, resolve, subjectOf, templateText } from "../../lib/onboard/access.mjs";
import { needsIn, readAccess, textOf } from "../../lib/onboard/read.mjs";
import { ACCOUNT, SUBJECT, makeWorld } from "./aws-world.mjs";

const template = JSON.parse(templateText());
const PLACE = { account: ACCOUNT, region: "eu-west-2" };
const OWN = { ...PLACE, project: "app", repository: "owner/app" };
const parameters = (more) => parametersOf({ project: "app", repository: "owner/app", subject: SUBJECT, ...more });
const resources = (more) => resolve(template, { ...parameters(), ...more }, PLACE);

test("the role of the access stack is the role of bin/aws-setup: its name, its trust, its policy and its tags", (t) => {
  const world = makeWorld();
  t.after(world.remove);
  assert.equal(world.run("aws-setup").status, 0);
  const { RoleName, AssumeRolePolicyDocument, Policies, Tags } = resources().DeployRole.Properties;
  const own = { tags: Object.fromEntries(Tags.map(({ Key, Value }) => [Key, Value])), trust: AssumeRolePolicyDocument, policies: Object.fromEntries(Policies.map(({ PolicyName, PolicyDocument }) => [PolicyName, PolicyDocument])) };
  assert.deepEqual({ [RoleName]: own }, world.read().roles);
});

test("after the access stack, bin/aws-setup makes no second bootstrap", (t) => {
  const { Tags, AssumeRolePolicyDocument: trust } = resources().DeployRole.Properties;
  const tags = Object.fromEntries(Tags.map(({ Key, Value }) => [Key, Value]));
  const world = makeWorld({ provider: true, roles: { "app-deploy": { tags, trust, policies: {} }, [`cdk-hnb659fds-cfn-exec-role-${ACCOUNT}-eu-west-2`]: { tags: {}, trust: {}, policies: {} } } });
  t.after(world.remove);
  const { status, text, writes } = world.run("aws-setup");
  assert.equal(status, 0, text);
  assert.ok(!writes.includes("cdk bootstrap"), writes.join());
  assert.match(text, /present, in a stack that is not CDKToolkit/);
});

test("what is there is not made, and so the stack cannot take it away", () => {
  const types = (more) => Object.values(resources(more)).map(({ Type }) => Type);
  assert.ok(types().includes("AWS::IAM::OIDCProvider") && types().includes("AWS::S3::Bucket"));
  assert.ok(!types({ GitHubProvider: "there" }).includes("AWS::IAM::OIDCProvider"));
  assert.deepEqual(types({ GitHubProvider: "there", CdkBootstrap: "there" }), ["AWS::IAM::Role"]);
});

test("a stack that is removed keeps nothing of its own", () => {
  const kept = Object.entries(template.Resources).filter(([, { DeletionPolicy = "Delete" }]) => DeletionPolicy !== "Delete");
  assert.deepEqual(kept, []);
  assert.equal(resources().ContainerAssetsRepository.Properties.EmptyOnDelete, true);
});

test("the budget is made with an address, which gets its mails", () => {
  assert.equal(resources().Budget, undefined);
  const { Budget, NotificationsWithSubscribers: mails } = resources({ BudgetMail: "sam@example.com", BudgetLimit: 25 }).Budget.Properties;
  assert.deepEqual(Budget, { BudgetName: "app-monthly", BudgetType: "COST", TimeUnit: "MONTHLY", BudgetLimit: { Amount: 25, Unit: "USD" } });
  assert.deepEqual(mails.map(({ Notification, Subscribers }) => [Notification.NotificationType, Notification.Threshold, Subscribers[0].Address]), [["ACTUAL", 80, "sam@example.com"], ["FORECASTED", 100, "sam@example.com"]]);
});

test("the stack passes, and a trust of another repository, a wildcard, a name without the prefix and an open bootstrap do not", () => {
  const problems = (more, change = () => {}) => {
    const changed = structuredClone(template);
    change(changed.Resources);
    return accessProblems(changed, { ...parameters(), ...more }, OWN).join("\n");
  };
  assert.equal(problems(), "");
  assert.equal(problems({ Subject: "repo:owner@12/app@34:ref:refs/heads/main" }), "");
  assert.match(problems({ Subject: "repo:other/app:ref:refs/heads/main" }), /DeployRole trusts repo:other\/app:.* not main of owner\/app/);
  assert.match(problems({ Subject: "repo:owner/app:ref:refs/heads/next" }), /does not take Subject/);
  assert.match(problems({ Subject: "repo:owner/*:ref:refs/heads/main" }), /does not take Subject[^]*DeployRole trusts/);
  const like = ({ DeployRole }) => {
    const [statement] = DeployRole.Properties.AssumeRolePolicyDocument.Statement;
    statement.Condition = { StringLike: statement.Condition.StringEquals };
  };
  assert.match(problems({}, like), /DeployRole trusts another audience\nDeployRole trusts a pattern/);
  assert.match(problems({}, ({ DeployRole }) => (DeployRole.Properties.RoleName = "deploy")), /DeployRole has the name deploy, which does not start with app-/);
  assert.match(problems({}, ({ LookupRole }) => delete LookupRole.Properties.AssumeRolePolicyDocument.Statement[0].Condition), /LookupRole can be used by another role than app-deploy/);
});

test("the link opens the review page of the region, with the template and each parameter, and without the address", () => {
  const link = quickCreateLink({ region: "eu-west-2", project: "app", templateUrl: "https://bucket.s3.eu-west-2.amazonaws.com/x.json", parameters: parameters({ provider: "there" }) });
  const [before, query] = link.split("#/stacks/create/review?");
  assert.equal(before, "https://eu-west-2.console.aws.amazon.com/cloudformation/home?region=eu-west-2");
  assert.deepEqual(Object.fromEntries(new URLSearchParams(query)), { templateURL: "https://bucket.s3.eu-west-2.amazonaws.com/x.json", stackName: "app-access", param_Project: "app", param_Repository: "owner/app", param_Subject: SUBJECT, param_GitHubProvider: "there", param_CdkBootstrap: "make" });
});

test("the published template is used only when it is at S3 and has the hash of this one", () => {
  const sha256 = createHash("sha256").update(templateText()).digest("hex");
  assert.equal(published().sha256, sha256);
  const templateUrl = "https://bucket.s3.eu-west-2.amazonaws.com/x.json";
  assert.equal(publicationProblem({ sha256, templateUrl }, templateText), null);
  assert.match(publicationProblem({ sha256, templateUrl }, () => "{}"), /holds another template/);
  assert.match(publicationProblem({ sha256, templateUrl: "https://example.com/x.json" }, templateText), /no address of S3/);
  assert.match(publicationProblem({ sha256, templateUrl: "" }, templateText), /no public address/);
  assert.match(publicationProblem({ sha256, templateUrl }, () => { throw new Error("403"); }), /was not read: 403/);
});

const repository = { full_name: "owner/app", id: 34, owner: { id: 12 }, created_at: "2026-12-01T00:00:00Z", permissions: { admin: true } };
test("the subject is GitHub's answer, and else has the ids of a repository that is new enough", () => {
  assert.equal(subjectOf(repository, "repo:owner/app"), "repo:owner/app:ref:refs/heads/main");
  assert.equal(subjectOf(repository), "repo:owner@12/app@34:ref:refs/heads/main");
  assert.equal(subjectOf({ ...repository, created_at: "2026-01-01T00:00:00Z" }), "repo:owner/app:ref:refs/heads/main");
});

const catalogue = "## Added here\n\n### aws\n\nStacks.\n\n- **Accounts:** an AWS account.\n- **Cost:** None.\n\n### mail\n\nMail.\n\n- **Secrets:** `MAIL_KEY`: the key of the mail; `MAIL_TWO`: two.\n- **Steps of a person:** look at it.\n\n## On offer\n\n### other\n\n- **Accounts:** never.\n";
test("the needs are those of the parts that are added", () => {
  assert.deepEqual(needsIn(catalogue).map(({ part, kind, text }) => `${part} ${kind} ${text}`), ["aws account an AWS account", "mail secret `MAIL_KEY`: the key of the mail", "mail secret `MAIL_TWO`: two", "mail person look at it"]);
});

// GitHub as paths with their answers. A path that is not there is absent.
function onboard(answers, more = {}) {
  const gh = (path) => answers[path.replace("repos/owner/app", "")] ?? { absent: true };
  const facts = { github: "owner/app", folder: "app", aws_account: ACCOUNT, aws_region: "eu-west-2" };
  const packages = Object.fromEntries(["aws-cdk", "aws-cdk-lib", "constructs"].map((name) => [`node_modules/${name}`, {}]));
  return readAccess({ gh, get: templateText, facts, project: "app", catalogue, packages, template, published: { ...published(), templateUrl: "https://bucket.s3.eu-west-2.amazonaws.com/x.json" }, ...more });
}
const RUNS = "/actions/workflows/deploy.yml/runs?branch=main&per_page=1";
const VARIABLE = "/actions/variables/AWS_DEPLOY_ROLE_ARN";
const run = (conclusion, status = "completed") => ({ value: { workflow_runs: [{ conclusion, status, html_url: "https://run" }] } });
const REFUSED = { refused: "HTTP 403" };
const right = { value: { value: `arn:aws:iam::${ACCOUNT}:role/app-deploy` } };

test("each run gives the one step that comes next, until nothing is open", () => {
  const there = { "": { value: repository } };
  const step = (answers, more) => onboard(answers, more).step;
  assert.match(step({}), /^Put the repository on GitHub/);
  assert.match(step(there, { facts: { github: "owner/app", folder: "app" } }), /^Ask the person for two facts/);
  assert.match(step(there, { packages: {} }), /npm install --save-dev aws-cdk@2/);
  const access = step(there);
  assert.match(access, /review\?templateURL=https%3A%2F%2Fbucket\.s3/);
  assert.match(access, /param_Subject=repo%3Aowner%4012%2Fapp%4034%3Aref/);
  assert.match(access, /settings\/variables\/actions\/new\. Name: AWS_DEPLOY_ROLE_ARN\. Value: arn:aws:iam::111122223333:role\/app-deploy\n/);
  assert.match(step({ ...there, [VARIABLE]: { value: { value: "x" } } }), /^Correct the variable/);
  const made = { ...there, [VARIABLE]: right };
  assert.match(step(made), /^The person starts the first deploy/);
  assert.match(step({ ...made, [RUNS]: run(null, "in_progress") }), /^Wait for the deploy/);
  assert.match(step({ ...made, [RUNS]: run("failure") }), /^The last deploy ended with failure/);
  const live = { ...made, [RUNS]: run("success") };
  assert.match(step(live), /make the secret MAIL_KEY at https:\/\/github\.com\/owner\/app\/settings\/secrets\/actions\/new/);
  const done = onboard({ ...live, "/actions/secrets/MAIL_KEY": { value: {} }, "/actions/secrets/MAIL_TWO": { value: {} } });
  assert.equal(done.step, undefined);
  assert.match(textOf(done), /not read {2}mail: look at it[^]*Nothing that can be read here is open/);
});

test("in a cloud session, what GitHub refuses is not read, and the run of the deploy is the proof", () => {
  const cloud = { "": { value: repository }, [VARIABLE]: REFUSED, "/actions/secrets/MAIL_KEY": REFUSED, "/actions/secrets/MAIL_TWO": REFUSED, "/actions/oidc/customization/sub": REFUSED };
  const first = onboard({ ...cloud, [RUNS]: run("skipped") });
  assert.match(first.step, /The subject was made from the ids/);
  assert.match(textOf(first), /It cannot be read here\. The person sees it at https:\/\/github\.com\/owner\/app\/settings\/variables\/actions/);
  const live = onboard({ ...cloud, [RUNS]: run("success") });
  assert.equal(live.step, undefined);
  assert.ok(live.rows.filter(({ part }) => part === "mail").every(({ state }) => state === "not read"));
});

test("with no public address, the person uploads the file of the repository and types the parameters", () => {
  const { step } = onboard({ "": { value: repository } }, { published: published().templateUrl ? { ...published(), templateUrl: "" } : published() });
  assert.match(step, /blob\/main\/lib\/onboard\/template\.json[^]*Upload a template file[^]*- Subject: repo:owner@12\/app@34:ref:refs\/heads\/main/);
  assert.doesNotMatch(step, /review\?/);
});
