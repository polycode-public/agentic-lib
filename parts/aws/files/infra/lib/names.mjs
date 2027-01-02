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

// The variables by which an environment has a sign-in to AWS of its own: a workflow after GitHub OIDC, a container, or AWS CloudShell.
const OWN_SIGN_IN = ["AWS_ACCESS_KEY_ID", "AWS_WEB_IDENTITY_TOKEN_FILE", "AWS_CONTAINER_CREDENTIALS_FULL_URI", "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI"];

// Keys and a name of a profile at the same time: the AWS CLI takes the keys, and the CDK takes the profile. So one deploy would use two sign-ins, and a
// profile that is not on the machine stops both. The keys win here, and no name of a profile goes on.
const hasKeys = ({ AWS_ACCESS_KEY_ID: id, AWS_SECRET_ACCESS_KEY: secret }) => Boolean(id && secret);

// The profile for a call of AWS: none with keys, then the one that the environment names, none when it has another sign-in of its own, and else the fact
// aws_profile. That fact is of a laptop. A repository that a person set up with a browser alone has none, so it is read here and nowhere else.
export const profileFor = (names, environment = process.env) => hasKeys(environment) ? "" : environment.AWS_PROFILE || (OWN_SIGN_IN.some((name) => environment[name]) ? "" : names.profile);

// The environment of a program that calls AWS. Each part that starts one takes it from here.
export function signIn(names, environment = process.env) {
  const own = { ...environment };
  own.AWS_PROFILE = profileFor(names, environment);
  // An empty name is an error for the AWS CLI.
  if (!own.AWS_PROFILE) delete own.AWS_PROFILE;
  // An older name for the same, which both tools read when AWS_PROFILE is not there.
  delete own.AWS_DEFAULT_PROFILE;
  return own;
}
