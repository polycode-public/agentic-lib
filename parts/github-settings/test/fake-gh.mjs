// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// A `gh` for the tests. It answers `gh api` from the file that FAKE_GH names, records each write in that file, and
// keeps what a write changes, so that a second run reads it back.

import { readFileSync, writeFileSync } from "node:fs";

const file = process.env.FAKE_GH;
const world = JSON.parse(readFileSync(file, "utf8"));
const args = process.argv.slice(2);
const save = () => writeFileSync(file, JSON.stringify(world));

if (args.includes("--jq")) {
  // The keepalive asks for lines, which the file holds ready.
  process.stdout.write(world.lines);
  save();
  process.exit(0);
}

const method = args.includes("--method") ? args[args.indexOf("--method") + 1] : "GET";
const route = args.find((arg) => arg.startsWith("repos/")).split("?")[0];
const input = args.includes("--input") ? JSON.parse(readFileSync(0, "utf8")) : undefined;
const path = route.replace(/^repos\/[^/]+\/[^/]+\/?/, "");

function fail(status, message) {
  save();
  process.stdout.write(JSON.stringify({ message, status: String(status) }));
  process.stderr.write(`gh: ${message} (HTTP ${status})`);
  process.exit(1);
}

function done(answer) {
  save();
  if (answer !== undefined) {
    process.stdout.write(JSON.stringify(args.includes("--slurp") ? [answer] : answer));
  }
  process.exit(0);
}

const key = `${method} ${path}`;
if (method !== "GET") world.writes.push(key);
if (world.fail[key]) fail(...world.fail[key]);

const environment = path.match(/^environments\/([^/]+)(\/.*)?$/);
const toggles = {
  "vulnerability-alerts": "alerts",
  "automated-security-fixes": "fixes",
  "private-vulnerability-reporting": "reports",
};
const rulesetAt = () => world.rulesets.findIndex((item) => item.id === Number(path.split("/")[1]));

if (method === "GET") {
  if (path === "") done(world.repo);
  if (path === "actions/permissions") done(world.permissions);
  if (path === "actions/permissions/selected-actions") {
    if (world.permissions.allowed_actions !== "selected") fail(409, "All actions and workflows are allowed");
    done(world.selected);
  }
  if (path === "actions/permissions/workflow") done(world.token);
  if (path === "vulnerability-alerts") {
    if (!world.alerts) fail(404, "Vulnerability alerts are disabled.");
    done();
  }
  if (path === "automated-security-fixes") done({ enabled: world.fixes });
  if (path === "private-vulnerability-reporting") done({ enabled: world.reports });
  if (path === "environments") done({ environments: world.environments });
  if (path === "rulesets") done(world.rulesets.map(({ id, name }) => ({ id, name })));
  if (path.startsWith("rulesets/")) done(world.rulesets[rulesetAt()]);
  if (path.endsWith("/check-runs")) done({ check_runs: world.runs });
  if (environment?.[2] === "/deployment-branch-policies") {
    done({ branch_policies: (world.policies[environment[1]] ?? []).map((name) => ({ name })) });
  }
  const names = path.match(/(secrets|variables)$/)?.[1];
  if (names) done({ [names]: (world.names[path] ?? []).map((name) => ({ name })) });
}
if (key === "PATCH ") {
  const { security_and_analysis: analysis, ...rest } = input;
  Object.assign(world.repo, rest);
  Object.assign(world.repo.security_and_analysis, analysis);
  done(world.repo);
}
if (/^actions\/workflows\/\d+\/enable$/.test(path)) done();
if (toggles[path]) {
  world[toggles[path]] = method === "PUT";
  done();
}
if (key === "PUT actions/permissions") {
  Object.assign(world.permissions, input);
  done();
}
if (key === "PUT actions/permissions/selected-actions") {
  world.selected = input;
  done();
}
if (key === "PUT actions/permissions/workflow") {
  Object.assign(world.token, input);
  done();
}
if (key === "POST rulesets") {
  world.rulesets.push({ id: 7, ...input });
  done();
}
if (method === "PUT" && path.startsWith("rulesets/")) {
  const index = rulesetAt();
  world.rulesets[index] = { id: world.rulesets[index].id, ...input };
  done();
}
if (method === "PUT" && environment) {
  let found = world.environments.find((item) => item.name === environment[1]);
  if (!found) world.environments.push((found = { name: environment[1] }));
  Object.assign(found, input);
  done();
}
if (method === "POST" && environment) {
  (world.policies[environment[1]] ??= []).push(input.name);
  done();
}
fail(500, `the fake has no answer for ${key}`);
