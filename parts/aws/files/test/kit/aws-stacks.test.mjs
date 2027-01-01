// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Each stack of infra/stacks/ is synthesised and held to infra/lib/rules.mjs. It calls no AWS and needs no account: with no
// aws_account in repositories.toml it takes the example number of AWS's own documents.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { namesOf } from "../../infra/lib/names.mjs";
import { judge } from "../../infra/lib/rules.mjs";
import { readRepositories } from "../../lib/repositories.mjs";

const { supervisor } = readRepositories();
const names = namesOf({ ...supervisor, aws_account: supervisor.aws_account ?? "111122223333", aws_region: supervisor.aws_region ?? "eu-west-2" });

describe("the stacks of infra/stacks", () => {
  let outdir;
  let assembly;
  let stacks;

  before(async () => {
    outdir = mkdtempSync(join(tmpdir(), "aws-stacks-"));
    const { buildApp } = await import("../../infra/lib/stacks.mjs").catch((error) => {
      if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
      throw new Error("the CDK is not installed. Run: npm install --save-dev aws-cdk@2 aws-cdk-lib@2 constructs@10", { cause: error });
    });
    const built = await buildApp(names, { outdir });
    stacks = built.stacks;
    assembly = built.app.synth();
  });
  after(() => rmSync(outdir, { recursive: true, force: true }));

  it("keep the rules, but for what their files allow", () => {
    const problems = stacks.flatMap(({ file, stack, allow }) => judge(assembly.getStackByName(stack.stackName).template, names.project, allow).map((problem) => `${file} ${problem}`));
    assert.deepEqual(problems, []);
  });

  it("have the account, the region and a name of this repository, and the tag by which bin/aws-remove finds them", () => {
    for (const { stack } of stacks) {
      const { environment, tags } = assembly.getStackByName(stack.stackName);
      assert.ok(stack.stackName.startsWith(`${names.project}-`), stack.stackName);
      assert.equal(environment.account, names.account, stack.stackName);
      assert.deepEqual({ project: tags.project, repository: tags.repository }, { project: names.project, repository: names.repository });
    }
  });

  it("are a second set in another stage, and a stack with a name of its own stays out of it", async () => {
    const { buildApp } = await import("../../infra/lib/stacks.mjs");
    const ci = namesOf({ ...supervisor, aws_account: names.account, aws_region: names.region }, { DEPLOY_STAGE: "ci" });
    const built = await buildApp(ci, { outdir: join(outdir, "ci") });
    const inCi = built.app.synth().stacks;
    assert.ok(inCi.length <= stacks.length);
    for (const { stackName, tags, template } of inCi) {
      assert.ok(stackName.startsWith(`${names.project}-ci-`), stackName);
      assert.deepEqual([tags.stage, tags.repository], ["ci", names.repository]);
      assert.deepEqual(judge(template, ci.prefix, built.stacks.find(({ stack }) => stack.stackName === stackName).allow), []);
    }
  });
});
