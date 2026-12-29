// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Reads GitHub, and compares it with the settings. It reads everything before the first write, so a failed read
// stops the run with nothing written. A step holds the lines that a person reads and the one write that they stand for.
// An entry that the file does not name is never written. A write that replaces a whole object keeps what GitHub has.

import { actionWarnings, readWorkflows } from "./workflows.mjs";

const DEFAULT_BRANCH = "~DEFAULT_BRANCH";
const ADMIN_ROLE = { actor_id: 5, actor_type: "RepositoryRole", bypass_mode: "always" };

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const show = (value) => (value === undefined ? "nothing" : JSON.stringify(value));
const line = (name, now, wanted) => `${name}: ${show(now)} -> ${show(wanted)}`;

// The entries of `wanted` that differ from `live`, as [key, live value, wanted value].
const differences = (wanted, live) =>
  Object.entries(wanted)
    .filter(([key, value]) => !same(live[key], value))
    .map(([key, value]) => [key, live[key], value]);

const pick = (object, keys) =>
  Object.fromEntries(keys.filter((key) => object[key] !== undefined).map((key) => [key, object[key]]));

export function makePlan(gh, target) {
  const { settings } = target;
  const api = `repos/${target.github}`;
  const plan = { steps: [], waiting: [], notOffered: [],
    paid: [], kept: [], missing: [], warnings: [] };
  const repo = gh.get(api);
  if (!repo.permissions?.admin) {
    throw new Error(`the sign-in of gh has no admin role on ${target.github}, so it cannot read the settings`);
  }

  // A write gives { ignored } or { refused }. Each other error goes up and stops the run.
  const step = (lines, write) => {
    if (lines.length === 0) return;
    plan.steps.push({
      lines,
      write: () => {
        try {
          return { ignored: write() ?? [] };
        } catch (error) {
          if (error.notOffered) return { refused: error.notOffered };
          throw error;
        }
      },
    });
  };

  mergeSettings(gh, api, repo, settings, step);
  security(gh, api, repo, settings, plan, step);
  actions(gh, api, settings, plan, step);
  environments(gh, api, settings, plan, step);
  // Last, because the rules can stop a merge.
  ruleset(gh, api, repo, settings, plan, step);
  names(gh, api, target, plan);
  return plan;
}

// GitHub answers 200 and keeps the old value for some settings that a plan does not give.
const notTaken = (answer, body) =>
  Object.keys(body).filter((key) => answer?.[key] !== undefined && !same(answer[key], body[key]));

function mergeSettings(gh, api, repo, { repository = {} }, step) {
  const changes = differences(repository, repo);
  const body = Object.fromEntries(changes.map(([key, , wanted]) => [key, wanted]));
  step(
    changes.map(([key, now, wanted]) => line(`repository.${key}`, now, wanted)),
    () => notTaken(gh.send("PATCH", api, body), body),
  );
}

function security(gh, api, repo, { security: wanted = {} }, plan, step) {
  const analysis = repo.security_and_analysis;
  // GitHub can bill these for a private repository, so the file must say yes to the cost.
  const paid = (key) => repo.private && wanted[key] === true && !wanted.pay_in_a_private_repository && analysis?.[key]?.status !== "enabled";
  const named = ["secret_scanning", "secret_scanning_push_protection"].filter((key) => wanted[key] !== undefined);
  plan.paid.push(...named.filter(paid).map((key) => `security.${key}`));
  const scanning = named.filter((key) => !paid(key));
  if (scanning.length > 0 && !analysis) plan.notOffered.push(...scanning.map((key) => `security.${key}`));
  else {
    const changes = scanning
      .map((key) => [key, analysis[key]?.status === "enabled", wanted[key]])
      .filter(([, now, value]) => now !== value);
    const body = Object.fromEntries(
      changes.map(([key, , value]) => [key, { status: value ? "enabled" : "disabled" }]),
    );
    step(
      changes.map(([key, now, value]) => line(`security.${key}`, now, value)),
      () => {
        const answer = gh.send("PATCH", api, { security_and_analysis: body }).security_and_analysis;
        return Object.keys(body).filter((key) => answer && answer[key]?.status !== body[key].status);
      },
    );
  }

  const toggle = (key, route, now) => {
    if (wanted[key] === undefined || wanted[key] === now) return;
    step([line(`security.${key}`, now, wanted[key])], () => {
      gh.send(wanted[key] ? "PUT" : "DELETE", `${api}/${route}`);
    });
  };
  // GitHub answers 204 when the alerts are on, and 404 when they are off.
  if (wanted.dependabot_alerts !== undefined) {
    const on = gh.read(`${api}/vulnerability-alerts`, [404], false) !== false;
    toggle("dependabot_alerts", "vulnerability-alerts", on);
  }
  if (wanted.dependabot_security_updates !== undefined) {
    const fixes = gh.read(`${api}/automated-security-fixes`, [404], { enabled: false });
    toggle("dependabot_security_updates", "automated-security-fixes", fixes.enabled);
  }
  if (wanted.private_vulnerability_reporting !== undefined) {
    const reports = gh.read(`${api}/private-vulnerability-reporting`, repo.private ? [404, 422] : [], null);
    if (reports) toggle("private_vulnerability_reporting", "private-vulnerability-reporting", reports.enabled);
    else plan.notOffered.push("security.private_vulnerability_reporting");
  }
}

function actions(gh, api, { actions: wanted = {} }, plan, step) {
  if (Object.keys(wanted).length === 0) return;
  const lines = (changes) => changes.map(([key, now, value]) => line(`actions.${key}`, now, value));
  const permissions = gh.get(`${api}/actions/permissions`);

  const main = differences(pick(wanted, ["enabled", "allowed_actions", "sha_pinning_required"]), permissions);
  step(lines(main), () => {
    const body = { ...permissions, ...pick(wanted, ["enabled", "allowed_actions", "sha_pinning_required"]) };
    gh.send("PUT", `${api}/actions/permissions`, pick(body, ["enabled", "allowed_actions", "sha_pinning_required"]));
  });

  if ((wanted.allowed_actions ?? permissions.allowed_actions) === "selected") {
    const keys = ["github_owned_allowed", "verified_allowed", "patterns_allowed"];
    // GitHub answers 409 while every action is allowed, and there is nothing to read then.
    const live =
      permissions.allowed_actions === "selected" ? gh.get(`${api}/actions/permissions/selected-actions`) : {};
    const patterns = live.patterns_allowed ?? [];
    const more = (wanted.patterns_allowed ?? []).filter((pattern) => !patterns.includes(pattern));
    const flags = differences(pick(wanted, ["github_owned_allowed", "verified_allowed"]), live);
    step(
      [...lines(flags), ...more.map((pattern) => `actions.patterns_allowed: add ${show(pattern)}`)],
      () => {
        const body = { ...pick(live, keys), ...pick(wanted, keys), patterns_allowed: [...patterns, ...more] };
        gh.send("PUT", `${api}/actions/permissions/selected-actions`, body);
      },
    );
    for (const pattern of patterns) {
      if (!(wanted.patterns_allowed ?? []).includes(pattern)) {
        plan.kept.push(`actions.patterns_allowed ${show(pattern)}`);
      }
    }
  }

  const tokenKeys = ["default_workflow_permissions", "can_approve_pull_request_reviews"];
  if (tokenKeys.some((key) => wanted[key] !== undefined)) {
    const live = gh.get(`${api}/actions/permissions/workflow`);
    step(lines(differences(pick(wanted, tokenKeys), live)), () => {
      gh.send("PUT", `${api}/actions/permissions/workflow`, { ...pick(live, tokenKeys), ...pick(wanted, tokenKeys) });
    });
  }
}

// A PUT of an environment replaces its protection, so it sends back what GitHub has.
function protection(environment) {
  const rules = environment?.protection_rules ?? [];
  const wait = rules.find((rule) => rule.type === "wait_timer");
  const review = rules.find((rule) => rule.type === "required_reviewers");
  return {
    ...(wait ? { wait_timer: wait.wait_timer } : {}),
    ...(review
      ? {
          prevent_self_review: Boolean(review.prevent_self_review),
          reviewers: review.reviewers.map(({ type, reviewer }) => ({ type, id: reviewer.id })),
        }
      : {}),
  };
}

function environments(gh, api, { environments: wanted = {} }, plan, step) {
  const list = gh.read(`${api}/environments?per_page=100`, [404], null);
  if (!list) {
    plan.notOffered.push(...Object.keys(wanted).map((name) => `environments.${name}`));
    return;
  }
  const live = new Map(list.environments.map((environment) => [environment.name, environment]));
  for (const name of live.keys()) {
    if (!Object.hasOwn(wanted, name)) plan.kept.push(`environment ${show(name)}`);
  }
  for (const [name, { branches }] of Object.entries(wanted)) {
    const route = `${api}/environments/${encodeURIComponent(name)}`;
    const now = live.get(name);
    const custom = Boolean(now?.deployment_branch_policy?.custom_branch_policies);
    const policies = custom
      ? gh.get(`${route}/deployment-branch-policies?per_page=100`).branch_policies.map((policy) => policy.name)
      : [];
    const more = (branches ?? []).filter((branch) => !policies.includes(branch));
    const restrict = branches !== undefined && !custom;
    const lines = [
      ...(now ? [] : [`environments.${name}: make it`]),
      ...(restrict ? [`environments.${name}: only named branches can deploy to it`] : []),
      ...more.map((branch) => `environments.${name}.branches: add ${show(branch)}`),
    ];
    step(lines, () => {
      if (!now || restrict) {
        const policy = { protected_branches: false, custom_branch_policies: true };
        gh.send("PUT", route, {
          ...protection(now),
          ...(restrict ? { deployment_branch_policy: policy } : {}),
        });
      }
      for (const branch of more) {
        gh.send("POST", `${route}/deployment-branch-policies`, { name: branch, type: "branch" });
      }
    });
    if (branches !== undefined) {
      for (const policy of policies) {
        if (!branches.includes(policy)) plan.kept.push(`environments.${name}.branches ${show(policy)}`);
      }
    }
  }
}

// The names of `required_checks` that the ruleset can take: those that it has, and those with a run that passed.
function readyChecks(gh, api, repo, checks, live, plan) {
  const fresh = checks.filter((name) => !live.includes(name));
  if (fresh.length === 0) return checks;
  // 404, 409 and 422: the branch has no commit yet.
  const route = `${api}/commits/${encodeURIComponent(repo.default_branch)}/check-runs?per_page=100`;
  const runs = gh.read(route, [404, 409, 422], { check_runs: [] }).check_runs;
  const passed = new Set(runs.filter((run) => run.conclusion === "success").map((run) => run.name));
  for (const name of fresh.filter((check) => !passed.has(check))) {
    plan.waiting.push(
      `ruleset.required_checks ${show(name)}: no run of this name has passed on the head of ${repo.default_branch}. ` +
        "Run apply again after one passes.",
    );
  }
  return checks.filter((name) => live.includes(name) || passed.has(name));
}

function ruleset(gh, api, repo, { ruleset: wanted }, plan, step) {
  const list = gh.read(`${api}/rulesets?includes_parents=false&per_page=100`, [], null);
  if (!list) {
    if (wanted) plan.notOffered.push(`ruleset ${show(wanted.name)}: this repository has no rulesets`);
    return;
  }
  for (const other of list.filter((item) => item.name !== wanted?.name)) plan.kept.push(`ruleset ${show(other.name)}`);
  if (!wanted) return;
  const summary = list.find((item) => item.name === wanted.name);
  const live = summary ? gh.get(`${api}/rulesets/${summary.id}`) : null;
  const rules = new Map((live?.rules ?? []).map((rule) => [rule.type, rule]));
  const lines = summary ? [] : [`ruleset ${show(wanted.name)}: make it for the default branch`];
  const named = ["deletion", "non_fast_forward", "pull_request", "required_status_checks"];
  for (const type of rules.keys()) {
    if (!named.includes(type)) plan.kept.push(`ruleset rule ${show(type)}`);
  }

  const enforcement = wanted.enforcement ?? live?.enforcement ?? "active";
  if (live && live.enforcement !== enforcement) lines.push(line("ruleset.enforcement", live.enforcement, enforcement));

  const include = live?.conditions?.ref_name?.include ?? [];
  const covered = include.includes(DEFAULT_BRANCH) || include.includes(`refs/heads/${repo.default_branch}`);
  if (live && !covered) lines.push("ruleset.conditions: add the default branch");

  const add = (type, on) => {
    if (on && !rules.has(type)) {
      rules.set(type, { type });
      lines.push(`ruleset.rules: add ${type}`);
    } else if (!on && rules.has(type)) plan.kept.push(`ruleset rule ${show(type)}`);
  };
  add("deletion", wanted.block_deletion);
  add("non_fast_forward", wanted.block_force_push);

  if (wanted.require_pull_request) {
    const now = rules.get("pull_request");
    const approvals = wanted.required_approvals ?? now?.parameters?.required_approving_review_count ?? 0;
    if (!now) lines.push(`ruleset.rules: add pull_request, with ${approvals} approvals`);
    else if (now.parameters.required_approving_review_count !== approvals) {
      lines.push(line("ruleset.required_approvals", now.parameters.required_approving_review_count, approvals));
    }
    rules.set("pull_request", {
      type: "pull_request",
      parameters: {
        dismiss_stale_reviews_on_push: false,
        require_code_owner_review: false,
        require_last_push_approval: false,
        required_review_thread_resolution: false,
        ...now?.parameters,
        required_approving_review_count: approvals,
      },
    });
  } else if (rules.has("pull_request")) plan.kept.push('ruleset rule "pull_request"');

  const checksRule = rules.get("required_status_checks");
  const checks = checksRule?.parameters.required_status_checks ?? [];
  const contexts = checks.map((check) => check.context);
  const ready = readyChecks(gh, api, repo, wanted.required_checks ?? [], contexts, plan);
  const more = ready.filter((name) => !contexts.includes(name));
  if (more.length > 0) {
    lines.push(...more.map((name) => `ruleset.required_checks: add ${show(name)}`));
    rules.set("required_status_checks", {
      type: "required_status_checks",
      parameters: {
        strict_required_status_checks_policy: false,
        ...checksRule?.parameters,
        required_status_checks: [...checks, ...more.map((context) => ({ context }))],
      },
    });
  }
  for (const name of contexts) {
    if (!(wanted.required_checks ?? []).includes(name)) plan.kept.push(`ruleset required check ${show(name)}`);
  }

  // GitHub leaves bypass_actors out of the answer to a sign-in that cannot change the ruleset.
  const actors = live?.bypass_actors ?? [];
  const isAdmin = (actor) => actor.actor_type === ADMIN_ROLE.actor_type && actor.actor_id === ADMIN_ROLE.actor_id;
  const bypass = [...actors];
  if (wanted.admin_bypass && !actors.some(isAdmin)) {
    bypass.push(ADMIN_ROLE);
    lines.push("ruleset.bypass: add the admin role");
  }
  for (const actor of actors.filter((item) => !(wanted.admin_bypass && isAdmin(item)))) {
    plan.kept.push(`ruleset bypass actor ${actor.actor_type} ${actor.actor_id}`);
  }

  step(lines, () => {
    const body = {
      name: wanted.name,
      target: live?.target ?? "branch",
      enforcement,
      conditions: {
        ref_name: {
          include: covered ? include : [...include, DEFAULT_BRANCH],
          exclude: live?.conditions?.ref_name?.exclude ?? [],
        },
      },
      rules: [...rules.values()],
      bypass_actors: bypass,
    };
    if (live) gh.send("PUT", `${api}/rulesets/${summary.id}`, body);
    else gh.send("POST", `${api}/rulesets`, body);
  });
}

// The names of secrets and variables that the workflows use and that no level of GitHub has. No value is read.
function names(gh, api, target, plan) {
  const used = readWorkflows(target.folder);
  plan.warnings.push(
    ...actionWarnings(used.uses, target.settings.actions ?? {}, target.github.split("/")[0]),
  );
  if (used.secrets.size === 0 && used.variables.size === 0) return;
  const list = (route, key) => {
    try {
      return gh.names(route, key);
    } catch (error) {
      // 404: the owner is not an organisation, or the environment is not there.
      if (error.status === 404 || error.notOffered) return [];
      throw error;
    }
  };
  const found = gh.read(`${api}/environments?per_page=100`, [404], { environments: [] }).environments;
  for (const [kind, map] of [
    ["secrets", used.secrets],
    ["variables", used.variables],
  ]) {
    if (map.size === 0) continue;
    const have = new Set([
      ...list(`${api}/actions/${kind}`, kind),
      ...list(`${api}/actions/organization-${kind}`, kind),
      ...found.flatMap(({ name }) => list(`${api}/environments/${encodeURIComponent(name)}/${kind}`, kind)),
    ]);
    for (const [name, files] of [...map].sort()) {
      // GitHub keeps each name in capitals.
      if (!have.has(name.toUpperCase())) {
        plan.missing.push(`${kind.slice(0, -1)} ${name}, used in ${[...files].join(", ")}`);
      }
    }
  }
}
