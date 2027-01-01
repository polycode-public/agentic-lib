// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What AWS holds of one stage: the outputs of the stacks, and the fact which version is the last good one.
//
// The fact is an SSM parameter in the account, { version, stacks }. Only the deploy role can write it, and only main has that role.
// A git tag or a deployment of GitHub can be written by each workflow of each branch, and this fact chooses what is deployed
// with the rights of main. `stacks` holds the digest of each live template. It is empty from the start of a change to its
// end, so an empty one says that nobody knows what is live.

import { execFileSync } from "node:child_process";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function liveOf({ account, region, project, stage, ...names }) {
  const signedIn = { ...process.env };
  // A workflow signs in by environment variables. A laptop has the profile of repositories.toml.
  if (!signedIn.AWS_ACCESS_KEY_ID && !signedIn.AWS_PROFILE) signedIn.AWS_PROFILE = names.profile;

  function aws(words, env = signedIn) {
    try {
      return JSON.parse(execFileSync("aws", [...words, "--region", region, "--output", "json"], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }) || "null");
    } catch (error) {
      throw new Error(`aws ${words.slice(0, 2).join(" ")}: ${(error.stderr || error.message).trim()}`, { cause: error });
    }
  }

  // The environment of a role that the deploy role may take.
  function as(role) {
    const { Credentials: keys } = aws(["sts", "assume-role", "--role-arn", role, "--role-session-name", `deploy-${stage}`]);
    const env = { ...signedIn, AWS_ACCESS_KEY_ID: keys.AccessKeyId, AWS_SECRET_ACCESS_KEY: keys.SecretAccessKey, AWS_SESSION_TOKEN: keys.SessionToken };
    delete env.AWS_PROFILE;
    return env;
  }

  // The deploy role reads and deletes stacks by the role of the CDK bootstrap, as the CDK does.
  let bootstrap;
  const cloudformation = (...words) => aws(["cloudformation", ...words], (bootstrap ??= as(`arn:aws:iam::${account}:role/cdk-hnb659fds-deploy-role-${account}-${region}`)));

  function stackOf(name) {
    try {
      return cloudformation("describe-stacks", "--stack-name", name).Stacks[0];
    } catch (error) {
      if (/does not exist/.test(error.message)) return null;
      throw error;
    }
  }

  const Name = `/${project}/${stage}/last-good`;
  return {
    signedIn,
    as,
    aws,
    parameter: Name,
    stacks: () => cloudformation("describe-stacks").Stacks,
    remove: (id) => cloudformation("delete-stack", "--stack-name", id),
    removed: (id) => cloudformation("wait", "stack-delete-complete", "--stack-name", id),

    outputs(name) {
      const stack = stackOf(name);
      return stack && Object.fromEntries((stack.Outputs ?? []).map(({ OutputKey, OutputValue }) => [OutputKey, OutputValue]));
    },

    // A run that was stopped leaves CloudFormation at work, and it refuses a second change of a stack at the same time.
    async settled(list, { pause = Number(process.env.DEPLOY_PAUSE ?? 10000), tries = 120 } = {}) {
      for (let attempt = 0; ; attempt++) {
        const busy = list.filter((name) => stackOf(name)?.StackStatus?.endsWith("_IN_PROGRESS"));
        if (busy.length === 0) return;
        if (attempt === tries) throw new Error(`CloudFormation is still at work on ${busy.join(", ")}`);
        await wait(pause);
      }
    },

    // { version, stacks }, or null before the first good version.
    lastGood() {
      try {
        return JSON.parse(aws(["ssm", "get-parameter", "--name", Name]).Parameter.Value);
      } catch (error) {
        if (/ParameterNotFound/.test(error.message)) return null;
        if (/AccessDenied/.test(error.message)) throw new Error(`the deploy role cannot read ${Name}. Run bin/aws-setup again: infra/iam/deploy.json has the permission`, { cause: error });
        throw error;
      }
    },
    keep: (fact) => aws(["ssm", "put-parameter", "--name", Name, "--type", "String", "--overwrite", "--value", JSON.stringify(fact)]),
  };
}
