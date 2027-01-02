// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import assert from "node:assert/strict";
import { test } from "node:test";
import { configFaults, ignoreFaults } from "../files/lib/secrets/allowed.mjs";
import { namesIn, optionalIn, passedOnIn } from "../files/lib/secrets/workflows.mjs";
import { newWorld, table } from "./world.mjs";

const names = (text) => [...namesIn(text).names].sort();

test("the names that a workflow reads are found in each form", () => {
  const text = [
    "a: ${{ secrets.ONE }}",
    "b: ${{ secrets['two'] || secrets . THREE }}",
    "c: ${{",
    "  format('{0}', secrets.FOUR)",
    "}}",
    "# d: ${{ secrets.COMMENT }}",
    "e: ${{ secrets.GITHUB_TOKEN }} ${{ needs.x.outputs.secrets.FIVE }} secrets.SIX",
  ].join("\n");
  assert.deepEqual(names(text), ["FOUR", "ONE", "THREE", "TWO"]);
  assert.equal(namesIn(text).unnamed, false);
});

test("a workflow that passes secrets with no name is named", () => {
  for (const text of ["secrets: inherit", "a: ${{ toJSON(secrets) }}", "a: ${{ secrets[matrix.name] }}"]) assert.equal(namesIn(text).unnamed, true, text);
  assert.equal(namesIn("a: ${{ 'secrets' }}\nsecrets:\n  A: ${{ secrets.A }}").unnamed, false);
});

test("check names what is in the register and what is in the workflows, and only the second is a fault", (t) => {
  const world = newWorld(t);
  assert.equal(world.secrets("check").status, 0, world.secrets("check").out);
  world.write(".github/workflows/deploy.yml", "a: ${{ secrets.deploy_token }}\nb: ${{ secrets.LOST }}\n");
  world.write(".github/workflows/call.yaml", "a: ${{ secrets.LOST }}\nsecrets: inherit\n");
  world.write("secrets.toml", table("DEPLOY_TOKEN") + table("OLD") + table("app/key", { held: "parameter-store", where: "eu-west-2" }));
  const { status, out } = world.secrets("check");
  assert.equal(status, 1);
  assert.match(out, /^LOST: \.github\/workflows\/call\.yaml, \.github\/workflows\/deploy\.yml uses it, and it is not in secrets\.toml$/m);
  assert.match(out, /^note: OLD: in secrets\.toml, and no workflow uses it$/m);
  assert.match(out, /^note: \.github\/workflows\/call\.yaml: passes secrets with no name/m);
  assert.doesNotMatch(out, /DEPLOY_TOKEN|app\/key/);
  world.write("secrets.toml", table("DEPLOY_TOKEN") + table("LOST"));
  assert.equal(world.secrets("check").status, 0);
});

test("a secret that a workflow can do without is a note, until another workflow needs it", (t) => {
  const called = [
    "on:",
    "  workflow_call:",
    "    inputs:",
    "      address:",
    "        required: false",
    "    secrets:",
    "      USER_NAME:",
    "        required: false",
    "      USER_PASSWORD:",
    "        description: 'The password'",
    "        required: false",
    "      KEY:",
    "        required: true",
    "jobs:",
    "  x:",
    "    a: ${{ secrets.USER_NAME }} ${{ secrets.USER_PASSWORD }}",
    "",
  ].join("\n");
  assert.deepEqual([...optionalIn(called)], ["USER_NAME", "USER_PASSWORD"]);
  const world = newWorld(t);
  world.write(".github/workflows/behaviour.yml", called);
  const first = world.secrets("check");
  assert.equal(first.status, 0, first.out);
  assert.match(first.out, /^note: USER_PASSWORD: \.github\/workflows\/behaviour\.yml can use it/m);
  world.write(".github/workflows/deploy.yml", "a: ${{ secrets.USER_PASSWORD }}\n");
  const second = world.secrets("check");
  assert.equal(second.status, 1);
  assert.match(second.out, /^USER_PASSWORD: .*and it is not in secrets\.toml$/m);
});

test("a finding that the scan lets pass needs a reason", (t) => {
  assert.deepEqual(ignoreFaults("# The hash of a fixture.\na.txt:rule:1\nb.txt:rule:2\n"), []);
  assert.deepEqual(ignoreFaults("# The head of the file.\n\na.txt:rule:1\n#\nb.txt:rule:2\n"), [
    ".gitleaksignore:3: no reason. Write it as a comment on the line above",
    ".gitleaksignore:5: no reason. Write it as a comment on the line above",
  ]);
  const good = "[[allowlists]]\ndescription = \"An example\"\npaths = ['''a''']\n";
  assert.deepEqual(configFaults(`[extend]\nuseDefault = true\n${good}`), []);
  assert.deepEqual(configFaults(`${good}[[rules.allowlists]]\npaths = ["b"]\n[allowlist]\ndescription = ""\n`), [
    ".gitleaks.toml:4: an allowlist with no reason. Write it as its description",
    ".gitleaks.toml:6: an allowlist with no reason. Write it as its description",
  ]);
  const world = newWorld(t);
  world.write(".gitleaksignore", "a.txt:rule:1\n");
  assert.equal(world.secrets("check").status, 1);
});

test("a secret that only goes to a workflow of another repository is a note, until a step here needs it", (t) => {
  const call = (uses) => ["jobs:", "  deliver:", "    if: github.event_name == 'push'", `    uses: ${uses}`, "    with:", "      type: tend", "    secrets:", "      # The key of the service.", "      API_KEY: ${{ secrets.API_KEY }}", "", "      ROLE: ${{ secrets.ROLE }}", "  other:", "    runs-on: ubuntu-latest", "    steps:", "      - run: x", "        env:", "          ROLE: ${{ secrets.ROLE }}", "          TOKEN: ${{ secrets.TOKEN }}", ""].join("\n");
  assert.deepEqual([...passedOnIn(call("other/tool/.github/workflows/run.yml@v9"))], ["API_KEY"]);
  // The file of this repository is here, and says itself what it needs.
  assert.deepEqual([...passedOnIn(call("./.github/workflows/run.yml"))], []);
  const world = newWorld(t);
  world.write(".github/workflows/on-push.yml", call("other/tool/.github/workflows/run.yml@v9"));
  const { status, out } = world.secrets("check");
  assert.equal(status, 1);
  assert.match(out, /^note: API_KEY: \.github\/workflows\/on-push\.yml can use it/m);
  assert.match(out, /^ROLE: .*and it is not in secrets\.toml$/m);
  assert.match(out, /^TOKEN: .*and it is not in secrets\.toml$/m);
  world.write(".github/workflows/on-push.yml", call("other/tool/.github/workflows/run.yml@v9").split("  other:")[0]);
  assert.equal(world.secrets("check").status, 0);
});
