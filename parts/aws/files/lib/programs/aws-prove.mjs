// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The program bin/aws-prove, which describes its use.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { namesOf } from "../../infra/lib/names.mjs";
import { buildApp } from "../../infra/lib/stacks.mjs";
import { readRepositories } from "../repositories.mjs";

const [file, ...rest] = process.argv.slice(2);
if (rest.length > 0 || file?.startsWith("-")) {
  console.error("usage: bin/aws-prove [<outputs.json>]");
  process.exit(2);
}

const names = namesOf(readRepositories().supervisor);
const deployed = file ? JSON.parse(readFileSync(file, "utf8")) : null;

function outputsOf(name) {
  if (deployed) return deployed[name];
  const args = ["cloudformation", "describe-stacks", "--stack-name", name, "--region", names.region, "--output", "json"];
  const { Stacks } = JSON.parse(execFileSync("aws", args, { encoding: "utf8", env: { ...process.env, AWS_PROFILE: process.env.AWS_PROFILE || names.profile } }));
  return Object.fromEntries((Stacks[0].Outputs ?? []).map(({ OutputKey, OutputValue }) => [OutputKey, OutputValue]));
}

const outdir = mkdtempSync(join(tmpdir(), "aws-prove-"));
try {
  const { stacks } = await buildApp(names, { outdir });
  if (stacks.length === 0) throw new Error("infra/stacks/ has no stack");
  for (const { stack, prove } of stacks) {
    try {
      const outputs = outputsOf(stack.stackName);
      if (!outputs) throw new Error("it was not deployed, or it has no output");
      console.log(`${stack.stackName}: ${await prove(outputs)}`);
    } catch (error) {
      console.error(`${stack.stackName}: ${error.message}`);
      process.exitCode = 1;
    }
  }
} catch (error) {
  console.error(`bin/aws-prove: ${error.message}`);
  process.exitCode = 1;
} finally {
  rmSync(outdir, { recursive: true, force: true });
}
