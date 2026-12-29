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

export function namesOf(supervisor) {
  const fact = (name) => {
    if (!supervisor[name]) throw new Error(`repositories.toml has no ${name} in [supervisor]. The skill aws-account says how to get it`);
    return supervisor[name];
  };
  const names = {
    project: projectOf(supervisor.folder),
    repository: supervisor.github,
    // An account that has no IAM Identity Center has no session name, and `aws login` signs in to it.
    session: supervisor.aws_sso_session ?? "",
  };
  // Read at the first use, so that a program that needs no account runs before the facts are there.
  for (const [name, key] of Object.entries({ account: "aws_account", region: "aws_region", profile: "aws_profile" })) {
    Object.defineProperty(names, name, { enumerable: true, get: () => fact(key) });
  }
  return names;
}
