// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The sign-in to AWS of each program: a laptop has the profile of repositories.toml, and a workflow has keys in its environment. A repository that
// a person set up with a browser alone has no aws_profile.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { namesOf, profileFor, signIn } from "../../infra/lib/names.mjs";
import { HERE } from "../../lib/repositories.mjs";
import { makeWorld } from "./aws-world.mjs";

const BROWSER = { folder: "app", github: "owner/app", aws_account: "111122223333", aws_region: "eu-west-2" };
const LAPTOP = { ...BROWSER, aws_profile: "sandbox" };
const KEYS = { AWS_ACCESS_KEY_ID: "a", AWS_SECRET_ACCESS_KEY: "b" };

test("a sign-in in the environment comes before the fact aws_profile, which is read when there is none", () => {
  for (const facts of [BROWSER, LAPTOP]) {
    const names = namesOf(facts, {});
    assert.deepEqual(signIn(names, KEYS), KEYS);
    assert.deepEqual(signIn(names, { ...KEYS, AWS_PROFILE: "" }), KEYS, "an empty name is an error for the AWS CLI");
    assert.deepEqual(signIn(names, { AWS_PROFILE: "mine" }), { AWS_PROFILE: "mine" });
    for (const name of ["AWS_WEB_IDENTITY_TOKEN_FILE", "AWS_CONTAINER_CREDENTIALS_FULL_URI", "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI"]) assert.equal(profileFor(names, { [name]: "x" }), "", name);
  }
  assert.deepEqual(signIn(namesOf(LAPTOP, {}), { A: "1" }), { A: "1", AWS_PROFILE: "sandbox" });
  assert.throws(() => signIn(namesOf(BROWSER, {}), {}), /repositories\.toml has no aws_profile in \[supervisor\]\. The skill aws-account says how to get it/);
});

test("with keys and a profile at the same time the keys win, because the AWS CLI and the CDK would each take another one", (t) => {
  for (const facts of [BROWSER, LAPTOP]) {
    for (const name of ["AWS_PROFILE", "AWS_DEFAULT_PROFILE"]) assert.deepEqual(signIn(namesOf(facts, {}), { ...KEYS, [name]: "gone" }), KEYS, name);
  }
  assert.deepEqual(signIn(namesOf(LAPTOP, {}), { AWS_DEFAULT_PROFILE: "other" }), { AWS_PROFILE: "sandbox" });
  assert.deepEqual(signIn(namesOf(BROWSER, {}), { AWS_ACCESS_KEY_ID: "a", AWS_PROFILE: "mine" }), { AWS_ACCESS_KEY_ID: "a", AWS_PROFILE: "mine" }, "half a pair is no sign-in");
  const ended = makeWorld({ profile: null, caller: null });
  t.after(ended.remove);
  assert.match(ended.run("aws-setup", "--dry-run", { ...KEYS, AWS_PROFILE: "gone" }).text, /the sign-in of the environment is not signed in/);
});

test("no program reads the fact in another way, and none copies the names, which would read each fact", () => {
  const files = ["lib", "infra", "bin"].flatMap((folder) => readdirSync(join(HERE, folder), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)));
  const wrong = files.filter((file) => !file.endsWith("infra/lib/names.mjs")).flatMap((file) => {
    const text = readFileSync(file, "utf8");
    return [/names\)?\.profile\b/, /liveOf\(\{|\{[^}]*\.\.\.names \}\) \{/, /\{[^}]*\bprofile\b[^}]*\} = namesOf/].filter((shape) => shape.test(text)).map((shape) => `${file}: ${shape}`);
  });
  assert.deepEqual(wrong, []);
});

test("the programs of bash take the keys of the environment, and say what to do with no sign-in at all", (t) => {
  const browser = makeWorld({ profile: null, provider: true, bootstrap: true });
  t.after(browser.remove);
  const setup = browser.run("aws-setup", "--dry-run", KEYS);
  assert.equal(setup.status, 0, setup.text);
  const without = browser.run("aws-setup", "--dry-run");
  assert.equal(without.status, 1);
  assert.match(without.text, /has no aws_profile in \[supervisor\]\. The skill aws-account/);
  assert.equal(browser.run("cdk", "synth", "--quiet").text.includes("aws_profile"), false, "the templates need no sign-in");

  const ended = makeWorld({ profile: null, caller: null });
  t.after(ended.remove);
  assert.match(ended.run("aws-setup", "--dry-run", KEYS).text, /the sign-in of the environment is not signed in\. Run: the command that gave/);
  const other = makeWorld({ profile: null, caller: "000000000000" });
  t.after(other.remove);
  assert.match(other.run("aws-setup", "--dry-run", KEYS).text, /the sign-in of the environment is account 000000000000/);
});

test("the facts print for a shell with no profile, when the environment has the keys", () => {
  const print = (facts, env) => spawnSync(process.execPath, ["--input-type=module", "-e", `import { namesOf, profileFor } from ${JSON.stringify(join(HERE, "infra/lib/names.mjs"))}; console.log(JSON.stringify(profileFor(namesOf(${JSON.stringify(facts)}))));`], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } });
  assert.equal(print(BROWSER, KEYS).stdout, '""\n');
  assert.equal(print(LAPTOP, {}).stdout, '"sandbox"\n');
});
