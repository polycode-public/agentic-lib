// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// The job deploy of deploy-stage.yml with an app that has no stack, and with the example. The scripts of its steps run here, in
// a repository that has the kit and this part. A step that would reach AWS or install a package is named, and does not run.

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const folders = [];
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

// The names of the steps that start, in their order, and what the scripts printed.
function deploy({ hasExample, hasDeploy = false, stage = "prod", stack, context = {} }) {
  const here = mkdtempSync(join(tmpdir(), "aws-no-stack-"));
  folders.push(here);
  for (const source of ["../../../kit/lib", "../files/infra", "../files/lib"]) cpSync(at(source), join(here, source.split("/").at(-1)), { recursive: true });
  if (!hasExample) for (const path of ["infra/stacks/hello.mjs", "infra/functions/hello"]) rmSync(join(here, path), { recursive: true });
  if (stack) writeFileSync(join(here, "infra/stacks/own.mjs"), stack);
  writeFileSync(join(here, "cdk.json"), JSON.stringify({ app: "node infra/bin/app.mjs", context }));
  symlinkSync(at("../../../node_modules"), join(here, "node_modules"));
  writeFileSync(join(here, "package.json"), '{"type":"module"}');
  writeFileSync(join(here, "repositories.toml"), '[supervisor]\nfolder = "app"\ngithub = "owner/app"\naws_account = "111122223333"\naws_region = "eu-west-2"\n');
  mkdirSync(join(here, "target"));
  const output = join(here, "target/output");
  const outputs = {};
  const started = [];
  let said = "";
  const { steps } = yaml.load(readFileSync(at("../files/.github/workflows/deploy-stage.yml"), "utf8")).jobs.deploy;
  for (const { id, if: test = "true", name, run, uses } of steps) {
    const source = test
      .replace(/^\$\{\{|\}\}$/g, "")
      .replace(/!cancelled\(\)/g, "true")
      .replace(/hashFiles\('bin\/deploy'\)/g, JSON.stringify(hasDeploy ? "a" : ""))
      .replace(/hashFiles\('[^']*'\)|vars\.\w+/g, '""')
      .replace(/steps\.(\w+)\.outputs\.(\w+)/g, (_all, step, key) => JSON.stringify(outputs[step]?.[key] ?? ""));
    // The source is the workflow of this part.
    if (!new Function(`return (${source});`)()) continue;
    started.push(name ?? run ?? uses.split("@")[0]);
    if (id !== "stacks") continue;
    writeFileSync(output, "");
    const { status, stdout, stderr } = spawnSync("bash", ["-e", "-c", run], { cwd: here, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: output, DEPLOY_STAGE: stage } });
    if (status !== 0) return { started, said: stdout + stderr, failed: true };
    said += stdout;
    outputs[id] = Object.fromEntries(readFileSync(output, "utf8").trim().split("\n").map((line) => line.split("=")));
  }
  return { started, said };
}
const REACHES = /role|Deploy each|answers|browser|journeys|good/;

test("with no stack the deploy takes no role and deploys nothing, and it says so", () => {
  for (const hasDeploy of [false, true]) {
    const { started, said } = deploy({ hasExample: false, hasDeploy });
    assert.deepEqual(started.filter((name) => REACHES.test(name)), []);
    assert.match(said, /^::notice::infra\/stacks\/ has no stack for the stage prod, so there is nothing to deploy\.$/m);
  }
});

test("with a stack each step of the deploy starts, in each stage", () => {
  for (const stage of ["prod", "ci"]) {
    const { started, said } = deploy({ hasExample: true, stage });
    assert.deepEqual(started.filter((name) => REACHES.test(name)), ["Take the deploy role by GitHub OIDC", "Deploy each stack", "Each stack answers"]);
    assert.equal(said, "");
  }
  const { started } = deploy({ hasExample: true, hasDeploy: true });
  assert.equal(started.filter((name) => REACHES.test(name)).length, 6, started.join(", "));
});

const OWN = `import { Stack } from "aws-cdk-lib";
export const create = (app, { id, env }) => (app.node.tryGetContext("own") ? new Stack(app, id, { env }) : null);
export const prove = async () => "";
`;

test("a stack that the context of cdk.json turns on counts, because the CDK makes it", () => {
  const { started, failed } = deploy({ hasExample: false, stack: OWN, context: { own: true } });
  assert.ok(!failed && started.includes("Deploy each stack"), started.join(", "));
  assert.match(deploy({ hasExample: false, stack: OWN }).said, /has no stack/);
});

test("an app that does not synthesise is no app with no stack: the job fails there, and says why", () => {
  for (const stack of ['throw new Error("broken on purpose");', "export const create = 1;", OWN.replace("prove", "other")]) {
    const { started, said, failed } = deploy({ hasExample: false, stack });
    assert.ok(failed, said);
    assert.doesNotMatch(said, /nothing to deploy/);
    assert.equal(started.at(-1), "Count the stacks of this stage");
  }
});
