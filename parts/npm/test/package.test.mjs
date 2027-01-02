// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

import assert from "node:assert/strict";
import { test } from "node:test";
import { faultsOf, githubOf, npmFault } from "../files/lib/npm-release/package.mjs";
import { provenanceFaults } from "../files/lib/npm-release/registry.mjs";
import { placeholderFiles, setupSteps } from "../files/lib/npm-release/setup.mjs";
import { audit, COMMIT, manifest, REPOSITORY } from "./world.mjs";

const run = { tag: "v1.2.3", repository: REPOSITORY };
const faults = (more, lockVersion = "1.2.3") => faultsOf({ manifest: manifest(more), lockVersion }, run);

test("a package whose tag, lock file and repository agree has no fault", () => {
  assert.deepEqual(faults(), []);
  assert.deepEqual(faultsOf({ manifest: manifest() }, run), []);
});

test("each fault of package.json stops the release with its cause", () => {
  const cases = [
    [{ version: "1.2.4" }, /the tag must be v1\.2\.4/, "1.2.4"],
    [{}, /package-lock\.json has the version 1\.2\.2/, "1.2.2"],
    [{ private: true }, /private: true/],
    [{ repository: undefined }, /needs repository\.url/],
    [{ repository: "https://gitlab.example/owner/app" }, /needs repository\.url/],
    [{ repository: "github:Owner/app" }, /is Owner\/app, and the run is of owner\/app/],
    [{ publishConfig: { provenance: false } }, /provenance is false/],
    [{ publishConfig: { access: "restricted" } }, /restricted/],
  ];
  for (const [more, cause, lockVersion] of cases) {
    const found = faults(more, lockVersion);
    assert.equal(found.length, 1, found.join("\n"));
    assert.match(found[0], cause);
  }
  assert.match(faultsOf({ manifest: manifest({ version: "1.2.3-beta.1" }) }, { tag: "v1.2.3-beta.1" })[0], /the form N\.N\.N/);
});

test("the repository is read from each form that npm accepts", () => {
  for (const url of ["git+https://github.com/owner/app.git", "https://github.com/owner/app", "git@github.com:owner/app.git", "ssh://git@github.com/owner/app.git", "github:owner/app", "owner/app"]) assert.equal(githubOf({ url }), "owner/app", url);
  assert.equal(githubOf("https://example.com/github.com/owner/app"), undefined);
  assert.equal(githubOf(undefined), undefined);
});

test("an npm that cannot sign in by OIDC or cannot show the provenance is refused, and 11.12.0 is not", () => {
  for (const old of ["10.9.4", "11.4.9", "11.5.1", "11.11.0"]) assert.match(npmFault(old) ?? "", /11\.12\.0 or later/);
  for (const right of ["11.12.0", "11.12.1", "11.21.3", "12.0.0"]) assert.equal(npmFault(right), undefined);
});

const wanted = { name: "@owner/app", version: "1.2.3", repository: REPOSITORY, tag: "v1.2.3", commit: COMMIT };

test("the provenance of this repository, tag and commit passes", () => {
  assert.deepEqual(provenanceFaults(audit(), wanted), []);
});

test("a provenance of another repository, tag or commit fails with both values", () => {
  for (const [other, cause] of [[{ repository: "other/app" }, /has the repository https:\/\/github\.com\/other\/app/], [{ ref: "refs/heads/main" }, /has the ref refs\/heads\/main/], [{ commit: "d".repeat(40) }, /has the commit d{40}/]]) {
    const found = provenanceFaults(audit(other), wanted);
    assert.equal(found.length, 1);
    assert.match(found[0], cause);
  }
});

test("an absent provenance is not a pass, and a signature that npm refuses is a fault", () => {
  assert.equal(provenanceFaults({ invalid: [], missing: [], verified: [] }, wanted), undefined);
  assert.equal(provenanceFaults(audit({ version: "1.2.2" }), wanted), undefined);
  const invalid = [{ name: "@owner/app", version: "1.2.3", code: "EATTESTATIONVERIFY" }];
  assert.match(provenanceFaults({ ...audit(), invalid }, wanted)[0], /EATTESTATIONVERIFY/);
});

test("the setup names the package, the repository and the workflow, and keeps no token", () => {
  const steps = setupSteps({ name: "@owner/app", version: "1.2.3", repository: REPOSITORY, workflow: "npm-release.yml", folder: "./target/npm-placeholder" });
  const at = (text) => steps.findIndex((step) => step.includes(text));
  assert.ok(at("npm@12 trust github @owner/app --file npm-release.yml --repo owner/app --env npm --allow-publish") > at("npm@12 publish ./target/npm-placeholder"));
  // The environment, its rule and the look at both come before the trust that names it.
  const before = ["gh api -X PUT repos/owner/app/environments/npm ", "deployment-branch-policies -f \"name=v*\" -f type=tag", "bin/npm-release environment", "trust github"].map(at);
  assert.ok(before[0] >= 0 && before.every((step, index) => index === 0 || step > before[index - 1]), before.join());
  assert.match(steps[at("disallow tokens")], /workflow npm-release\.yml, environment npm, /);
  assert.ok(at("npm@12 logout") > at("trust github"));
  assert.match(steps[at("disallow tokens")], /https:\/\/www\.npmjs\.com\/package\/@owner\/app\/access/);
  assert.match(steps.at(-1), /git fetch origin main && git tag v1\.2\.3 origin\/main && git push origin v1\.2\.3/);
  assert.equal(setupSteps({ name: "app", version: "1.2.3", repository: REPOSITORY, workflow: "x.yml", folder: "." }).some((step) => step.includes("scope")), false);
});

test("the placeholder holds the name and no code", () => {
  const files = placeholderFiles(manifest());
  assert.deepEqual(Object.keys(files), ["package.json", "README.md"]);
  const { name, version, bin, repository } = JSON.parse(files["package.json"]);
  assert.deepEqual({ name, version, bin, repository }, { name: "@owner/app", version: "0.0.0", bin: undefined, repository: manifest().repository });
});
