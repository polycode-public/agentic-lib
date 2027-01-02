// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The stacks of this repository: each file of infra/stacks/ is one. The skill aws-stack says what a file exports:
//
//   create(app, { id, env, names })   makes the stack and returns it, or null for an option that is off. `id` is <project>-<file>, the name of the stack.
//                                     In a stage that is not prod it is <project>-<stage>-<file>
//   prove(outputs)                    asks the live system, and returns one line that says what answered. It throws when
//                                     the answer is wrong
//   publish(outputs, live)            optional, for the part deploy: copies what the stack serves and CloudFormation does
//                                     not hold, such as the files of a site. The skill deploy describes `live`
//   publishes                         with publish: the folder that it reads, so that a branch can send it
//   empty(outputs, live)              optional, for the part deploy: deletes what stops CloudFormation from removing the stack
//   choose(names, live)               optional, for the part deploy: { parameters: { <name>: "<value>" }, text }, the parameters of the template
//                                     that depend on the account, and one line that says what was chosen. Each has a default in the template
//   allow                             optional: { "<a problem of infra/lib/rules.mjs>": "<why it is right here>" }

import { existsSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { App, Tags } from "aws-cdk-lib";

export const STACKS = fileURLToPath(new URL("../stacks", import.meta.url));

// The CDK app and its stacks: { app, stacks: [{ file, stack, prove, publish, publishes, empty, choose, allow }] }. The account and the region are explicit, so
// a synth makes no lookup and needs no sign-in.
export async function buildApp(names, { folder = STACKS, ...options } = {}) {
  const app = new App(options);
  const env = { account: names.account, region: names.region };
  const stacks = [];
  const files = readdirSync(folder).filter((name) => name.endsWith(".mjs")).sort();
  // hello.mjs in the stage ci and ci-hello.mjs in prod are one stack, app-ci-hello.
  const twice = names.stage !== "prod" && files.find((file) => files.includes(`${names.stage}-${file}`));
  if (twice) throw new Error(`infra/stacks/${twice} in the stage ${names.stage} has the name of infra/stacks/${names.stage}-${twice} in prod. Give that file another name`);
  for (const file of files) {
    const { create, prove, publish, publishes, empty, choose, allow = {} } = await import(pathToFileURL(join(folder, file)));
    if (typeof create !== "function" || typeof prove !== "function") throw new Error(`infra/stacks/${file} must export the functions create and prove`);
    const stack = create(app, { id: `${names.prefix}-${basename(file, ".mjs")}`, env, names });
    if (stack === null) continue;
    if (!stack?.stackName) throw new Error(`infra/stacks/${file}: create must return the stack or null`);
    // A stack with a name of its own is there once. A second stage of it would change the one of prod.
    if (names.stage !== "prod" && !stack.stackName.startsWith(`${names.prefix}-`)) {
      app.node.tryRemoveChild(stack.node.id);
      continue;
    }
    // The part operation lays this file, and it gives each stack of prod its alarms.
    const alarms = new URL("./alarms.mjs", import.meta.url);
    if (names.stage === "prod" && existsSync(alarms)) (await import(alarms)).watch(stack, names);
    if (names.holding) (await import("./holding.mjs")).hold(stack);
    stacks.push({ file, stack, prove, publish, publishes, empty, choose, allow });
  }
  // bin/aws-remove finds the stacks of this repository by the tag `repository`.
  Tags.of(app).add("project", names.project);
  Tags.of(app).add("repository", names.repository);
  // The sweep of the part deploy finds the stacks of a branch by this tag.
  if (names.stage !== "prod") Tags.of(app).add("stage", names.stage);
  return { app, stacks };
}
