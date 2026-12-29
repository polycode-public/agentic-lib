// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The stacks of this repository: each file of infra/stacks/ is one. The skill aws-stack says what a file exports:
//
//   create(app, { id, env, names })   makes the stack and returns it. `id` is <project>-<file>, the name of the stack
//   prove(outputs)                    asks the live system, and returns one line that says what answered. It throws when
//                                     the answer is wrong
//   allow                             optional: { "<a problem of infra/lib/rules.mjs>": "<why it is right here>" }

import { readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { App, Tags } from "aws-cdk-lib";

export const STACKS = fileURLToPath(new URL("../stacks", import.meta.url));

// The CDK app and its stacks: { app, stacks: [{ file, stack, prove, allow }] }. The account and the region are explicit, so
// a synth makes no lookup and needs no sign-in.
export async function buildApp(names, { folder = STACKS, ...options } = {}) {
  const app = new App(options);
  const env = { account: names.account, region: names.region };
  const stacks = [];
  for (const file of readdirSync(folder).filter((name) => name.endsWith(".mjs")).sort()) {
    const { create, prove, allow = {} } = await import(pathToFileURL(join(folder, file)));
    if (typeof create !== "function" || typeof prove !== "function") throw new Error(`infra/stacks/${file} must export the functions create and prove`);
    const stack = create(app, { id: `${names.project}-${basename(file, ".mjs")}`, env, names });
    if (!stack?.stackName) throw new Error(`infra/stacks/${file}: create must return the stack`);
    stacks.push({ file, stack, prove, allow });
  }
  // bin/aws-remove finds the stacks of this repository by the tag `repository`.
  Tags.of(app).add("project", names.project);
  Tags.of(app).add("repository", names.repository);
  return { app, stacks };
}
