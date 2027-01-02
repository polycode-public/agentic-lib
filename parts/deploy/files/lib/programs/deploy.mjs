// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The program bin/deploy, which describes its use.

import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { HERE } from "../repositories.mjs";
import { dueOf, parametersIn, problemsOfAssembly, regionsOfRole, stageOfBranch, sweep } from "../deploy/branches.mjs";
import { liveOf, outputsOf } from "../deploy/live.mjs";
import { back, change, changed, good, run, say, smoke } from "../deploy/steps.mjs";
import { chooseFor, packFiles, synthesise, treeOf } from "../deploy/tree.mjs";

const USAGE = "usage: bin/deploy status|change|smoke|good|back|synth [--stage <stage>] [--force], stage-of <branch>, branch <folder> --stage <stage>, sweep [--dry-run]";

const commands = {
  status({ live }) {
    const last = live.lastGood();
    if (!last?.version) return console.log(`no version has passed the smoke journey yet (${live.parameter})`);
    console.log(`last good: ${last.version}`);
    if (last.held) console.log("the holding page serves, and not that version");
    if (Object.keys(last.stacks).length === 0) console.log("a deploy is in progress, or one ended with no good version. So another version can serve now");
  },
  async change({ tree, live, options }) {
    await change(tree, live, options);
  },
  smoke: ({ tree }) => smoke(tree, changed(tree)),
  good: ({ tree, live }) => good(tree, live, changed(tree)),
  async back({ tree, live }) {
    if (!(await back(tree, live))) process.exitCode = 1;
  },
  async synth({ tree }) {
    const { folder, stacks } = await synthesise(tree);
    packFiles(tree, { folder, stacks });
    console.log(`${stacks.map(({ name }) => name).join(", ")} in ${folder}`);
  },
  async branch({ tree, live, argument }) {
    const folder = resolve(argument);
    // The stacks as main makes them for this stage. Their code runs here, and the code of the branch does not.
    const { stacks } = await synthesise(tree, "target/main.out");
    const regions = [...new Set([tree.names.region, ...stacks.map(({ region }) => region)])];
    const problems = tree.names.stage.startsWith("b-") ? problemsOfAssembly(folder, tree.names, regions) : [`${tree.names.stage} is no stage of a branch`];
    if (problems.length > 0) throw new Error(`nothing was deployed:\n${problems.join("\n")}`);
    const inBranch = parametersIn(folder);
    const parametersFor = await chooseFor(tree.names, live, stacks, (stack, name) => inBranch[stack]?.includes(name));
    run(tree.root, live.signedIn, "npx", "--no-install", "cdk", "deploy", "--all", "--app", folder, "--require-approval", "never", ...parametersFor());
    const mine = live.stacks(regions).filter(({ StackName }) => StackName.startsWith(`${tree.names.prefix}-`));
    for (const stack of mine) {
      const { publish } = stacks.find(({ name }) => name === stack.StackName) ?? {};
      if (publish) console.log(`${stack.StackName}: ${await publish(outputsOf(stack), { as: live.as, names: tree.names, root: join(folder, "published") })}`);
    }
    for (const { StackName, Outputs = [] } of mine) for (const { OutputKey, OutputValue } of Outputs) say(`${StackName} ${OutputKey}: ${OutputValue}`);
    say(`The sweep removes these stacks ${tree.settings.branchHours} hours after their last deploy, or when the branch is gone.`);
  },
  async sweep({ tree, live, options }) {
    const { repository } = tree.names;
    const branches = execFileSync("gh", ["api", `repos/${repository}/branches?per_page=100`, "--paginate", "--jq", ".[].name"], { encoding: "utf8" }).split("\n").filter(Boolean);
    // Each repository that deploys has main. With no main in the answer, the list is not the whole list.
    if (!branches.includes("main")) throw new Error(`GitHub gave no branch main of ${repository}, so nothing was removed`);
    const { stacks } = await synthesise(tree);
    const regions = [tree.names.region, ...stacks.map(({ region }) => region)];
    for (const region of regionsOfRole(tree.root).filter((one) => !regions.includes(one))) {
      if (live.reaches(region)) regions.push(region);
      else console.log(`${region}: the deploy role may not deploy there, so no branch has a stack there`);
    }
    const due = dueOf(live.stacks(regions), { repository, branches, hours: tree.settings.branchHours });
    if (due.length === 0) console.log("no stack of a branch is due");
    if (options["dry-run"]) for (const { name, why } of due) console.log(`dry-run: delete the stack ${name}, because ${why}`);
    else {
      // app-b-x-site of a branch is emptied as app-site of main says.
      const emptyOf = ({ name, stage, stack }) => {
        const own = stacks.find((one) => name === one.name.replace(tree.names.prefix, `${tree.names.prefix}-${stage}`));
        if (own) return own.empty && (() => own.empty(outputsOf(stack), { as: live.as }));
        // Main has no such stack now, so none of its files says how to empty it. A stack with files names these two outputs.
        const { Bucket, PublishRole } = outputsOf(stack);
        return Bucket && PublishRole && (() => live.emptyBucket(stack.StackId, Bucket, PublishRole));
      };
      await sweep(live, due.map((one) => ({ ...one, empty: emptyOf(one) })));
    }
  },
};

try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { "stage": { type: "string", default: "prod" }, "force": { type: "boolean" }, "dry-run": { type: "boolean" } } });
  const [name, argument, ...rest] = positionals;
  const takesOne = name === "stage-of" || name === "branch";
  if (rest.length > 0 || takesOne !== (argument !== undefined) || !(name === "stage-of" || Object.hasOwn(commands, name))) throw Object.assign(new Error(USAGE), { usage: true });
  if (name === "stage-of") console.log(stageOfBranch(argument));
  else {
    const tree = await treeOf(HERE, { stage: values.stage });
    // Read at the first use, because synth needs no account.
    let live;
    const context = { tree, argument, options: values, get live() { return (live ??= liveOf(tree.names)); } };
    await commands[name](context);
  }
} catch (error) {
  // A program that this one started gives its exit status as the code.
  const usage = error.usage || String(error.code).startsWith("ERR_PARSE_ARGS");
  console.error(usage ? USAGE : `bin/deploy: ${error.message}`);
  process.exitCode = usage ? 2 : 1;
}
