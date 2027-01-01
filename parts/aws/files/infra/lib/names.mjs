// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The facts of the stacks, from the [supervisor] table of repositories.toml. The CDK app, the programs bin/aws-* and the
// deploy workflow all read them here.

// The start of each name in the account, so that a list of the account shows which stacks are this repository's. It is the
// folder, with "-" for each character that a stack name cannot have. It is cut at 40, because a role name has at most 64.
export function projectOf(folder) {
  const name = folder.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-/, "");
  return (/^[A-Za-z]/.test(name) ? name : `r-${name}`).slice(0, 40).replace(/-$/, "");
}

// The stage of a deploy is the environment variable DEPLOY_STAGE, and with none it is prod. The stacks of prod have the
// names that they have with no stage. Another stage is a second set of the stacks: app-hello is app-ci-hello there.
// DEPLOY_HOLDING=on asks for the holding page of the part deploy.
function stageOf({ DEPLOY_STAGE: stage = "" }) {
  if (stage === "" || stage === "prod") return "prod";
  if (!/^[a-z][a-z0-9-]{0,18}[a-z0-9]$/.test(stage)) throw new Error(`DEPLOY_STAGE is '${stage}'. A stage has 2 to 20 small letters, digits and hyphens, and starts with a letter`);
  return stage;
}

export function namesOf(supervisor, environment = process.env) {
  const stage = stageOf(environment);
  // A stage can have an account of its own, the fact aws_account_<stage>. The stages of all branches share one.
  const ofStage = `aws_account_${stage.startsWith("b-") ? "branches" : stage.replaceAll("-", "_")}`;
  const fact = (name) => {
    if (!supervisor[name]) throw new Error(`repositories.toml has no ${name} in [supervisor]. The skill aws-account says how to get it`);
    return supervisor[name];
  };
  const project = projectOf(supervisor.folder);
  const names = {
    project,
    stage,
    // The start of the name of each stack of this stage.
    prefix: stage === "prod" ? project : `${project}-${stage}`,
    holding: environment.DEPLOY_HOLDING === "on",
    repository: supervisor.github,
    // An account that has no IAM Identity Center has no session name, and `aws login` signs in to it.
    session: supervisor.aws_sso_session ?? "",
  };
  // Read at the first use, so that a program that needs no account runs before the facts are there.
  for (const [name, key] of Object.entries({ account: supervisor[ofStage] ? ofStage : "aws_account", region: "aws_region", profile: "aws_profile" })) {
    Object.defineProperty(names, name, { enumerable: true, get: () => fact(key) });
  }
  return names;
}
