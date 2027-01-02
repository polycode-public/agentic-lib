// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What the template of the site must keep to. Each rule gives the problems of a template, and each one has a fault that it finds.

import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { folder, load } from "./world.mjs";

const { App, Tags } = await load("node_modules/aws-cdk-lib/index.js").then(({ default: cdk, ...named }) => cdk ?? named);
const site = await load("infra/stacks/site.mjs");
const backup = await load("infra/stacks/backup.mjs");
const { judge } = await load("infra/lib/rules.mjs");
const { namesOf } = await load("infra/lib/names.mjs");

const facts = { folder: "app", github: "owner/app", aws_account: "111122223333", aws_region: "eu-west-2" };
let count = 0;
function templateOf({ stage = "prod", holding = "", values, file = site, name = "site", ...more } = {}) {
  const names = namesOf(facts, { DEPLOY_STAGE: stage, DEPLOY_HOLDING: holding });
  const app = new App({ outdir: join(folder, `target/out-${count++}`) });
  const stack = file.create(app, { id: `${names.prefix}-${name}`, env: { account: names.account, region: names.region }, names, values, ...more });
  if (stack === null) return null;
  Tags.of(app).add("repository", names.repository);
  const { template, environment } = app.synth().getStackByName(stack.stackName);
  return { ...template, region: environment.region };
}
const of = ({ Resources }, type) => Object.values(Resources).filter(({ Type }) => Type === type).map(({ Properties }) => Properties);
const one = (template, type) => of(template, type)[0];
const configOf = (template) => one(template, "AWS::CloudFront::Distribution").DistributionConfig;
const say = (...pairs) => pairs.filter(([right]) => !right).map(([, problem]) => problem);

const TAKEN = {
  // CachingOptimized and CachingDisabled, AllViewerExceptHostHeader, and SecurityHeadersPolicy, all of AWS itself.
  cachePolicies: ["658327ea-f89d-4fab-a63d-7e88639e58f6", "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"],
  originRequestPolicies: ["b689b0a8-53d0-40ab-baf2-68738e2966ac"],
  responseHeadersPolicies: ["67f7725c-6f97-4210-82d7-5512b31e9d03"],
  functions: ["cloudfront-js-2.0", "cloudfront-js-2.0"],
  events: [["viewer-request", "viewer-response"], ["viewer-response"]],
  rules: ["requests", "AWSManagedRulesAmazonIpReputationList", "AWSManagedRulesKnownBadInputsRuleSet", "AWSManagedRulesCommonRuleSet"],
};
const RULES = {
  "the bucket is private, and this distribution alone reads it": (template) => {
    const { PublicAccessBlockConfiguration: block, OwnershipControls } = one(template, "AWS::S3::Bucket");
    const statements = one(template, "AWS::S3::BucketPolicy").PolicyDocument.Statement;
    const allowed = statements.filter(({ Effect }) => Effect === "Allow");
    return say(
      [["BlockPublicAcls", "BlockPublicPolicy", "IgnorePublicAcls", "RestrictPublicBuckets"].every((name) => block?.[name] === true), "it is not closed to the public"],
      [OwnershipControls?.Rules[0].ObjectOwnership === "BucketOwnerEnforced", "it takes access lists"],
      [statements.some(({ Effect, Condition }) => Effect === "Deny" && Condition?.Bool?.["aws:SecureTransport"] === "false"), "it takes a request with no TLS"],
      [allowed.length === 1 && allowed[0].Action === "s3:GetObject" && allowed[0].Principal.Service === "cloudfront.amazonaws.com" && JSON.stringify(allowed[0].Condition?.StringEquals?.["AWS:SourceArn"] ?? "").includes('"Ref":"Distribution'), "another one reads it"],
      [configOf(template).Origins.every(({ OriginAccessControlId }) => OriginAccessControlId), "an origin gets a request that is not signed"],
    );
  },
  "each request is on TLS, and each answer has the headers": (template) => {
    const { DefaultCacheBehavior: page, CacheBehaviors: others, ViewerCertificate } = configOf(template);
    const behaviours = [page, ...others];
    const response = Object.entries(template.Resources).find(([id]) => id.startsWith("Response"))[1].Properties.FunctionCode;
    return say(
      [behaviours.every(({ ViewerProtocolPolicy: policy }) => policy === "redirect-to-https" || policy === "https-only"), "plain http is served"],
      [behaviours.every(({ ResponseHeadersPolicyId: id }) => id === "67f7725c-6f97-4210-82d7-5512b31e9d03"), "an error has no security headers"],
      [behaviours.every(({ FunctionAssociations: list }) => list.some(({ EventType, FunctionARN }) => EventType === "viewer-response" && FunctionARN["Fn::GetAtt"][0].startsWith("Response"))), "an answer has no content security policy"],
      [response.includes("default-src 'none'") && !/unsafe-/.test(response), "the content security policy is weak"],
      [!ViewerCertificate || /^TLSv1\.[23]_/.test(ViewerCertificate.MinimumProtocolVersion), "the domain takes old TLS"],
    );
  },
  "an error shows the page of the site": (template) => say([configOf(template).CustomErrorResponses?.some(({ ErrorCode, ResponseCode, ResponsePagePath }) => ErrorCode === 403 && ResponseCode === 404 && ResponsePagePath === "/404.html"), "the answer of the bucket is shown"]),
  "the API refuses a direct request, and keeps what the deploy chooses for the account": (template) => {
    const urls = of(template, "AWS::Lambda::Url");
    return say(
      [urls.length === 1 && urls[0].AuthType === "AWS_IAM", "its own address is open"],
      [of(template, "AWS::Lambda::Permission").every(({ Principal, SourceArn }) => Principal === "cloudfront.amazonaws.com" && SourceArn), "another one may call it"],
      [one(template, "AWS::Lambda::Function").ReservedConcurrentExecutions?.["Fn::If"]?.[2].Ref === "AWS::NoValue", "an account with the quota 10 refuses it"],
      [configOf(template).CacheBehaviors[0].CachePolicyId === "4135ea2d-6df8-44a3-9df3-4b5a84be39ad", "an answer of the API is cached"],
    );
  },
  "prod has the limit for each address, the managed rules and the plan": (template) => {
    const acl = one(template, "AWS::WAFv2::WebACL");
    const rules = acl?.Rules ?? [];
    const plan = one(template, "AWS::PricingPlanManager::Subscription");
    return say(
      [configOf(template).WebACLId, "the firewall is on no distribution"],
      [rules.some(({ Action, Statement: { RateBasedStatement: rate } }) => Action?.Block && rate?.AggregateKeyType === "IP" && !rate.ScopeDownStatement), "no limit for each address"],
      [rules.filter(({ OverrideAction, Statement: { ManagedRuleGroupStatement: group } }) => group?.VendorName === "AWS" && OverrideAction?.None).length === 3, "a managed rule group is absent or only counts"],
      [rules.length <= 5, "more rules than the plan Free takes"],
      [!JSON.stringify(rules).includes("ScopeDownStatement"), "a limit on a part of the paths, which the plan Free refuses"],
      [plan?.PlanTier === "FREE" && plan.ResourceArns.length === 2, "no plan, so the firewall is paid by use"],
      [template.region === "us-east-1", "the firewall of CloudFront is in us-east-1 alone"],
    );
  },
  // What was live and ACTIVE with the plan FREE on 2027-01-02. Another value can be right too, and then nobody has seen that AWS takes it.
  "the distribution and the firewall are of the set that AWS took with the plan Free": (template) => {
    const { DefaultCacheBehavior: page, CacheBehaviors: others } = configOf(template);
    const used = (list, name) => [...new Set(list.map((one) => one[name]).filter(Boolean))];
    const now = {
      cachePolicies: used([page, ...others], "CachePolicyId"),
      originRequestPolicies: used([page, ...others], "OriginRequestPolicyId"),
      responseHeadersPolicies: used([page, ...others], "ResponseHeadersPolicyId"),
      functions: of(template, "AWS::CloudFront::Function").map(({ FunctionConfig }) => FunctionConfig.Runtime),
      events: [page, ...others].map(({ FunctionAssociations: list }) => list.map(({ EventType }) => EventType).sort()),
      rules: (one(template, "AWS::WAFv2::WebACL")?.Rules ?? TAKEN.rules.map((name) => ({ Name: name }))).map(({ Name }) => Name),
    };
    return Object.keys(TAKEN).filter((name) => JSON.stringify(now[name]) !== JSON.stringify(TAKEN[name])).map((name) => `${name}: ${JSON.stringify(now[name])}`);
  },
  "the plan Free takes each policy of the distribution": (template) => {
    const own = ["CachePolicy", "OriginRequestPolicy", "ResponseHeadersPolicy", "KeyValueStore"].filter((name) => of(template, `AWS::CloudFront::${name}`).length > 0);
    return say([own.length === 0, `the plan refuses a ${own.join(", ")} of one's own`], [!configOf(template).Logging, "the plan has no access log"]);
  },
  "prod keeps its log, and has a budget and an alarm on the cost": (template) => {
    const [budget, alarm] = ["AWS::Budgets::Budget", "AWS::CloudWatch::Alarm"].map((type) => one(template, type));
    return say(
      [one(template, "AWS::Logs::LogGroup").RetentionInDays >= 30, "the log is short"],
      [budget?.Budget.BudgetLimit.Amount > 0 && budget.NotificationsWithSubscribers.every(({ Subscribers }) => Subscribers.length > 0), "no budget that tells somebody"],
      [alarm?.MetricName === "EstimatedCharges" && alarm.AlarmActions?.length > 0, "no alarm that tells somebody"],
      [JSON.stringify(one(template, "AWS::SNS::TopicPolicy") ?? "").includes("budgets.amazonaws.com"), "the budget cannot write to the topic"],
    );
  },
  "the role that publishes writes to the bucket and can do nothing else": (template) => {
    const role = Object.entries(template.Resources).find(([, { Properties }]) => Properties?.RoleName?.endsWith("-publish"));
    if (!role) return ["no role"];
    const trust = role[1].Properties.AssumeRolePolicyDocument.Statement;
    const statements = of(template, "AWS::IAM::Policy").filter(({ Roles }) => Roles[0].Ref === role[0]).flatMap(({ PolicyDocument }) => PolicyDocument.Statement);
    return say(
      [trust.length === 1 && trust[0].Principal.AWS === "arn:aws:iam::111122223333:role/app-deploy", "another one may take it"],
      [JSON.stringify(statements.flatMap(({ Action }) => Action).sort()) === '["s3:DeleteObject","s3:ListBucket","s3:PutObject"]', "it can do more"],
      [statements.every(({ Resource }) => JSON.stringify(Resource).includes("Files")), "it reaches more than the bucket"],
    );
  },
  "the stack keeps the rules of each stack": (template) => judge(template, "app"),
};

// A firewall that is paid by use takes a second limit.
const BY_USE = { plan: null, apiRequests: 300 };
const clean = templateOf();
for (const [name, rule] of Object.entries(RULES)) test(name, () => assert.deepEqual(rule(clean), []));

const first = (template, type) => Object.values(template.Resources).find(({ Type }) => Type === type);
const drop = (type) => (template) => { for (const [id, { Type }] of Object.entries(template.Resources)) if (Type === type) delete template.Resources[id]; };
const config = (change) => (template) => change(first(template, "AWS::CloudFront::Distribution").Properties.DistributionConfig);
const on = (type, change) => (template) => change(first(template, type).Properties);
const acl = (change) => on("AWS::WAFv2::WebACL", change);
const FAULTS = [
  [0, "the bucket is open to a public policy", on("AWS::S3::Bucket", (p) => (p.PublicAccessBlockConfiguration.BlockPublicPolicy = false))],
  [0, "each distribution may read the bucket", on("AWS::S3::BucketPolicy", (p) => delete p.PolicyDocument.Statement[1].Condition)],
  [0, "an origin has no access control", config((c) => delete c.Origins[0].OriginAccessControlId)],
  [1, "http is served", config((c) => (c.DefaultCacheBehavior.ViewerProtocolPolicy = "allow-all"))],
  [1, "the API has no headers", config((c) => (c.CacheBehaviors[0].FunctionAssociations = []))],
  [1, "inline scripts are allowed", on("AWS::CloudFront::Function", (p) => (p.FunctionCode = p.FunctionCode.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")))],
  [2, "no error page", config((c) => delete c.CustomErrorResponses)],
  [3, "the address of the function is open", on("AWS::Lambda::Url", (p) => (p.AuthType = "NONE"))],
  [3, "a reserve", on("AWS::Lambda::Function", (p) => (p.ReservedConcurrentExecutions = 1))],
  [3, "the public may call the function", on("AWS::Lambda::Permission", (p) => (p.Principal = "*"))],
  [4, "the limit only counts", acl((p) => (p.Rules[0].Action = { Count: {} }))],
  [4, "a managed rule group only counts", acl((p) => (p.Rules[3].OverrideAction = { Count: {} }))],
  [4, "a sixth rule", acl((p) => p.Rules.push(p.Rules[3], p.Rules[3]))],
  [4, "a second limit for the API", acl((p) => (p.Rules = templateOf({ values: BY_USE }).Resources[Object.keys(templateOf({ values: BY_USE }).Resources).find((id) => id.startsWith("Firewall"))].Properties.Rules))],
  [4, "the firewall is on nothing", config((c) => delete c.WebACLId)],
  [4, "no plan", drop("AWS::PricingPlanManager::Subscription")],
  [5, "a cache policy that nobody tried", config((c) => (c.DefaultCacheBehavior.CachePolicyId = "x"))],
  [6, "a policy of headers of one's own", (template) => (template.Resources.Own = { Type: "AWS::CloudFront::ResponseHeadersPolicy", Properties: {} })],
  [7, "a log of a week", on("AWS::Logs::LogGroup", (p) => (p.RetentionInDays = 7))],
  [7, "a budget that tells nobody", on("AWS::Budgets::Budget", (p) => (p.NotificationsWithSubscribers[0].Subscribers = []))],
  [7, "no alarm", drop("AWS::CloudWatch::Alarm")],
  [8, "the account may take the role", (template) => (Object.values(template.Resources).find(({ Properties }) => Properties?.RoleName).Properties.AssumeRolePolicyDocument.Statement[0].Principal.AWS = "arn:aws:iam::111122223333:root")],
  [9, "a name that is not of this repository", on("AWS::SNS::Topic", (p) => (p.TopicName = "cost"))],
];
for (const [index, what, fault] of FAULTS) {
  const [name, rule] = Object.entries(RULES)[index];
  test(`"${name}" finds: ${what}`, () => {
    const template = structuredClone(clean);
    fault(template);
    assert.notDeepEqual(rule(template), []);
  });
}

// What CloudFront does before it chooses a behaviour: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/DownloadDistValuesCacheBehavior.html,
// "Path normalization", by RFC 3986. It decodes the characters that need no code, and a coded slash stays.
function goesToApi(path) {
  const decoded = path.replace(/%([0-9a-f]{2})/gi, (code, hex) => (/[\w.~-]/.test(String.fromCharCode(parseInt(hex, 16))) ? String.fromCharCode(parseInt(hex, 16)) : code));
  return new URL(`http://x/${decoded.replace(/\/+/g, "/").slice(1)}`).pathname.startsWith("/api/");
}
// The statement of the firewall on a path as it was sent: https://docs.aws.amazon.com/waf/latest/developerguide/waf-rule-statement-transformation.html
function counts({ ByteMatchStatement: { SearchString, PositionalConstraint, TextTransformations } }, path) {
  const change = { URL_DECODE: decodeURIComponent, NORMALIZE_PATH: (text) => new URL(`http://x/${text.replace(/\/+/g, "/").slice(1)}`).pathname };
  const text = [...TextTransformations].sort((a, b) => a.Priority - b.Priority).reduce((now, { Type }) => change[Type](now), path);
  return PositionalConstraint === "CONTAINS" ? text.includes(SearchString) : text.startsWith(SearchString);
}

test("each path that CloudFront sends to the API counts for the limit of the API", () => {
  const { ScopeDownStatement } = one(templateOf({ values: BY_USE }), "AWS::WAFv2::WebACL").Rules.find(({ Name }) => Name === "apiRequests").Statement.RateBasedStatement;
  for (const path of ["/api/health", "//api/health", "/x/../api/health", "/./api/health", "/%61pi/health", "/%61%70%69/health", "//%61pi/health", "/api/..%2Fx", "/%61pi/..%2Fx", "//%61pi/a%2F..%2F..%2Fx"]) {
    assert.ok(goesToApi(path), `${path} is a path of the API`);
    assert.ok(counts(ScopeDownStatement, path), `${path} passes the limit`);
  }
  for (const path of ["/", "/about/", "/API/health", "/api.mjs"]) assert.ok(!counts(ScopeDownStatement, path), path);
});

test("the edge knows the files of the site that have no extension", () => {
  const code = (keys) => Object.entries(templateOf({ values: { keys } }).Resources).find(([id, { Type }]) => Type === "AWS::CloudFront::Function" && id.startsWith("Request"))[1].Properties.FunctionCode;
  assert.match(code(["LICENSE"]), /"\/LICENSE":"file"/);
  assert.match(code(undefined), /EXCEPTIONS = \{\};/);
});

test("another stage has no firewall, no plan and no alarm, and keeps its log for a shorter time", () => {
  const ci = templateOf({ stage: "ci" });
  for (const type of ["AWS::WAFv2::WebACL", "AWS::PricingPlanManager::Subscription", "AWS::Budgets::Budget", "AWS::CloudWatch::Alarm"]) assert.deepEqual(of(ci, type), [], type);
  assert.equal(one(ci, "AWS::Logs::LogGroup").RetentionInDays, 14);
  for (const index of [0, 1, 2, 3, 5, 6, 8]) assert.deepEqual(Object.values(RULES)[index](ci), [], Object.keys(RULES)[index]);
  assert.deepEqual(judge(ci, "app-ci"), []);
});

test("a domain comes later: it asks for TLS 1.2, and no value of the address before it changes", () => {
  const more = templateOf({ values: { domain: { name: "www.example.com", zone: "example.com", zoneId: "Z1" } } });
  assert.deepEqual(configOf(more).Aliases, ["www.example.com"]);
  assert.equal(configOf(more).ViewerCertificate.MinimumProtocolVersion, "TLSv1.2_2021");
  assert.deepEqual(RULES["each request is on TLS, and each answer has the headers"](more), []);
  assert.deepEqual(more.Outputs.Url, clean.Outputs.Url);
  assert.deepEqual(of(more, "AWS::Route53::RecordSet").map(({ Type }) => Type).sort(), ["A", "AAAA"]);
  const noIpv6 = templateOf({ values: { ipv6: false, domain: { name: "www.example.com", zone: "example.com", zoneId: "Z1" } } });
  assert.deepEqual([configOf(more).IPV6Enabled, configOf(noIpv6).IPV6Enabled], [true, false]);
  assert.deepEqual(of(noIpv6, "AWS::Route53::RecordSet").map(({ Type }) => Type), ["A"]);
  const old = structuredClone(more);
  first(old, "AWS::CloudFront::Distribution").Properties.DistributionConfig.ViewerCertificate.MinimumProtocolVersion = "TLSv1";
  assert.deepEqual(RULES["each request is on TLS, and each answer has the headers"](old), ["the domain takes old TLS"]);
  const elsewhere = templateOf({ values: { domain: { name: "www.example.com", certificate: "arn:aws:acm:us-east-1:111122223333:certificate/x" } } });
  assert.deepEqual(of(elsewhere, "AWS::Route53::RecordSet"), []);
  assert.throws(() => templateOf({ values: { domain: { name: "www.example.com" } } }), /domain needs zone/);
});

test("the settings of 9.1.0 give the same firewall with no step of a person, and one sentence says what is not used", () => {
  const old = { requests: 2000, apiRequests: 300, plan: "FREE" };
  const rulesOf = (values) => one(templateOf({ values }), "AWS::WAFv2::WebACL").Rules;
  assert.deepEqual(rulesOf(old), rulesOf({}));
  assert.match(site.unused(old), /^\. apiRequests of site\/settings\.mjs is not used, because a plan of CloudFront takes one limit[^\n]*$/);
  for (const plan of ["PRO", "BUSINESS"]) assert.deepEqual(rulesOf({ ...old, plan }), rulesOf({}), plan);
  for (const quiet of [BY_USE, { plan: "FREE", apiRequests: null }, { plan: "FREE" }, { plan: null }]) assert.equal(site.unused(quiet), "");
  assert.deepEqual(rulesOf({ plan: null }).map(({ Name }) => Name), TAKEN.rules);
  assert.equal(rulesOf(BY_USE).length, 5);
});

// A repository helped itself with a file of its own that takes a rule out of the firewall of this stack. It finds the firewall by its id and a rule by its name.
test("a file of the repository that takes the second limit out of the firewall goes on working", () => {
  const names = namesOf(facts, {});
  const without = (values) => {
    const app = new App({ outdir: join(folder, `target/out-${count++}`) });
    const stack = site.create(app, { id: "app-site", env: { account: names.account, region: names.region }, names, values });
    const firewall = app.node.findChild("app-site").node.findChild("Firewall");
    firewall.rules = firewall.rules.filter(({ name }) => name !== "apiRequests");
    return one(app.synth().getStackByName(stack.stackName).template, "AWS::WAFv2::WebACL").Rules;
  };
  for (const values of [{}, { plan: "FREE", apiRequests: 300 }, BY_USE]) assert.deepEqual(without(values), one(clean, "AWS::WAFv2::WebACL").Rules);
});

test("the API keeps 5 when the account can give them, and a number or null of a person stays", () => {
  const kept = (concurrency) => templateOf({ values: { concurrency } });
  assert.equal(one(kept(5), "AWS::Lambda::Function").ReservedConcurrentExecutions, 5);
  assert.equal(one(kept(null), "AWS::Lambda::Function").ReservedConcurrentExecutions, undefined);
  for (const own of [kept(5), kept(null)]) assert.equal(own.Parameters?.ApiReserve, undefined);
  assert.equal(clean.Parameters.ApiReserve.Default, 5, "with no answer, the side that costs the least");
  assert.throws(() => kept("5"), /"auto", null or a whole number/);
  const names = namesOf(facts, {});
  const choose = (found, set = {}) => site.choose(names, { quota: (region, name) => (assert.deepEqual([region, name], ["us-east-1", "app-site-api"]), found) }, set);
  for (const [found, value, text] of [
    [{ quota: 1000, free: 1000 }, "5", /keeps 5 of the 1000/],
    [{ quota: 105, free: 105 }, "5", /keeps 5 of the 105/],
    [{ quota: 104, free: 104 }, "0", /keeps no part of the 104/],
    [{ quota: 1000, free: 102 }, "0", /keeps no part/],
    [{ quota: 10, free: 10 }, "0", /keeps no part of the 10/],
    [null, "5", /was not read/],
  ]) {
    const answer = choose(found);
    assert.equal(answer.parameters.ApiReserve, value);
    assert.match(answer.text, text);
    assert.doesNotMatch(answer.text, /\n/);
  }
  for (const concurrency of [5, null]) assert.equal(choose(null, { concurrency }), null);
});

test("the firewall by use has no plan, and a value that AWS refuses stops here", () => {
  const byUse = templateOf({ values: { plan: null } });
  assert.deepEqual([of(byUse, "AWS::PricingPlanManager::Subscription").length, of(byUse, "AWS::WAFv2::WebACL").length], [0, 1]);
  assert.throws(() => templateOf({ values: { plan: "GOLD" } }), /plan must be one of/);
  assert.throws(() => templateOf({ values: { requests: 1 } }), /whole number from 10/);
});

test("the holding page is served by the edge for the site and the API", () => {
  const held = templateOf({ holding: "on" });
  const functions = Object.entries(held.Resources).filter(([, { Type }]) => Type === "AWS::CloudFront::Function");
  assert.ok(functions.some(([id, { Properties }]) => id.startsWith("Holding") && Properties.FunctionCode.includes("We are working on this site")));
  const { DefaultCacheBehavior: page, CacheBehaviors: [api] } = configOf(held);
  for (const { FunctionAssociations: list } of [page, api]) assert.ok(list.some(({ EventType, FunctionARN }) => EventType === "viewer-request" && FunctionARN["Fn::GetAtt"][0].startsWith("Holding")));
  for (const [, { Properties }] of functions) assert.ok(Properties.FunctionCode.length < 10000, "a function of the edge has 10 KB at most");
});

test("the backups are off until asked for, and then a drill restores the newest copy", () => {
  assert.equal(templateOf({ file: backup, name: "backup" }), null);
  assert.equal(templateOf({ file: backup, name: "backup", on: true, stage: "ci" }), null);
  const template = templateOf({ file: backup, name: "backup", on: true });
  assert.deepEqual(judge(template, "app", backup.allow), []);
  assert.equal(one(template, "AWS::Backup::BackupPlan").BackupPlan.BackupPlanRule[0].Lifecycle.DeleteAfterDays, 35);
  const { BackupSelection } = one(template, "AWS::Backup::BackupSelection");
  assert.deepEqual(BackupSelection.Conditions.StringEquals.map(({ ConditionValue }) => ConditionValue), ["daily", "owner/app"]);
  assert.equal(one(template, "AWS::Backup::RestoreTestingPlan").RecoveryPointSelection.Algorithm, "LATEST_WITHIN_WINDOW");
  assert.equal(of(template, "AWS::Backup::RestoreTestingSelection").length, 1);
  assert.equal(first(template, "AWS::Backup::BackupVault").DeletionPolicy, "Retain");
});
