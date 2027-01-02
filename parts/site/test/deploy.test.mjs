// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The deploy of the site with bin/deploy: the files, the journey in a browser, the way back, a branch, and the setup of us-east-1.
// AWS is the stand-in of the part aws with a folder as S3. The address serves that folder through the edge functions that the
// last deploy put live.

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { makeRepository } from "../../deploy/test/world.mjs";
import { listenerOf } from "../files/lib/site/local.mjs";

const S3 = fileURLToPath(new URL("s3.mjs", import.meta.url));
const BUCKET = "the-bucket";

const serve = (base, read) => async (request, response) => {
  // The own addresses of the bucket and of the API.
  if (/^\/(bucket|api-own)\//.test(request.url)) return response.writeHead(403).end();
  const { template, functions } = read().stacks.find(({ StackName }) => StackName === "app-site");
  const codeOf = (start) => Object.entries(template.Resources).find(([id, { Type }]) => Type === "AWS::CloudFront::Function" && id.startsWith(start)).at(1).Properties.FunctionCode;
  const { handler: api } = await import(pathToFileURL(join(base, "functions", functions[0], "index.mjs")));
  const object = (key) => {
    const path = join(base, "s3", BUCKET, encodeURIComponent(key));
    if (!existsSync(path)) return null;
    return { body: readFileSync(path), ...JSON.parse(readFileSync(`${path}.json~`, "utf8")) };
  };
  return listenerOf({ read: object, api, request: codeOf("Request"), response: codeOf("Response") })(request, response);
};

async function makeSite(t) {
  const world = await makeRepository(t, { part: "site", s3: S3, serve });
  world.set({ outputs: { Url: world.address, ApiUrl: `${world.address}/api-own/`, BucketUrl: `${world.address}/bucket/index.html`, Bucket: BUCKET, PublishRole: "arn:aws:iam::111122223333:role/app-site-publish" } });
  rmSync(join(world.root, "infra/stacks/hello.mjs"));
  world.write("deploy/settings.mjs", 'export default { address: { stack: "site", output: "Url" }, smoke: ["smoke"], branchHours: 24 };\n');
  // The smoke journey sees that the script of the page ran, which a wrong content security policy stops.
  world.write("behaviour/steps/smoke.js", `import { expect } from "@playwright/test";
export const openTheAddress = [{ name: "Open the site", run: async (page) => { await page.goto("./"); await expect(page.getByRole("status")).toHaveText("The API answers."); } }];
`);
  const calls = () => (existsSync(join(world.base, "calls.txt")) ? readFileSync(join(world.base, "calls.txt"), "utf8").trim().split("\n") : []);
  return { ...world, calls };
}
async function push(world) {
  for (const step of ["change", "smoke", "good"]) {
    const result = await world.deploy([step]);
    if (result.status !== 0) return { failed: step, text: result.text, back: await world.deploy(["back"]) };
  }
  return { failed: null };
}

describe("the site", { concurrency: 3 }, () => {
  test("a bad page is found by the journey, and the files of the last good version serve again", async (t) => {
    const world = await makeSite(t);
    const first = world.commit("first");
    const one = await push(world);
    assert.equal(one.failed, null, one.text);
    assert.equal(world.calls().length, 6);
    const settings = readFileSync(join(world.root, "site/settings.mjs"), "utf8");
    world.write("site/settings.mjs", settings.replace("apiRequests: null", "apiRequests: 300"));
    const told = await world.deploy(["change"]);
    world.write("site/settings.mjs", settings);
    assert.ok(!told.writes.includes("cdk deploy"), "the choice is as it was, so no template changed");
    // The quota of the account: 1000, then a new account with 10, and back. A value that is as it was is no change.
    const given = async (quota) => {
      world.set({ quota, kept: quota === 1000 ? { "app-site-api": 5 } : {}, parameters_given: [] });
      const { status, text, writes } = await world.deploy(["change"]);
      assert.equal(status, 0, text);
      assert.match(text, quota === 10 ? /app-site: the API keeps no part of the 10 / : /app-site: the API keeps 5 of the 1000 /);
      return [writes.includes("cdk deploy"), ...world.read().parameters_given];
    };
    assert.deepEqual(await given(10), [true, "app-site:ApiReserve=0"]);
    assert.deepEqual(await given(1000), [true, "app-site:ApiReserve=5"]);
    assert.equal(told.text.split("\n").filter((line) => line.includes("apiRequests")).length, 1, told.text);
    assert.ok(world.calls().at(-2).endsWith(".html"), "the pages come after the other files");
    assert.equal(world.calls().at(-1), "put version.txt");
    const versionServed = async () => (await fetch(`${world.address}/version.txt`)).text();
    assert.equal(await versionServed(), `${first}\n`);
    assert.equal(world.read().stacks.find(({ StackName }) => StackName === "app-site").region, "us-east-1");

    const page = readFileSync(join(world.root, "site/public/index.html"), "utf8");
    world.write("site/public/index.html", page.replace('<script type="module" src="/main.mjs"></script>', "").replace("</main>", "<script>document.getElementById('state').textContent = 'The API answers.';</script></main>"));
    world.commit("an inline script");
    const before = world.calls().length;
    const two = await push(world);
    assert.equal(two.failed, "smoke", "the policy stops an inline script, so the page does not work");
    assert.equal(two.back.status, 0, two.back.text);
    assert.match(two.back.text, new RegExp(`${first}, the last good version, serves again`));
    assert.deepEqual(world.calls().slice(before), ["put index.html", "put version.txt", "put index.html", "put version.txt"]);
    assert.equal(await world.serves(), page);
    assert.equal(await versionServed(), `${first}\n`, "the way back gives the commit that serves again");
  });

  test("a change of one file copies that file, and the CDK does not run", async (t) => {
    const world = await makeSite(t);
    world.commit("first");
    assert.equal((await world.deploy(["change"])).status, 0);
    await world.deploy(["good"]);
    const before = world.calls().length;
    world.write("site/public/style.css", "body { color: #000; }\n");
    world.commit("a colour");
    const { status, text, writes } = await world.deploy(["change"]);
    assert.equal(status, 0, text);
    assert.match(text, /the CDK does not run/);
    assert.match(text, /2 of 6 files copied, 0 deleted/);
    assert.deepEqual(world.calls().slice(before), ["put style.css", "put version.txt"]);
    assert.deepEqual(writes, ["aws ssm put-parameter"]);
  });

  test("a hashed file of the version before stays live, with a mark", async (t) => {
    const world = await makeSite(t);
    world.write("site/public/app.0a1b2c3d.js", "1;");
    world.commit("first");
    assert.equal((await world.deploy(["change"])).status, 0);
    await world.deploy(["good"]);
    world.git("mv", "site/public/app.0a1b2c3d.js", "site/public/app.1a1b2c3d.js");
    world.commit("a new bundle");
    const before = world.calls().length;
    const { status, text } = await world.deploy(["change"]);
    assert.equal(status, 0, text);
    assert.deepEqual(world.calls().slice(before), ["put app.1a1b2c3d.js", "put version.txt", "put .retired/app.0a1b2c3d.js"]);
    assert.equal((await fetch(`${world.address}/app.0a1b2c3d.js`)).status, 200);
  });

  test("a version.txt of the site itself stays as it is, and a browser asks for it again each time", async (t) => {
    const world = await makeSite(t);
    world.write("site/public/version.txt", "mine\n");
    world.commit("first");
    assert.equal((await world.deploy(["change"])).status, 0);
    const answer = await fetch(`${world.address}/version.txt`);
    assert.equal(await answer.text(), "mine\n");
    assert.match(answer.headers.get("cache-control"), /max-age=0/);
  });

  test("the sweep finds the site of a branch in us-east-1 after main has dropped its own", async (t) => {
    const world = await makeSite(t);
    world.commit("first");
    const stage = (await world.deploy(["stage-of", "form"])).text.trim();
    world.set({ outputs: { ...world.read().outputs, PublishRole: `arn:aws:iam::111122223333:role/app-${stage}-site-publish` }, branches: ["main"] });
    assert.equal((await world.deploy(["synth", "--stage", stage])).status, 0);
    assert.equal((await world.deploy(["branch", "target/cdk.out", "--stage", stage])).status, 0);
    rmSync(join(world.root, "infra/stacks/site.mjs"));
    rmSync(join(world.root, "infra/iam/site.json"));
    world.commit("no site");
    world.set({ refused: ["us-east-1"] });
    const refused = await world.deploy(["sweep"]);
    assert.equal(refused.status, 0, refused.text);
    assert.match(refused.text, /us-east-1: the deploy role may not deploy there/);
    world.set({ refused: [] });
    const swept = await world.deploy(["sweep"]);
    assert.equal(swept.status, 0, swept.text);
    assert.equal(world.calls().filter((call) => call.startsWith("delete")).length, 5, "the bucket is empty before its stack goes");
    assert.deepEqual(world.read().stacks, []);
  });

  test("the question of the stack fails when the bucket answers, and a folder with no first page copies nothing", async (t) => {
    const world = await makeSite(t);
    world.commit("first");
    world.set({ outputs: { ...world.read().outputs, BucketUrl: `${world.address}/` } });
    assert.equal((await world.deploy(["change"])).status, 0);
    const open = await world.deploy(["smoke"]);
    assert.equal(open.status, 1);
    assert.match(open.text, /the bucket answers 200 to a direct request/);
    const before = world.calls().length;
    world.git("mv", "site/public/404.html", "site/public/none.html");
    world.commit("no error page");
    const empty = await world.deploy(["change"]);
    assert.equal(empty.status, 1);
    assert.match(empty.text, /site\/public has no 404\.html, so nothing was copied/);
    assert.equal(world.calls().length, before);
  });

  test("a branch gets its files with no code of its own near the keys, and the sweep empties the bucket first", async (t) => {
    const world = await makeSite(t);
    world.commit("first");
    const stage = (await world.deploy(["stage-of", "form"])).text.trim();
    world.set({ outputs: { ...world.read().outputs, PublishRole: `arn:aws:iam::111122223333:role/app-${stage}-site-publish` } });
    assert.equal((await world.deploy(["synth", "--stage", stage])).status, 0);
    world.set({ quota: 10 });
    const done = await world.deploy(["branch", "target/cdk.out", "--stage", stage]);
    assert.deepEqual(world.read().parameters_given, [`app-${stage}-site:ApiReserve=0`], "the quota of a new account holds for a branch too");
    assert.equal(done.status, 0, done.text);
    assert.match(done.text, /5 of 5 files copied/);
    world.set({ branches: ["main"] });
    const swept = await world.deploy(["sweep"]);
    assert.equal(swept.status, 0, swept.text);
    assert.deepEqual(world.calls().filter((call) => call.startsWith("delete")).length, 5);
    assert.deepEqual(world.read().stacks, []);
  });
});

test("the setup adds us-east-1 to the deploy role alone, and writes nothing in a dry run or with no role", async (t) => {
  const world = await makeSite(t);
  const { makeWorld } = await import(pathToFileURL(join(world.root, "test/kit/aws-world.mjs")));
  const account = makeWorld();
  t.after(account.remove);
  const without = account.run("site-setup");
  assert.equal(without.status, 1);
  assert.match(without.text, /Run bin\/aws-setup first/);
  assert.equal(account.run("aws-setup").status, 0);
  const dry = account.run("site-setup", "--dry-run");
  assert.deepEqual([dry.status, dry.writes], [0, []], dry.text);
  const done = account.run("site-setup");
  assert.equal(done.status, 0, done.text);
  const { roles } = account.read();
  const [{ Action, Resource }, ...others] = roles["app-deploy"].policies.site.Statement;
  assert.deepEqual(others, []);
  assert.equal(Action, "sts:AssumeRole");
  for (const resource of Resource) assert.match(resource, /^arn:aws:iam::111122223333:role\/cdk-hnb659fds-(deploy|file-publishing)-role-111122223333-us-east-1$/);
  assert.equal(account.run("site-setup", "--dryrun").status, 2);
});

test("the stacks of /onboard give what bin/aws-setup and bin/site-setup give together, in one region and in two", async (t) => {
  const world = await makeSite(t);
  const at = (path) => import(pathToFileURL(join(world.root, path)));
  const [{ makeWorld, ACCOUNT, REPOSITORY_ID, SUBJECT }, { bootstrapOf, parametersOf, resolve, templateText }] = await Promise.all([at("test/kit/aws-world.mjs"), at("lib/onboard/access.mjs")]);
  const template = JSON.parse(templateText());
  const own = { project: "app", repository: "owner/app", repositoryId: REPOSITORY_ID, subject: SUBJECT };
  for (const region of ["us-east-1", "eu-west-2"]) {
    const account = makeWorld({ facts: `aws_region = "${region}"\n` });
    t.after(account.remove);
    for (const program of ["aws-setup", "site-setup"]) assert.equal(account.run(program).status, 0);
    const { roles, bootstrap } = account.read();

    const made = [[region, parametersOf({ ...own, site: true })], ...(region === "us-east-1" ? [] : [["us-east-1", bootstrapOf(own)]])].map(([place, given]) => resolve(template, given, { account: ACCOUNT, region: place }));
    const { RoleName, AssumeRolePolicyDocument, Policies, Tags } = made[0].DeployRole.Properties;
    const role = { tags: Object.fromEntries(Tags.map(({ Key, Value }) => [Key, Value])), trust: AssumeRolePolicyDocument, policies: Object.fromEntries(Policies.map(({ PolicyName, PolicyDocument }) => [PolicyName, PolicyDocument])) };
    assert.deepEqual({ [RoleName]: role }, roles, region);
    assert.deepEqual(made.map(({ CdkBootstrapVersion, DeploymentActionRole }) => CdkBootstrapVersion && DeploymentActionRole.Properties.RoleName.split(`${ACCOUNT}-`)[1]), bootstrap, region);
  }
});

test("bin/site-setup makes no second bootstrap after /onboard, and bin/aws-remove names the command that empties the site", async (t) => {
  const world = await makeSite(t);
  const { makeWorld, stackOf, ACCOUNT } = await import(pathToFileURL(join(world.root, "test/kit/aws-world.mjs")));
  const stacks = [stackOf("app-site", { repository: "owner/app" }, { region: "us-east-1" })];
  const account = makeWorld({ stacks, buckets: { "app-site": [{ name: "app-site-files", files: true }] } });
  t.after(account.remove);
  assert.equal(account.run("aws-setup").status, 0);
  const { roles } = account.read();
  const more = makeWorld({ bootstrap: ["eu-west-2"], roles: { ...roles, [`cdk-hnb659fds-cfn-exec-role-${ACCOUNT}-us-east-1`]: { tags: {}, trust: {}, policies: {} } } });
  t.after(more.remove);
  const done = more.run("site-setup");
  assert.equal(done.status, 0, done.text);
  assert.deepEqual(done.writes, ["aws iam put-role-policy"]);
  const closed = { Statement: [{ Condition: { ArnEquals: { "aws:PrincipalArn": `arn:aws:iam::${ACCOUNT}:role/other-deploy` } } }] };
  const other = makeWorld({ bootstrap: ["eu-west-2"], roles: { ...more.read().roles, [`cdk-hnb659fds-deploy-role-${ACCOUNT}-us-east-1`]: { tags: {}, trust: closed, policies: {} } } });
  t.after(other.remove);
  const refused = other.run("site-setup");
  assert.deepEqual([refused.status, refused.writes], [1, []], refused.text);
  assert.match(refused.text, /bootstrap of us-east-1 is for .*other-deploy alone/);
  assert.match(account.run("aws-remove", "--dry-run").text, /First run: bin\/site empty --confirm app-site-files\n/);
});

test("the drift names what somebody changed by hand, in both regions, and the local site answers as the live one", async (t) => {
  const world = await makeSite(t);
  const programs = join(world.base, "drift");
  mkdirSync(programs);
  // `aws` with one stack in each region, of which one is changed.
  writeFileSync(join(programs, "aws"), `#!${process.execPath}
const [, command, ...words] = process.argv.slice(2);
const region = words[words.indexOf("--region") + 1];
const Tags = [{ Key: "repository", Value: "owner/app" }];
const drifted = process.env.DRIFTED === region;
console.log(JSON.stringify({
  "describe-stacks": { Stacks: [{ StackName: "app-" + region, Tags }, { StackName: "app-other" }] },
  "detect-stack-drift": { StackDriftDetectionId: "1" },
  "describe-stack-drift-detection-status": { DetectionStatus: "DETECTION_COMPLETE", StackDriftStatus: drifted ? "DRIFTED" : "IN_SYNC" },
  "describe-stack-resource-drifts": { StackResourceDrifts: [{ LogicalResourceId: "Api", StackResourceDriftStatus: "MODIFIED", PropertyDifferences: [{ PropertyPath: "/Timeout" }] }] },
}[command]));
`);
  chmodSync(join(programs, "aws"), 0o755);
  // The world has no aws_profile, so the program signs in as a workflow does.
  const KEYS = { AWS_ACCESS_KEY_ID: "key", AWS_SECRET_ACCESS_KEY: "secret" };
  const drift = (DRIFTED) => spawnSync(join(world.root, "bin/site"), ["drift"], { encoding: "utf8", env: { ...process.env, ...KEYS, DRIFTED, PATH: `${programs}:${process.env.PATH}` } });
  assert.deepEqual([drift("").status, drift("").stdout], [0, "no resource was changed by hand\n"]);
  for (const region of ["eu-west-2", "us-east-1"]) {
    const { status, stderr } = drift(region);
    assert.deepEqual([status, stderr], [1, `wrong: app-${region} Api: MODIFIED /Timeout\n`]);
  }

  const server = spawn(join(world.root, "bin/site"), ["serve"], { env: { ...process.env, PORT: "0" } });
  t.after(() => server.kill());
  const address = await new Promise((done) => server.stdout.once("data", (data) => done(String(data).trim())));
  assert.match((await fetch(address)).headers.get("content-security-policy"), /script-src 'self'/);
  assert.deepEqual(await (await fetch(new URL("api/health", address))).json(), { ok: true });
  assert.equal((await fetch(new URL("none", address), { redirect: "manual" })).status, 301);
});

test("the program refuses a wrong use", async (t) => {
  const { root } = await makeSite(t);
  for (const words of [[], ["toString"], ["headers"], ["headers", "no address"], ["empty"], ["serve", "x"], ["rate", "--request", "1"]]) assert.equal(spawnSync(join(root, "bin/site"), words).status, 2, words.join(" "));
});
