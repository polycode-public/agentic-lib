// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { newGitHub, newRepository, run, withGh, write } from "./world.mjs";

const SETTINGS = ".github/github-settings.jsonc";

function has(out, ...texts) {
  for (const text of texts) assert.ok(out.includes(text), `missing: ${text}\n${out}`);
}

// A repository that apply has already brought into line.
function inLine(root) {
  const gh = withGh(newGitHub());
  const { code, out } = run(root, gh, "apply", "--yes");
  assert.equal(code, 0, out);
  gh.change(() => {});
  return gh;
}

test("plan on a new repository prints each difference and writes nothing", () => {
  const gh = withGh(newGitHub());
  const { code, out } = run(newRepository(), gh, "plan");
  assert.equal(code, 1, out);
  has(out, "repository.delete_branch_on_merge: false -> true", 'actions.allowed_actions: "all" -> "selected"');
  has(out, "security.secret_scanning_push_protection: false -> true", 'ruleset "main": make it');
  has(out, 'ruleset.required_checks: add "test"', 'environments.prod.branches: add "main"');
  assert.deepEqual(gh.state().writes, []);
});

test("apply writes a new repository into line, and a second apply writes nothing", () => {
  const root = newRepository();
  const gh = withGh(newGitHub());
  const first = run(root, gh, "apply", "--yes");
  assert.equal(first.code, 0, first.out);
  const state = gh.state();
  assert.equal(state.repo.allow_rebase_merge, false);
  assert.equal(state.token.default_workflow_permissions, "read");
  assert.deepEqual(state.policies.prod, ["main"]);
  const rules = state.rulesets[0].rules.map((rule) => rule.type);
  assert.deepEqual(rules, ["deletion", "non_fast_forward", "pull_request", "required_status_checks"]);
  assert.equal(state.writes.at(-1), "POST rulesets");

  gh.change(() => {});
  const second = run(root, gh, "apply", "--yes");
  assert.equal(second.code, 0, second.out);
  has(second.out, "No difference to write.");
  assert.deepEqual(gh.state().writes, []);
});

test("apply asks for a yes, and writes nothing with no terminal to ask on", () => {
  const gh = withGh(newGitHub());
  const { code, out } = run(newRepository(), gh, "apply");
  assert.equal(code, 1, out);
  has(out, "run apply with --yes");
  assert.deepEqual(gh.state().writes, []);
});

test("what GitHub has and the file does not name stays, and is listed", () => {
  const root = newRepository();
  const gh = inLine(root);
  gh.change((state) => {
    state.selected.patterns_allowed.push("other/action@*");
    state.environments.push({ name: "github-pages" });
    state.policies.prod.push("release/*");
    const [ruleset] = state.rulesets;
    ruleset.rules.push({ type: "required_signatures" });
    ruleset.rules
      .find((rule) => rule.type === "required_status_checks")
      .parameters.required_status_checks.push({ context: "extra", integration_id: 1 });
    ruleset.bypass_actors.push({ actor_id: 9, actor_type: "Integration", bypass_mode: "always" });
    state.rulesets.push({ id: 8, name: "tags" });
  });
  const { code, out } = run(root, gh, "plan");
  assert.equal(code, 0, out);
  has(out, '"other/action@*"', '"github-pages"', '"release/*"', '"required_signatures"', '"extra"');
  has(out, "Integration 9", 'ruleset "tags"');

  // A change to the ruleset keeps what it had.
  gh.change((state) => {
    state.rulesets[0].rules = state.rulesets[0].rules.filter((rule) => rule.type !== "deletion");
  });
  assert.equal(run(root, gh, "apply", "--yes").code, 0);
  const [ruleset] = gh.state().rulesets;
  assert.ok(ruleset.rules.some((rule) => rule.type === "required_signatures"));
  assert.ok(ruleset.rules.some((rule) => rule.type === "deletion"));
  assert.equal(ruleset.bypass_actors.length, 2);
  const checks = ruleset.rules.find((rule) => rule.type === "required_status_checks").parameters;
  assert.deepEqual(checks.required_status_checks.at(-1), { context: "extra", integration_id: 1 });
});

test("a plan with no rulesets and no private reports is reported, and is not an error", () => {
  const github = newGitHub();
  github.repo.private = true;
  github.fail = {
    "GET rulesets": [403, "Upgrade to GitHub Pro or make this repository public to enable this feature."],
    "GET private-vulnerability-reporting": [404, "Not Found"],
    "PATCH ": [422, "Secret scanning is not available for this repository."],
    "PUT environments/prod": [422, "Please ensure the billing plan supports the branch policy."],
  };
  const root = newRepository();
  write(
    root,
    SETTINGS,
    `{
      "security": { "secret_scanning": true, "pay_in_a_private_repository": true, "private_vulnerability_reporting": true, "dependabot_alerts": true },
      "ruleset": { "name": "main", "block_deletion": true },
      "environments": { "prod": { "branches": ["main"] } }
    }`,
  );
  const gh = withGh(github);
  const { code, out } = run(root, gh, "apply", "--yes");
  assert.equal(code, 0, out);
  has(out, 'ruleset "main": this repository has no rulesets', "security.private_vulnerability_reporting");
  has(out, "not offered: security.secret_scanning", "not offered: environments.prod");
  has(out, "wrote: security.dependabot_alerts");
  assert.equal(gh.state().alerts, true);
});

test("a repository that becomes public has the private report form as a difference, until apply turns it on", () => {
  const github = newGitHub();
  github.repo.private = true;
  github.fail = { "GET private-vulnerability-reporting": [404, "Not Found"] };
  const root = newRepository();
  const gh = withGh(github);
  assert.doesNotMatch(run(root, gh, "plan").out, /private_vulnerability_reporting: false/);
  gh.change((now) => Object.assign(now, { repo: { ...now.repo, private: false }, fail: {} }));
  const { code, out } = run(root, gh, "plan");
  assert.equal(code, 1, out);
  has(out, "security.private_vulnerability_reporting: false -> true");
  assert.equal(run(root, gh, "apply", "--yes").code, 0);
  assert.equal(gh.state().reports, true);
  assert.doesNotMatch(run(root, gh, "plan").out, /private_vulnerability_reporting/);
});

test("what can cost money in a private repository is listed and not written, until the file accepts the cost", () => {
  const github = newGitHub();
  github.repo.private = true;
  const root = newRepository();
  const gh = withGh(github);
  const { code, out } = run(root, gh, "apply", "--yes");
  assert.equal(code, 0, out);
  assert.match(out, /Can cost money in a private repository[^]*security\.secret_scanning\n[^]*security\.secret_scanning_push_protection/);
  assert.equal(gh.state().repo.security_and_analysis.secret_scanning.status, "disabled");
  gh.change(() => {});
  has(run(root, gh, "apply", "--yes").out, "No difference to write.");

  write(root, SETTINGS, '{ "security": { "secret_scanning": true, "pay_in_a_private_repository": true } }');
  has(run(root, gh, "plan").out, "security.secret_scanning: false -> true");
});

test("an API error stops the run before the next write", () => {
  const github = newGitHub();
  github.fail = { "PUT actions/permissions": [500, "Server Error"] };
  const gh = withGh(github);
  const { code, out } = run(newRepository(), gh, "apply", "--yes");
  assert.equal(code, 2, out);
  has(out, "Nothing after it was written.", "Server Error (HTTP 500)");
  assert.equal(gh.state().writes.at(-1), "PUT actions/permissions");
  assert.deepEqual(gh.state().rulesets, []);
});

test("a read that fails stops the run with nothing written", () => {
  const github = newGitHub();
  github.fail = { "GET rulesets": [403, "Resource not accessible by personal access token"] };
  const gh = withGh(github);
  assert.equal(run(newRepository(), gh, "apply", "--yes").code, 2);
  assert.deepEqual(gh.state().writes, []);
});

test("a sign-in with no admin role is told so", () => {
  const github = newGitHub();
  github.repo.permissions = { admin: false };
  const { code, out } = run(newRepository(), withGh(github), "plan");
  assert.equal(code, 2, out);
  has(out, "no admin role");
});

test("a required check waits until a run of its name has passed", () => {
  const github = newGitHub();
  github.runs = [{ name: "test", conclusion: "failure" }];
  const root = newRepository();
  const gh = withGh(github);
  const { code, out } = run(root, gh, "apply", "--yes");
  assert.equal(code, 0, out);
  has(out, 'required_checks "test": no run', 'required_checks "secrets": no run');
  assert.ok(!gh.state().rulesets[0].rules.some((rule) => rule.type === "required_status_checks"));

  gh.change((state) => {
    state.runs = [{ name: "test", conclusion: "success" }];
  });
  has(run(root, gh, "apply", "--yes").out, 'wrote: ruleset.required_checks: add "test"');
});

test("the names that workflows use and GitHub does not have are listed, and the actions that the rules stop", () => {
  const github = newGitHub();
  github.environments = [{ name: "prod" }];
  github.names = { "actions/secrets": ["HELD"], "environments/prod/variables": ["ROLE"] };
  const root = newRepository();
  write(
    root,
    ".github/workflows/ship.yml",
    [
      "# secrets.IN_A_COMMENT",
      "  - run: test -f secrets.toml",
      "steps:",
      "  - uses: other/tool@v1",
      "  - uses: someone/shared/.github/workflows/a.yml@v1",
      "  - run: echo",
      "    env:",
      "      A: ${{ secrets.HELD }} ${{ secrets.ABSENT }} ${{ vars.ROLE }} ${{ secrets.GITHUB_TOKEN }}",
    ].join("\n"),
  );
  const { out } = run(root, withGh(github), "plan");
  has(out, "secret ABSENT, used in .github/workflows/ship.yml", "other/tool@v1, and no entry");
  has(out, "other/tool@v1, which is not pinned by commit");
  for (const name of ["HELD", "ROLE", "IN_A_COMMENT", "GITHUB_TOKEN", "a.yml@v1"]) {
    assert.ok(!out.includes(name), `${name}\n${out}`);
  }
});

test("--repo takes the file of that repository, or shares this one", () => {
  const root = newRepository(
    '[supervisor]\ngithub = "someone/app"\n\n[site]\nfolder = "site"\ngithub = "someone/site"\n',
  );
  const site = join(dirname(root), "site");
  const gh = withGh(newGitHub());
  has(run(root, gh, "plan", "--repo", "site").out, "site is not here. Clone someone/site there");

  write(site, "README.md", "site\n");
  has(run(root, gh, "plan", "--repo", "site").out, "someone/site, settings from", join("app", SETTINGS));

  write(site, SETTINGS, '{ "repository": { "allow_rebase_merge": false } }\n');
  has(run(root, gh, "plan", "--repo", "site").out, join("site", SETTINGS), "1 to change");
  has(run(root, gh, "plan", "--repo", "other").out, "has no table [other]");
});

test("a repository laid with no remote is read from the remote that it has now", () => {
  const root = newRepository('[supervisor]\ngithub = "local/app"\n');
  has(run(root, withGh(newGitHub()), "plan").out, "someone/app, settings from");
});

test("a wrong key in the file stops the run, and so does a missing file", () => {
  const root = newRepository();
  const gh = withGh(newGitHub());
  write(root, SETTINGS, '{ "repository": { "allow_squash": true } }\n');
  has(run(root, gh, "plan").out, "unknown keys: repository.allow_squash");
  rmSync(join(root, SETTINGS));
  assert.equal(run(root, gh, "plan").code, 2);
});
