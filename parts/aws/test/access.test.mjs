// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The template that the part lays is the one that access/make.mjs makes now, from the roles of bin/aws-setup and the bootstrap
// of the CDK.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { hashOf, makeTemplate, PUBLISHED, TEMPLATE, textOf } from "../access/make.mjs";

test("the template and its hash are those of the roles and the bootstrap of today", () => {
  const text = textOf(makeTemplate());
  assert.ok(readFileSync(TEMPLATE, "utf8") === text, "the template is behind. Run node parts/aws/access/make.mjs, and publish the new one");
  const { sha256, templateUrl } = JSON.parse(readFileSync(PUBLISHED, "utf8"));
  assert.equal(sha256, hashOf(text));
  assert.ok(templateUrl === "" || templateUrl.includes(sha256), "the address of a version has its hash");
});

test("no question of the bootstrap is left open, and each of its roles has its name", () => {
  const { Resources, Parameters } = makeTemplate();
  // The role has one question of its own: whether the site is there.
  const text = JSON.stringify({ ...Resources, DeployRole: {} });
  assert.doesNotMatch(text, /Fn::If|AWS::NoValue/);
  const known = [...Object.keys(Parameters), ...Object.keys(Resources)];
  const used = [...text.matchAll(/\$\{(?!AWS::)([A-Za-z]+)[^}]*\}|"Ref":"(?!AWS::)([A-Za-z]+)"/g)].map(([, one, two]) => one ?? two);
  assert.deepEqual(used.filter((name) => !known.includes(name)), []);
  const roles = Object.values(Resources).filter(({ Type }) => Type === "AWS::IAM::Role").map(({ Properties }) => Properties.RoleName["Fn::Sub"]);
  for (const name of ["deploy", "file-publishing", "image-publishing", "lookup", "cfn-exec"]) assert.ok(roles.includes(`cdk-hnb659fds-${name}-role-\${AWS::AccountId}-\${AWS::Region}`), name);
});
