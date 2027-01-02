// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What AWS holds of one stage: the outputs of the stacks, and the fact which version is the last good one.
//
// The fact is an SSM parameter in the account, { version, stacks, held, tried }. `tried` is the version whose deploy began last, and when. `held` is there while the holding page serves. Only the deploy role can write it, and only main has that role.
// A git tag or a deployment of GitHub can be written by each workflow of each branch, and this fact chooses what is deployed
// with the rights of main. `stacks` holds the digest of each live template. It is empty from the start of a change to its
// end, so an empty one says that nobody knows what is live.

import { execFileSync } from "node:child_process";
import { signIn } from "../../infra/lib/names.mjs";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const outputsOf = ({ Outputs = [] }) => Object.fromEntries(Outputs.map(({ OutputKey, OutputValue }) => [OutputKey, OutputValue]));

export function liveOf(names) {
  const { account, region, project, stage } = names;
  const signedIn = signIn(names);

  function aws(words, env = signedIn, at = region) {
    try {
      return JSON.parse(execFileSync("aws", [...words, "--region", at, "--output", "json"], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }) || "null");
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
  // A stack can be in another region than the repository, and each region has a role of its own.
  const bootstrap = {};
  const roles = {};
  const signedInTo = (at) => (bootstrap[at] ??= as(`arn:aws:iam::${account}:role/cdk-hnb659fds-deploy-role-${account}-${at}`));
  const cloudformation = (at, ...words) => aws(["cloudformation", ...words], signedInTo(at), at);
  const regionOf = (id) => id.split(":")[3];

  function stackOf({ name, region: at }) {
    try {
      return cloudformation(at, "describe-stacks", "--stack-name", name).Stacks[0];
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
    stacks: (regions) => [...new Set(regions)].flatMap((at) => cloudformation(at, "describe-stacks").Stacks),
    events: ({ StackId }) => cloudformation(regionOf(StackId), "describe-stack-events", "--stack-name", StackId, "--max-items", "300").StackEvents,
    remove: (id) => cloudformation(regionOf(id), "delete-stack", "--stack-name", id),
    removed: (id) => cloudformation(regionOf(id), "wait", "stack-delete-complete", "--stack-name", id),

    // Whether the deploy role may deploy in a region. AWS also refuses when the region has no bootstrap.
    reaches(at) {
      try {
        return Boolean(signedInTo(at));
      } catch (error) {
        if (/AccessDenied/.test(error.message)) return false;
        throw error;
      }
    },

    // How many requests the functions of the account can work on at once in a region: { quota, free }, or null when the deploy role may not ask.
    // `free` is what no function keeps for itself, with what the function `own` keeps now. The lookup role of the CDK may read it. A role is of no
    // region, so that of the repository's region reads each one.
    quota(at, own) {
      const lookup = (...words) => aws(["lambda", ...words], (roles.lookup ??= as(`arn:aws:iam::${account}:role/cdk-hnb659fds-lookup-role-${account}-${region}`)), at);
      try {
        const { ConcurrentExecutions: quota, UnreservedConcurrentExecutions: free } = lookup("get-account-settings").AccountLimit;
        return { quota, free: free + (own ? keptBy(own) : 0) };
      } catch (error) {
        if (/AccessDenied/.test(error.message)) return null;
        throw error;
      }
      function keptBy(name) {
        try {
          return lookup("get-function-concurrency", "--function-name", name)?.ReservedConcurrentExecutions ?? 0;
        } catch (error) {
          if (/ResourceNotFound/.test(error.message)) return 0;
          throw error;
        }
      }
    },

    stack: stackOf,
    outputs(one) {
      const stack = stackOf(one);
      return stack && outputsOf(stack);
    },

    emptyBucket(id, bucket, role) {
      const s3 = (...words) => aws(["s3api", ...words, "--bucket", bucket], as(role), regionOf(id));
      for (const { Key } of s3("list-objects-v2")?.Contents ?? []) s3("delete-object", "--key", Key);
    },

    // A run that was stopped leaves CloudFormation at work, and it refuses a second change of a stack at the same time.
    // REVIEW_IN_PROGRESS is a new stack whose change set never ran. Nothing is at work there, it never ends, and the CDK makes the
    // stack in its place.
    async settled(list, { pause = Number(process.env.DEPLOY_PAUSE ?? 10000), tries = 120 } = {}) {
      for (let attempt = 0; ; attempt++) {
        const busy = list.filter((one) => {
          const status = stackOf(one)?.StackStatus ?? "";
          return status.endsWith("_IN_PROGRESS") && status !== "REVIEW_IN_PROGRESS";
        });
        if (busy.length === 0) return;
        if (attempt === tries) throw new Error(`CloudFormation is still at work on ${busy.map(({ name }) => name).join(", ")}`);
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
