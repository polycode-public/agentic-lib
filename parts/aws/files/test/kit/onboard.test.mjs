// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The access stack gives the role that bin/aws-setup gives, its link is right, and bin/onboard gives one step at a time.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { accessProblems, bootstrapOf, parametersOf, publicationProblem, published, quickCreateLink, resolve, subjectOf, templateText } from "../../lib/onboard/access.mjs";
import { needsIn, readAccess, textOf } from "../../lib/onboard/read.mjs";
import { ACCOUNT, REPOSITORY_ID, SUBJECT, makeWorld } from "./aws-world.mjs";

const template = JSON.parse(templateText());
const PLACE = { account: ACCOUNT, region: "eu-west-2" };
const OWN = { ...PLACE, project: "app", repository: "owner/app", repositoryId: REPOSITORY_ID };
const parameters = (more) => parametersOf({ project: "app", repository: "owner/app", repositoryId: REPOSITORY_ID, subject: SUBJECT, ...more });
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

test("a bootstrap that lets another repository alone in stops bin/aws-setup before its first write", (t) => {
  const other = resolve(template, { ...parameters(), Project: "other" }, PLACE);
  const roles = Object.fromEntries(Object.values(other).filter(({ Type, Properties }) => Type === "AWS::IAM::Role" && Properties.RoleName.startsWith("cdk-")).map(({ Properties }) => [Properties.RoleName, { tags: {}, trust: Properties.AssumeRolePolicyDocument, policies: {} }]));
  const world = makeWorld({ provider: true, roles });
  t.after(world.remove);
  const { status, text, writes } = world.run("aws-setup");
  assert.equal(status, 1, text);
  assert.match(text, /the CDK bootstrap of eu-west-2 is for arn:aws:iam::111122223333:role\/other-deploy alone/);
  assert.deepEqual(writes, []);
  const own = makeWorld({ provider: true, roles: Object.fromEntries(Object.entries(roles).map(([name, role]) => [name, JSON.parse(JSON.stringify(role).replaceAll("other-deploy", "app-deploy"))])) });
  t.after(own.remove);
  assert.equal(own.run("aws-setup").status, 0);
});

test("what is there is not made, and so the stack cannot take it away", () => {
  const types = (more) => Object.values(resources(more)).map(({ Type }) => Type);
  assert.ok(types().includes("AWS::IAM::OIDCProvider") && types().includes("AWS::S3::Bucket"));
  assert.ok(!types({ GitHubProvider: "there" }).includes("AWS::IAM::OIDCProvider"));
  assert.deepEqual(types({ GitHubProvider: "there", CdkBootstrap: "there" }), ["AWS::IAM::Role"]);
});

test("the second stack makes the bootstrap of its region for the role of the first, and nothing else", () => {
  const given = bootstrapOf({ project: "app", repository: "owner/app", repositoryId: REPOSITORY_ID, subject: SUBJECT });
  const place = { ...PLACE, region: "us-east-1" };
  const made = resolve(template, { ...given, BudgetMail: "sam@example.com" }, place);
  const ids = Object.keys(resources()).filter((id) => !["Provider", "DeployRole"].includes(id));
  assert.deepEqual(Object.keys(made), ids);
  assert.equal(made.StagingBucket.Properties.BucketName, `cdk-hnb659fds-assets-${ACCOUNT}-us-east-1`);
  assert.deepEqual(accessProblems(template, given, { ...OWN, region: "us-east-1" }), []);
  const open = structuredClone(template);
  delete open.Resources.DeploymentActionRole.Properties.AssumeRolePolicyDocument.Statement[0].Condition.ArnEquals;
  assert.match(accessProblems(open, given, { ...OWN, region: "us-east-1" }).join(), /DeploymentActionRole can be used by another role than app-deploy/);
});

test("the role gets the right to the region of the site only when the site is there", () => {
  const policies = (more) => resources(more).DeployRole.Properties.Policies.map(({ PolicyName }) => PolicyName);
  assert.deepEqual([policies(), policies({ Site: "yes" })], [["deploy"], ["deploy", "site"]]);
});

test("a stack that is removed keeps the identity provider alone, which another repository can use by then", () => {
  const kept = Object.entries(template.Resources).filter(([, { DeletionPolicy = "Delete" }]) => DeletionPolicy !== "Delete");
  assert.deepEqual(kept.map(([id, { DeletionPolicy }]) => [id, DeletionPolicy]), [["Provider", "RetainExceptOnCreate"]]);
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
  // The name can go to another owner, and the number cannot. A subject with no ids is then the same text.
  assert.match(problems({ RepositoryId: "35" }), /^DeployRole does not ask for the number 34 of owner\/app$/);
  const nameAlone = ({ DeployRole }) => delete DeployRole.Properties.AssumeRolePolicyDocument.Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:repository_id"];
  assert.match(problems({}, nameAlone), /^DeployRole does not ask for the number 34/);
  const WORKFLOW = "token.actions.githubusercontent.com:job_workflow_ref";
  const equalsOf = ({ DeployRole }) => DeployRole.Properties.AssumeRolePolicyDocument.Statement[0].Condition.StringEquals;
  for (const value of [undefined, [], "*", "owner/app/.github/workflows/on-intent.yml@refs/heads/main", "owner/app/.github/workflows/deploy-stage.yml@refs/heads/next", "owner/app/.github/workflows/deploy-stage.yml@*", "other/app/.github/workflows/deploy-stage.yml@refs/heads/main"]) {
    const fault = (all) => (equalsOf(all)[WORKFLOW] = value);
    assert.match(problems({}, fault), /^DeployRole can be used by another workflow than deploy-stage\.yml and deploy-branch-stage\.yml of main$/, String(value));
  }
  const like = ({ DeployRole }) => {
    const [statement] = DeployRole.Properties.AssumeRolePolicyDocument.Statement;
    statement.Condition = { StringLike: statement.Condition.StringEquals };
  };
  assert.match(problems({}, like), /DeployRole trusts another audience\nDeployRole trusts a pattern[^]*does not ask for the number[^]*can be used by another workflow/);
  assert.match(problems({}, ({ DeployRole }) => (DeployRole.Properties.RoleName = "deploy")), /DeployRole has the name deploy, which does not start with app-/);
  assert.match(problems({}, ({ LookupRole }) => delete LookupRole.Properties.AssumeRolePolicyDocument.Statement[0].Condition), /LookupRole can be used by another role than app-deploy/);
});

test("the link opens the review page of the region, with the template and each parameter, and without the address", () => {
  const link = quickCreateLink({ region: "eu-west-2", project: "app", templateUrl: "https://bucket.s3.eu-west-2.amazonaws.com/x.json", parameters: parameters({ provider: "there" }) });
  const [before, query] = link.split("#/stacks/create/review?");
  assert.equal(before, "https://eu-west-2.console.aws.amazon.com/cloudformation/home?region=eu-west-2");
  assert.deepEqual(Object.fromEntries(new URLSearchParams(query)), { templateURL: "https://bucket.s3.eu-west-2.amazonaws.com/x.json", stackName: "app-access", param_Project: "app", param_Repository: "owner/app", param_Subject: SUBJECT, param_RepositoryId: REPOSITORY_ID, param_GitHubProvider: "there", param_CdkBootstrap: "make" });
});

test("the published template is used only when it is at S3 and has the hash of this one", () => {
  const sha256 = createHash("sha256").update(templateText()).digest("hex");
  assert.equal(published().sha256, sha256);
  const templateUrl = "https://bucket.s3.eu-west-2.amazonaws.com/x.json";
  assert.equal(publicationProblem({ sha256, templateUrl }, templateText), null);
  assert.match(publicationProblem({ sha256, templateUrl }, () => "{}"), /holds another template/);
  // The address and its hash agree, and they are of another version than the template here.
  const older = createHash("sha256").update("{}").digest("hex");
  assert.match(publicationProblem({ sha256: older, templateUrl }, () => "{}") ?? "no problem", /template\.json is not the template whose hash/);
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

// GitHub as paths with their answers. A path that is not there is absent, but for the files of main, which are those here.
const own = (path) => Buffer.from(path);
const blob = (bytes) => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
function onboard(answers, more = {}) {
  const gh = (path) => {
    const at = path.replace("repos/owner/app", "");
    const file = at.match(/^\/contents\/(.+)\?ref=main$/)?.[1];
    return answers[at] ?? (file ? { value: { sha: blob(own(file)) } } : { absent: true });
  };
  const facts = { github: "owner/app", folder: "app", aws_account: ACCOUNT, aws_region: "eu-west-2" };
  const packages = Object.fromEntries(["aws-cdk", "aws-cdk-lib", "constructs"].map((name) => [`node_modules/${name}`, {}]));
  return readAccess({ gh, get: templateText, own, facts, project: "app", catalogue, packages, template, published: { ...published(), templateUrl: "https://bucket.s3.eu-west-2.amazonaws.com/x.json" }, ...more });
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
  assert.match(step(there, { packages: {} }), /`npm install`, then bring package\.json and package-lock\.json to main/);
  const access = step(there);
  assert.match(access, /its \*\*Audiences\*\* must have sts\.amazonaws\.com/);
  assert.match(access, /review\?templateURL=https%3A%2F%2Fbucket\.s3/);
  assert.match(access, /param_Subject=repo%3Aowner%4012%2Fapp%4034%3Aref/);
  assert.match(access, /settings\/variables\/actions\/new\. Name: AWS_DEPLOY_ROLE_ARN\. Value: arn:aws:iam::111122223333:role\/app-deploy\n/);
  assert.match(step({ ...there, [VARIABLE]: { value: { value: "x" } } }), /^Correct the variable/);
  const made = { ...there, [VARIABLE]: right };
  assert.match(step(made), /^The person starts the first deploy/);
  const rows = textOf(onboard(made));
  assert.match(rows, /^met {7}aws: the variable AWS_DEPLOY_ROLE_ARN$/m);
  assert.match(rows, /^not read {2}aws: the role app-deploy in AWS\. The first deploy shows/m);
  assert.match(step({ ...made, [RUNS]: run(null, "in_progress") }), /^Wait for the deploy/);
  assert.match(step({ ...made, [RUNS]: run("failure") }), /^The last deploy ended with failure/);
  const live = { ...made, [RUNS]: run("success") };
  assert.match(step(live), /make the secret MAIL_KEY at https:\/\/github\.com\/owner\/app\/settings\/secrets\/actions\/new/);
  const done = onboard({ ...live, "/actions/secrets/MAIL_KEY": { value: {} }, "/actions/secrets/MAIL_TWO": { value: {} } });
  assert.equal(done.step, undefined);
  assert.match(textOf(done), /not read {2}mail: look at it[^]*Nothing that can be read here is open/);
});

test("a repository with a subject of its own form gets no link, because the role would trust another text", () => {
  const form = (answer) => onboard({ "": { value: repository }, "/actions/oidc/customization/sub": { value: { sub_claim_prefix: "repo:owner@12/app@34", ...answer } } }).step;
  for (const keys of [["repo", "context", "job_workflow_ref"], ["repository_owner_id"]]) {
    const step = form({ use_default: false, include_claim_keys: keys });
    assert.ok(step.includes(`a subject of its own form (${keys.join(", ")})`), step);
    assert.doesNotMatch(step, /review\?/);
  }
  for (const answer of [{ use_default: true }, { use_default: false, include_claim_keys: ["repo", "context"] }]) assert.match(form(answer), /review\?/);
});

test("no step opens a file or a workflow that main of GitHub does not have as it is here", () => {
  const there = { "": { value: repository } };
  for (const path of ["lib/onboard/template.json", ".github/workflows/deploy.yml", "repositories.toml"]) {
    for (const answer of [{ absent: true }, { value: { sha: blob(Buffer.from("an older one")) } }]) {
      const { step, rows } = onboard({ ...there, [`/contents/${path}?ref=main`]: answer });
      assert.ok(step.startsWith(`This step is the session's own: bring ${path} to main`), step);
      assert.ok(rows.some(({ state, text }) => state === "open" && text.endsWith(`not ${path}`)));
    }
  }
  const unread = onboard({ ...there, "/contents/repositories.toml?ref=main": REFUSED });
  assert.match(unread.step, /^The person makes the access/);
  assert.ok(unread.rows.some(({ state, text }) => state === "not read" && text.includes("on main of GitHub")));
});

test("a deploy that passed before the variable went or changed does not say that the access is there", () => {
  const passed = { "": { value: repository }, [RUNS]: run("success"), "/actions/workflows/deploy.yml/runs?branch=main&status=success&per_page=1": { value: { workflow_runs: [{ head_sha: "abc" }] } }, "/contents/infra/stacks/site.mjs?ref=abc": { value: {} } };
  for (const [variable, step] of [[{ absent: true }, /^The person makes the access to AWS/], [{ value: { value: "arn:aws:iam::123456789012:role/app-deploy" } }, /^Correct the variable/]]) {
    const read = onboard({ ...passed, [VARIABLE]: variable }, inRegion("eu-west-2"));
    assert.match(read.step, step);
    const met = read.rows.filter(({ state, text }) => state === "met" && /the role app-deploy|a deploy of main|the bootstrap of/.test(text));
    assert.deepEqual(met, []);
  }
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

const withSite = { catalogue: catalogue.replace("### mail", "### site\n\nA site.\n\n- **Accounts:** an AWS account on the paid plan.\n- **Steps of a person:** run bin/site-setup; switch on the billing alerts of the account; buy the domain.\n\n### mail") };
const here = { "": { value: repository } };
const inRegion = (aws_region) => ({ ...withSite, facts: { github: "owner/app", folder: "app", aws_account: ACCOUNT, aws_region } });
const linksOf = (step) => [...step.matchAll(/https:\/\/([a-z0-9-]+)\.console\.aws\.amazon\.com\/cloudformation\/home\S+review\?(\S+)/g)].map(([, region, query]) => ({ region, ...Object.fromEntries(new URLSearchParams(query)) }));

test("with the site, one link prepares a repository in us-east-1, and a second link the one in another region", () => {
  assert.match(onboard(here, { ...withSite, facts: { github: "owner/app", folder: "app" } }).step, /`aws_region`: `us-east-1`/);
  const one = linksOf(onboard(here, inRegion("us-east-1")).step);
  assert.deepEqual(one.map(({ region, param_Site, param_Makes }) => [region, param_Site, param_Makes]), [["us-east-1", "yes", undefined]]);
  const two = linksOf(onboard(here, inRegion("eu-west-2")).step);
  assert.deepEqual(two.map(({ region, param_Site, param_Makes }) => [region, param_Site, param_Makes]), [["eu-west-2", "yes", undefined], ["us-east-1", undefined, "bootstrap"]]);
  assert.equal(linksOf(onboard(here, { ...inRegion("eu-west-2"), choose: { siteBootstrap: "there" } }).step).length, 1);
  assert.deepEqual(linksOf(onboard(here).step).map(({ param_Site }) => param_Site), [undefined], "with no site, no right to it");
});

test("what a site asks of a person has an address each, and is never said to be met unread", () => {
  const live = { ...here, [VARIABLE]: right, [RUNS]: run("success"), "/actions/workflows/deploy.yml/runs?branch=main&status=success&per_page=1": { value: { workflow_runs: [{ head_sha: "abc" }] } } };
  const siteRows = (answers) => onboard(answers, inRegion("eu-west-2")).rows.filter(({ part }) => part === "site").map(({ state, text }) => [state, text]);
  const before = siteRows(live);
  assert.ok(before.every(([state]) => state === "not read"), JSON.stringify(before));
  assert.match(before[0][1], /us-east-1.*--add-site/);
  for (const [index, address] of [[1, "billing/home?#/freetier/upgrade"], [2, "https://console.aws.amazon.com/support/home"], [4, "arn:aws:sns:us-east-1:111122223333:app-site-cost"], [5, "Receive CloudWatch Billing Alerts"]]) assert.ok(before[index][1].includes(address), before[index][1]);
  assert.match(before[3][1], /12 hours/);
  assert.deepEqual(before.slice(6).map(([, text]) => text.split(".")[0]), ["buy the domain"]);
  const after = siteRows({ ...live, "/contents/infra/stacks/site.mjs?ref=abc": { value: {} } });
  assert.deepEqual(after.map(([state]) => state).slice(0, 2), ["met", "not read"]);
  assert.equal(after.length, before.length - 1, "a site that is live shows that AWS lets the account use CloudFront");
});

test("an access that is older than the site gets its step, and a failed deploy names it", () => {
  const { step } = onboard(here, { ...inRegion("eu-west-2"), choose: { addSite: true } });
  assert.match(step, /choose app-access, then \*\*Update\*\*[^]*Set Site to `yes`/);
  assert.deepEqual(linksOf(step).map(({ region }) => region), ["us-east-1"]);
  assert.deepEqual(linksOf(onboard(here, { ...inRegion("us-east-1"), choose: { addSite: true } }).step), []);
  assert.throws(() => onboard(here, { choose: { addSite: true } }), /needs the part site/);
  assert.match(onboard({ ...here, [VARIABLE]: right, [RUNS]: run("failure") }, withSite).step, /bin\/onboard --add-site/);
});

test("with no public address, the person uploads the file of the repository and types the parameters", () => {
  const { step } = onboard({ "": { value: repository } }, { published: published().templateUrl ? { ...published(), templateUrl: "" } : published() });
  assert.match(step, /blob\/main\/lib\/onboard\/template\.json[^]*Upload a template file[^]*- Subject: repo:owner@12\/app@34:ref:refs\/heads\/main/);
  assert.match(step, /a bucket that CloudFormation makes for uploaded templates, and that bucket stays/);
  assert.doesNotMatch(step, /review\?/);
});
