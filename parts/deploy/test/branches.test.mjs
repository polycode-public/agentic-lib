// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The stacks of a branch: their names, what the step with the keys refuses, and which ones the sweep removes.

import assert from "node:assert/strict";
import { cpSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { dueOf, problemsOfAssembly, stageOfBranch, sweep } from "../files/lib/deploy/branches.mjs";
import { makeRepository } from "./world.mjs";

const HOUR = 3600000;

test("a branch gives a stage that a stack name can hold, and two branches never the same one", () => {
  const branches = ["claude/new-form", "claude/new_form", "Claude/New-Form", "é", "a".repeat(200), "x; rm -rf /"];
  const stages = branches.map(stageOfBranch);
  assert.equal(new Set(stages).size, branches.length);
  for (const stage of stages) assert.match(stage, /^b-[a-z0-9-]{4,17}[a-z0-9]$/);
});

test("the sweep takes the stacks of this repository whose branch is gone or whose time is over, and no other", () => {
  const now = Date.now();
  const stack = (StackName, tags, hours, more = {}) => ({ StackName, StackId: `id-${StackName}`, StackStatus: "CREATE_COMPLETE", CreationTime: new Date(now - hours * HOUR).toISOString(), Tags: Object.entries({ repository: "owner/app", ...tags }).map(([Key, Value]) => ({ Key, Value })), ...more });
  const live = { stage: stageOfBranch("live") };
  const gone = { stage: stageOfBranch("gone") };
  const stacks = [
    stack("prod", {}, 999),
    stack("ci", { stage: "ci" }, 999),
    stack("young", live, 23),
    stack("old", live, 25),
    stack("renewed", live, 99, { LastUpdatedTime: new Date(now - HOUR).toISOString() }),
    stack("gone", gone, 1),
    stack("busy", gone, 1, { StackStatus: "DELETE_IN_PROGRESS" }),
    stack("nested", gone, 1, { ParentId: "x" }),
    stack("other", { ...gone, repository: "owner/other" }, 999),
  ];
  const due = dueOf(stacks, { repository: "owner/app", branches: ["main", "live"], hours: 24, now });
  assert.deepEqual(due.map(({ name, why }) => [name, why]), [["old", "its last deploy was 25 hours ago"], ["gone", "its branch is gone"]]);
});

test("the sweep removes a stack after the one that needs it, and says which one does not go", async () => {
  const gone = [];
  const emptied = [];
  const live = (stuck) => ({ remove: () => {}, removed: (id) => { if (stuck(id)) throw new Error("in use"); gone.push(id); } });
  await sweep(live((id) => id === "a" && !gone.includes("b")), [{ id: "a", name: "a", empty: async () => emptied.push("a") }, { id: "b", name: "b" }]);
  assert.deepEqual(gone, ["b", "a"]);
  assert.deepEqual(emptied, ["a", "a"]);
  await assert.rejects(sweep(live(() => true), [{ id: "c", name: "c" }]), /c did not go: in use/);
});

describe("the program", () => {
  test("deploys the templates of a branch, refuses each fault in them, and removes them when the branch is gone", async (t) => {
    const world = await makeRepository(t);
    world.commit("first");
    const branch = "claude/form";
    const stage = (await world.deploy(["stage-of", branch])).text.trim();
    assert.equal(stage, stageOfBranch(branch));
    const noKeys = { AWS_ACCESS_KEY_ID: "", AWS_SECRET_ACCESS_KEY: "" };
    const synth = await world.deploy(["synth", "--stage", stage], noKeys);
    assert.equal(synth.status, 0, synth.text);
    assert.deepEqual(synth.writes, []);

    const clean = join(world.root, "target/cdk.out");
    const names = { prefix: `app-${stage}`, repository: "owner/app", stage, account: "111122223333", region: "eu-west-2" };
    assert.deepEqual(problemsOfAssembly(clean, names, [names.region]), []);
    const stack = `app-${stage}-hello`;
    const assets = `${stack}.assets.json`;
    const first = (json) => Object.values(json.files)[0];
    for (const [file, fault, expected] of [
      ["manifest.json", (json) => (json.artifacts[stack].properties.stackName = "app-hello"), /app-hello: the name does not start with/],
      ["manifest.json", (json) => (json.artifacts[stack].environment = "aws://123456789012/eu-west-2"), /it goes to aws:\/\/123456789012/],
      ["manifest.json", (json) => delete json.artifacts[stack].properties.tags.stage, /tags by which the sweep/],
      ["manifest.json", (json) => (json.artifacts.inner = { type: "cdk:cloud-assembly" }), /nested set/],
      [assets, (json) => (json.dockerImages = { x: {} }), /an image/],
      [assets, (json) => (first(json).source = { executable: ["sh"] }), /a command of the branch/],
      [assets, (json) => (first(json).source.path = "../../.git"), /a path outside/],
    ]) {
      const folder = join(world.root, "target/fault");
      cpSync(clean, folder, { recursive: true, force: true });
      const json = JSON.parse(readFileSync(join(folder, file), "utf8"));
      fault(json);
      writeFileSync(join(folder, file), JSON.stringify(json));
      const { status, text, writes } = await world.deploy(["branch", folder, "--stage", stage]);
      assert.equal(status, 1);
      assert.match(text, expected);
      assert.deepEqual(writes, []);
    }
    // The CDK reads the list that the manifest names, also when it has another name.
    for (const [hidden, expected] of [["uploads.json", /uploads\.json: a command of the branch/], ["../uploads.json", /not in the folder/]]) {
      const folder = join(world.root, "target/hidden");
      cpSync(clean, folder, { recursive: true, force: true });
      const list = JSON.parse(readFileSync(join(folder, assets), "utf8"));
      first(list).source = { executable: ["sh"] };
      writeFileSync(join(folder, assets), JSON.stringify(list));
      renameSync(join(folder, assets), join(folder, hidden));
      const manifest = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"));
      manifest.artifacts[`${stack}.assets`].properties.file = hidden;
      writeFileSync(join(folder, "manifest.json"), JSON.stringify(manifest));
      const { status, text, writes } = await world.deploy(["branch", folder, "--stage", stage]);
      assert.equal(status, 1);
      assert.match(text, expected);
      assert.deepEqual(writes, []);
    }
    const onProd = await world.deploy(["branch", clean]);
    assert.match(onProd.text, /prod is no stage of a branch/);

    const done = await world.deploy(["branch", clean, "--stage", stage]);
    assert.equal(done.status, 0, done.text);
    assert.match(done.text, new RegExp(`${stack} Url: http`));
    assert.deepEqual(world.read().parameters, {}, "a branch has no last good version");

    world.set({ branches: ["main", branch] });
    assert.match((await world.deploy(["sweep"])).text, /no stack of a branch is due/);
    world.set({ branches: [] });
    const unread = await world.deploy(["sweep"]);
    assert.equal(unread.status, 1);
    assert.deepEqual(unread.writes, []);
    world.set({ branches: ["main"] });
    assert.deepEqual((await world.deploy(["sweep", "--dry-run"])).writes, []);
    const swept = await world.deploy(["sweep"]);
    assert.equal(swept.status, 0, swept.text);
    assert.deepEqual(world.read().stacks, []);
  });

  test("refuses a wrong use", async (t) => {
    const world = await makeRepository(t);
    world.commit("first");
    for (const words of [[], ["toString"], ["change", "x"], ["stage-of"], ["change", "--forse"]]) assert.equal((await world.deploy(words)).status, 2, words.join(" "));
  });
});
