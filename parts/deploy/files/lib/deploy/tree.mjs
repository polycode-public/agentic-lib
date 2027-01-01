// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// One version of this repository on the disk: the checkout of main, or the last good version beside it. Its own stacks, settings
// and journeys are read from it, so that the way back serves what that version served.

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export async function treeOf(root, { stage = "prod", holding = process.env.DEPLOY_HOLDING } = {}) {
  const load = (path) => import(pathToFileURL(join(root, path)));
  const [{ readRepositories }, { namesOf }, { default: settings }] = await Promise.all(["lib/repositories.mjs", "infra/lib/names.mjs", "deploy/settings.mjs"].map(load));
  const environment = { DEPLOY_STAGE: stage, DEPLOY_HOLDING: holding ?? "" };
  return {
    root,
    load,
    settings,
    environment,
    names: namesOf(readRepositories().supervisor, environment),
    version: () => execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  };
}

const sha = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

// Writes the templates to target/cdk.out of the tree, and answers { folder, stacks: [{ name, digest, prove, publish }] }. The
// digest is of the template, which names each uploaded file by its hash, so a changed function changes it.
export async function synthesise({ root, load, names }) {
  const folder = join(root, "target/cdk.out");
  rmSync(folder, { recursive: true, force: true });
  const { buildApp } = await load("infra/lib/stacks.mjs");
  // The flags of the CDK are in cdk.json, which its command line reads and an app does not.
  const { context = {} } = JSON.parse(readFileSync(join(root, "cdk.json"), "utf8"));
  const { app, stacks } = await buildApp(names, { outdir: folder, context });
  const assembly = app.synth();
  return {
    folder,
    stacks: stacks.map(({ stack: { stackName: name }, prove, publish }) => {
      const { template, tags, environment } = assembly.getStackByName(name);
      return { name, prove, publish, digest: sha([template, tags, environment]) };
    }),
  };
}
