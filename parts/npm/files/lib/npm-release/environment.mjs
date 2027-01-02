// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The environment of GitHub that the job publish runs in, and that npm trusts. Its one rule lets the tags of a release in, and
// no branch. GitHub makes an environment with no rule when a job names one that is not there, so the rule is read back.

export const ENVIRONMENT = "npm";
export const TAGS = "v*";

const at = (repository) => `repos/${repository}/environments/${ENVIRONMENT}`;

// The commands that make the environment, and then its rule. Between the two it lets nothing in.
export const environmentCommands = (repository) => [
  `gh api -X PUT ${at(repository)} -F "deployment_branch_policy[protected_branches]=false" -F "deployment_branch_policy[custom_branch_policies]=true"`,
  `gh api -X POST ${at(repository)}/deployment-branch-policies -f "name=${TAGS}" -f type=tag`,
];

// The faults of the environment, each as one line. `get(path)` answers what GitHub has there, and null for a 404.
export async function environmentFaults(get, repository) {
  const environment = await get(at(repository));
  if (!environment) return [`GitHub shows no environment ${ENVIRONMENT} in ${repository}`];
  if (!environment.deployment_branch_policy?.custom_branch_policies) return [`the environment ${ENVIRONMENT} of ${repository} has no rule of its own for branches and tags, and it must let the tags ${TAGS} in and no branch`];
  const { total_count: count, branch_policies: rules } = (await get(`${at(repository)}/deployment-branch-policies?per_page=100`)) ?? {};
  if (!Array.isArray(rules) || rules.length !== count) return [`the rules of the environment ${ENVIRONMENT} of ${repository} were not all read`];
  const isRight = ({ name, type }) => name === TAGS && type === "tag";
  const faults = rules.filter((rule) => !isRight(rule)).map(({ id, name, type }) => `the environment ${ENVIRONMENT} lets the ${type ?? "branch"} ${name} in, and it must let in the tags ${TAGS} alone: gh api -X DELETE ${at(repository)}/deployment-branch-policies/${id}`);
  return rules.some(isRight) ? faults : [...faults, `the environment ${ENVIRONMENT} has no rule that lets the tags ${TAGS} in`];
}
