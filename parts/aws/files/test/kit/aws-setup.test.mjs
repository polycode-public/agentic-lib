// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// bin/aws-setup and bin/aws-remove against an account in a file (aws-world.mjs): what each run writes, what a dry run writes,
// and what stops them.

import assert from "node:assert/strict";
import { test } from "node:test";
import { ACCOUNT, SUBJECT, makeWorld, stackOf } from "./aws-world.mjs";

function world(t, given) {
  const made = makeWorld(given);
  t.after(made.remove);
  return made;
}
const OWN = { project: "app", repository: "owner/app" };
// No other workflow of main may take the deploy role.
const WORKFLOW = "token.actions.githubusercontent.com:job_workflow_ref";
const WORKFLOWS = { [WORKFLOW]: ["deploy-stage.yml", "deploy-branch-stage.yml"].map((file) => `owner/app/.github/workflows/${file}@refs/heads/main`) };
const trust = (subject) => ({ Statement: [{ Condition: { StringEquals: { "token.actions.githubusercontent.com:sub": subject } } }] });
const role = (tags, subject = SUBJECT) => ({ tags, trust: trust(subject), policies: { deploy: {} } });

test("a dry run on an empty account prints each write and does none", (t) => {
  const { run } = world(t);
  const { status, text, writes } = run("aws-setup", "--dry-run", "--cloud-workers");
  assert.equal(status, 0, text);
  assert.deepEqual(writes, []);
  const printed = [...text.matchAll(/^dry-run: ((?:'[^']+'|\S+) \S+ \S+)/gm)].map(([, words]) => words.replace(/^(?:'[^']*|\S*)\/cdk'?/, "cdk"));
  assert.deepEqual(printed, [
    "aws iam create-open-id-connect-provider",
    `cdk bootstrap aws://${ACCOUNT}/eu-west-2`,
    "aws iam create-role",
    "aws iam put-role-policy",
    "gh variable set",
    "aws iam create-role",
    "aws iam put-role-policy",
    "gh variable set",
  ]);
  assert.match(text, /CloudFormation deploys with: AdministratorAccess/);
});

test("the setup trusts main of this repository alone, and gives the bootstrap's roles alone", (t) => {
  const { run, read } = world(t);
  const first = run("aws-setup");
  assert.equal(first.status, 0, first.text);
  assert.deepEqual(first.writes, ["aws iam create-open-id-connect-provider", "cdk bootstrap", "aws iam create-role", "aws iam put-role-policy", "gh variable set AWS_DEPLOY_ROLE_ARN"]);
  const { roles, variables } = read();
  assert.deepEqual(Object.keys(roles), ["app-deploy"]);
  assert.deepEqual(roles["app-deploy"].tags, OWN);
  const [{ Condition, Principal }] = roles["app-deploy"].trust.Statement;
  assert.deepEqual(Condition, { StringEquals: { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com", "token.actions.githubusercontent.com:sub": SUBJECT, "token.actions.githubusercontent.com:repository_id": "34", ...WORKFLOWS } });
  assert.equal(Principal.Federated, `arn:aws:iam::${ACCOUNT}:oidc-provider/token.actions.githubusercontent.com`);
  const [{ Action, Resource }] = roles["app-deploy"].policies.deploy.Statement;
  assert.equal(Action, "sts:AssumeRole");
  assert.deepEqual(Resource, ["deploy", "file-publishing", "image-publishing", "lookup"].map((name) => `arn:aws:iam::${ACCOUNT}:role/cdk-hnb659fds-${name}-role-${ACCOUNT}-eu-west-2`));
  const others = roles["app-deploy"].policies.deploy.Statement.slice(1).map(({ Action: action, Resource: resource }) => [action, resource]);
  assert.deepEqual(others, [
    [["ssm:GetParameter", "ssm:PutParameter"], `arn:aws:ssm:eu-west-2:${ACCOUNT}:parameter/app/*/last-good`],
    ["sts:AssumeRole", `arn:aws:iam::${ACCOUNT}:role/app-*-publish`],
  ]);
  assert.deepEqual(variables, { AWS_DEPLOY_ROLE_ARN: `arn:aws:iam::${ACCOUNT}:role/app-deploy` });

  const second = run("aws-setup", "--cloud-workers");
  assert.equal(second.status, 0, second.text);
  assert.deepEqual(second.writes.slice(0, 4), ["aws iam update-assume-role-policy", "aws iam tag-role", "aws iam put-role-policy", "gh variable set AWS_DEPLOY_ROLE_ARN"]);
  assert.equal(read().roles["app-cloud-worker"].trust.Statement[0].Condition.StringEquals[WORKFLOW], undefined, "its workflow is called by a person");
  const worker = read().roles["app-cloud-worker"].policies["cloud-worker"].Statement;
  for (const { Action: actions, Resource: resources } of worker) {
    for (const action of actions) assert.match(action, /:(Describe|List|Get|Filter)/);
    for (const resource of [resources].flat()) assert.match(resource, new RegExp(`:eu-west-2:${ACCOUNT}:(stack/app-|log-group:/aws/lambda/app-)`));
  }
  assert.doesNotMatch(JSON.stringify(read().roles), /__[A-Z]+__/);
});

test("a deploy role of an older version is named, in a dry run too, and gets the trust of today", (t) => {
  const { run, read } = world(t, { provider: true, bootstrap: true, roles: { "app-deploy": role(OWN) } });
  const SAYS = /^role app-deploy: each workflow of main can take it, because its trust is from an older version/m;
  assert.match(run("aws-setup", "--dry-run").text, SAYS);
  assert.match(run("aws-setup").text, SAYS);
  assert.deepEqual(read().roles["app-deploy"].trust.Statement[0].Condition.StringEquals[WORKFLOW], WORKFLOWS[WORKFLOW]);
  assert.doesNotMatch(run("aws-setup", "--dry-run").text, SAYS);
});

test("the trust has the name of the repository as GitHub writes it, because IAM compares each letter", (t) => {
  const { run, read } = world(t, { fullName: "Owner/App" });
  assert.equal(run("aws-setup").status, 0);
  const { StringEquals } = read().roles["app-deploy"].trust.Statement[0].Condition;
  assert.deepEqual(StringEquals[WORKFLOW], ["Owner/App/.github/workflows/deploy-stage.yml@refs/heads/main", "Owner/App/.github/workflows/deploy-branch-stage.yml@refs/heads/main"]);
});

test("each stage writes its own variable, and the one of prod stays", (t) => {
  const { run, read } = world(t, { facts: 'aws_account_ci = "123456789012"\naws_account_branches = "123456789012"\n', caller: "123456789012", variables: { AWS_DEPLOY_ROLE_ARN: "prod" } });
  for (const [stage, name] of [["ci", "AWS_DEPLOY_ROLE_ARN_CI"], ["b-setup", "AWS_DEPLOY_ROLE_ARN_BRANCHES"]]) {
    const { status, text } = run("aws-setup", { DEPLOY_STAGE: stage });
    assert.equal(status, 0, text);
    assert.equal(read().variables[name], "arn:aws:iam::123456789012:role/app-deploy");
  }
  assert.equal(read().variables.AWS_DEPLOY_ROLE_ARN, "prod");
  const workers = run("aws-setup", "--cloud-workers", { DEPLOY_STAGE: "ci" });
  assert.deepEqual([workers.status, workers.writes], [1, []], workers.text);
  const gone = run("aws-remove", "--confirm", "owner/app", { DEPLOY_STAGE: "ci" });
  assert.equal(gone.status, 0, gone.text);
  assert.deepEqual(read().variables, { AWS_DEPLOY_ROLE_ARN: "prod" }, "the variable of the branches names a role of the same account");
});

test("the setup stops with no write: another account, no sign-in, a role of another repository, a read that fails", (t) => {
  for (const [given, expected] of [
    [{ caller: "123456789012" }, /is account 123456789012, and repositories\.toml names 111122223333/],
    [{ caller: null }, /not signed in\. Run: aws login --profile sandbox/],
    [{ caller: null, facts: 'aws_sso_session = "work"\n' }, /Run: aws sso login --sso-session work/],
    [{ roles: { "app-deploy": role({ repository: "other/app" }) } }, /belongs to 'other\/app', not to owner\/app/],
    [{ roles: { "app-deploy": role({}, "repo:other/app:ref:refs/heads/main") } }, /belongs to 'a repository that it does not name'/],
    [{ denied: true }, /cannot read .*AccessDenied/],
    [{ oidc: { use_default: false, include_claim_keys: ["repo", "context", "job_workflow_ref"], sub_claim_prefix: "repo:owner/app" } }, /a subject of its own form \(repo, context, job_workflow_ref\)/],
    [{ provider: true, audiences: ["other"] }, /does not have the audience sts\.amazonaws\.com/],
  ]) {
    const { status, text, writes } = world(t, given).run("aws-setup");
    assert.equal(status, 1, text);
    assert.match(text, expected);
    assert.deepEqual(writes, []);
  }
  assert.equal(world(t).run("aws-setup", "--dryrun").status, 2);
});

test("a role with no tag that trusts this repository is this repository's, and gets the tag", (t) => {
  const { run, read } = world(t, { provider: true, bootstrap: true, roles: { "app-deploy": role({ project: "app" }) } });
  const { status, text } = run("aws-setup");
  assert.equal(status, 0, text);
  assert.deepEqual(read().roles["app-deploy"].tags, OWN);
});

const full = () => ({
  provider: true,
  bootstrap: true,
  roles: { "app-deploy": role(OWN), "app-two-deploy": role({ repository: "owner/app-two" }) },
  variables: { AWS_DEPLOY_ROLE_ARN: "x", OTHER: "y" },
  // `app-data` gives a value to `app-hello`, and CloudFormation answers with it first.
  stacks: [stackOf("app-data", OWN), stackOf("app-hello", OWN, { needs: "app-data" }), stackOf("app-hello-Nested", OWN, { ParentId: "x" }), stackOf("app-two-hello", { repository: "owner/app-two" }), stackOf("other", {}), stackOf("app-edge", OWN, { region: "us-east-1" })],
  closed: ["ap-south-1"],
  parameters: { "/app/prod/last-good": "1", "/app/ci/last-good": "2", "/app/prod/own": "3", "/app-two/prod/last-good": "4" },
});

test("after a new name of the repository, the setup stops until the role has the tag, and then its trust follows", (t) => {
  const old = "repo:owner/old:ref:refs/heads/main";
  const before = world(t, { roles: { "app-deploy": role({ repository: "owner/old" }, old) } });
  const refused = before.run("aws-setup");
  assert.equal(refused.status, 1);
  assert.match(refused.text, /the role app-deploy is in the account and belongs to 'owner\/old', not to owner\/app/);
  const after = world(t, { roles: { "app-deploy": role({ repository: "owner/app" }, old) } });
  assert.equal(after.run("aws-setup").status, 0);
  assert.equal(after.read().roles["app-deploy"].trust.Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"], SUBJECT);
});

test("the removal takes this repository's variables, stacks and roles, and nothing of a repository with a name like it", (t) => {
  const { run, read } = world(t, full());
  const before = read();
  const dry = run("aws-remove", "--dry-run");
  assert.equal(dry.status, 0, dry.text);
  assert.deepEqual(dry.writes, []);
  assert.deepEqual({ ...read(), calls: [] }, { ...before, calls: [] });
  assert.deepEqual([...dry.text.matchAll(/--stack-name (\S+)/g)].map(([, name]) => name).sort(), ["app-data", "app-edge", "app-hello"]);
  assert.match(dry.text, /kept: the stack app-two-hello in eu-west-2/);
  assert.match(dry.text, /region ap-south-1: closed to this sign-in/);

  assert.deepEqual([...dry.text.matchAll(/^dry-run: aws ssm delete-parameter .*--name (\S+)$/gm)].map(([, name]) => name).sort(), ["/app/ci/last-good", "/app/prod/last-good"]);

  const done = run("aws-remove", "--confirm", "owner/app");
  assert.equal(done.status, 0, done.text);
  assert.match(done.text, /kept by the stack: AWS::S3::Bucket a-bucket/);
  assert.equal(done.writes[0], "gh variable delete AWS_DEPLOY_ROLE_ARN");
  assert.equal(done.writes.at(-1), "aws iam delete-role");
  const { stacks, roles, variables, provider, bootstrap, parameters } = read();
  assert.deepEqual(Object.keys(parameters), ["/app/prod/own", "/app-two/prod/last-good"]);
  assert.deepEqual(stacks.filter(({ ParentId }) => !ParentId).map(({ StackName }) => StackName), ["app-two-hello", "other"]);
  assert.deepEqual({ roles: Object.keys(roles), variables, provider, bootstrap }, { roles: ["app-two-deploy"], variables: { OTHER: "y" }, provider: true, bootstrap: true });

  const again = run("aws-remove", "--confirm", "owner/app");
  assert.equal(again.status, 0, again.text);
  assert.deepEqual(again.writes, []);
});

test("the removal asks for the role of the part operation to go first", (t) => {
  const { run, read } = world(t, { ...full(), roles: { ...full().roles, "app-operation": role(OWN) } });
  const dry = run("aws-remove", "--dry-run");
  assert.equal(dry.status, 0, dry.text);
  assert.match(dry.text, /the role app-operation of the part operation is there\. Run bin\/operation-setup --remove first/);
  const { status, text, writes } = run("aws-remove", "--confirm", "owner/app");
  assert.equal(status, 1);
  assert.match(text, /Run bin\/operation-setup --remove first/);
  assert.deepEqual(writes, []);
  assert.ok("app-deploy" in read().roles);
});

test("the removal names each bucket that holds files before its first write, and empties none", (t) => {
  const buckets = { "app-hello": [{ name: "empty" }, { name: "stays", files: true, keeps: true }], "app-edge": [{ name: "edge", files: true }], "other": [{ name: "others", files: true }] };
  const { run, read } = world(t, { ...full(), buckets });
  const dry = run("aws-remove", "--dry-run");
  assert.equal(dry.status, 0, dry.text);
  assert.match(dry.text, /before this can run:\n {2}the bucket edge of the stack app-edge holds files\. First run: aws s3 rm s3:\/\/edge --recursive --region us-east-1/);
  const stopped = run("aws-remove", "--confirm", "owner/app");
  assert.equal(stopped.status, 1);
  assert.match(stopped.text, /nothing was changed/);
  assert.doesNotMatch(stopped.text, /bucket (empty|stays|others)/);
  assert.deepEqual(stopped.writes, []);
  assert.ok("AWS_DEPLOY_ROLE_ARN" in read().variables);
});

test("the removal leaves the access stack of this repository whole, and says how it goes", (t) => {
  const access = (region, repository, Makes) => stackOf("app-access", {}, { region, Parameters: Object.entries({ Repository: repository, Makes }).map(([ParameterKey, ParameterValue]) => ({ ParameterKey, ParameterValue })) });
  const { run, read } = world(t, { ...full(), stacks: [...full().stacks, access("eu-west-2", "owner/app", "access"), access("us-east-1", "owner/app", "bootstrap")] });
  const { status, text, writes } = run("aws-remove", "--confirm", "owner/app");
  assert.equal(status, 0, text);
  for (const region of ["eu-west-2", "us-east-1"]) assert.match(text, new RegExp(`kept: the stack app-access in ${region}, which the skill onboard made for this repository\\. Delete it last`));
  assert.doesNotMatch(text, /stack app-access .* has no tag of this repository/);
  assert.ok("app-deploy" in read().roles, "the role is the stack's");
  assert.ok(!writes.includes("aws iam delete-role"));
  assert.ok(!("/app/prod/last-good" in read().parameters));

  const others = world(t, { ...full(), stacks: [access("eu-west-2", "owner/other", "access")] }).run("aws-remove", "--dry-run");
  assert.match(others.text, /kept: the stack app-access in eu-west-2\. Its name starts with app- and it has no tag/);
});

test("with no deploy role, the removal keeps the last good versions and names them", (t) => {
  const { run, read } = world(t, { ...full(), roles: {} });
  const { status, text } = run("aws-remove", "--confirm", "owner/app");
  assert.equal(status, 0, text);
  assert.match(text, /kept: the parameter \/app\/prod\/last-good in eu-west-2/);
  assert.ok("/app/prod/last-good" in read().parameters);
});

test("the removal stops with no write: no confirmation, another name, a deploy in progress", (t) => {
  const { run } = world(t, full());
  const wrong = run("aws-remove");
  assert.equal(wrong.status, 2);
  assert.match(wrong.text, /^bin\/aws-remove --dry-run .*\nbin\/aws-remove --confirm .*\n$/);
  assert.match(run("aws-remove", "--confirm", "owner/other").text, /this repository is owner\/app, not owner\/other/);
  const { status, text, writes } = world(t, { ...full(), runs: [{ status: "in_progress", html_url: "https://run" }] }).run("aws-remove", "--confirm", "owner/app");
  assert.equal(status, 1);
  assert.match(text, /a deploy is in progress.*https:\/\/run/);
  assert.deepEqual(writes, []);
});

test("a stack that does not go stops the removal, and the roles stay", (t) => {
  const { run, read } = world(t, { ...full(), stuck: ["app-data"] });
  const { status, text } = run("aws-remove", "--confirm", "owner/app");
  assert.equal(status, 1);
  assert.match(text, /app-data in eu-west-2 did not go: Waiter StackDeleteComplete failed/);
  assert.ok("app-deploy" in read().roles);
  assert.ok("/app/prod/last-good" in read().parameters);
});
