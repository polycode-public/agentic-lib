// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What the Claude GitHub App can reach, from the installation and the audit log of an organisation. A function answers for gh.

import "./own-env.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readClaudeApp } from "../../lib/state/claude-app.mjs";

const at = (text) => Date.parse(`${text}Z`);
const INSTALLED = { repository_selection: "selected", suspended_at: null, created_at: "2026-10-01T00:00:00Z" };
const added = (time, ...names) => ({ at: at(time), names });
// `answers` holds what GitHub says: a value, or an error for a read that it refuses. `calls` keeps each path.
function gh(answers, calls = []) {
  return async (command, args) => {
    const path = args.find((word) => /^(orgs|repos)\//.test(word));
    calls.push(path);
    const [value] = [
      [/\/installations/, answers.installation],
      [/repositories_added/, answers.added ?? []],
      [/repositories_removed/, answers.removed ?? []],
      [/^repos\//, answers.made ?? "2026-09-01T00:00:00Z"],
    ].filter(([pattern]) => pattern.test(path)).map(([, answer]) => answer);
    if (value instanceof Error) throw value;
    return Array.isArray(value) ? value.map((one) => `${JSON.stringify(one)}\n`).join("") : typeof value === "string" ? `${value}\n` : value ? `${JSON.stringify(value)}\n` : "";
  };
}
const answers = async (github, ...list) => Object.values(await readClaudeApp(gh(github), list)).map(({ answer }) => answer);

test("the audit log says which repositories the app has, and a later removal counts", async () => {
  const github = { installation: INSTALLED, added: [added("2026-12-01T10:00:00", "org/shop", "org/barn"), added("2026-12-03T10:00:00", "Factory")], removed: [added("2026-12-02T10:00:00", "org/barn")] };
  const found = await readClaudeApp(gh(github), ["org/factory", "org/shop", "org/barn", "org/garden"]);
  assert.deepEqual(Object.values(found).map(({ answer }) => answer), ["has", "has", "lacks", "unknown"]);
  assert.match(found["org/shop"].why, /2026-12-01 10:00, by the audit log/);
  assert.deepEqual(await answers({ ...github, added: [...github.added, added("2026-12-04T10:00:00", "org/barn")] }, "org/barn"), ["has"]);
});

test("an app that has each repository of the organisation needs no entry, and the log is not read", async () => {
  const calls = [];
  const found = await readClaudeApp(gh({ installation: { ...INSTALLED, repository_selection: "all" }, added: new Error("HTTP 403") }, calls), ["org/shop"]);
  assert.equal(found["org/shop"].answer, "has");
  assert.deepEqual(calls.length, 1);
});

test("what cannot be read is unknown, and never an answer", async () => {
  const refused = new Error("gh: Not Found (HTTP 404)");
  assert.deepEqual(await answers({ installation: refused }, "person/shop"), ["unknown"]);
  assert.deepEqual(await answers({ installation: INSTALLED, added: refused }, "org/shop"), ["unknown"]);
  const given = [added("2026-12-01T10:00:00", "org/shop")];
  assert.deepEqual(await answers({ installation: INSTALLED, added: given, removed: refused }, "org/shop"), ["unknown"], "a removal could be there");
  assert.deepEqual(await answers({ installation: INSTALLED, added: given, removed: [{ at: at("2026-12-02T10:00:00"), names: null }] }, "org/shop"), ["unknown"]);
  assert.deepEqual(await answers({ installation: INSTALLED, added: given, made: refused }, "org/shop"), ["unknown"]);
});

test("an app that is not there has nothing, and an entry from before it, or of an earlier repository with the name, is no proof", async () => {
  const given = [added("2026-12-01T10:00:00", "org/shop")];
  assert.deepEqual(await answers({ installation: null, added: given }, "org/shop"), ["lacks"]);
  assert.deepEqual(await answers({ installation: { ...INSTALLED, suspended_at: "2026-12-05T00:00:00Z" }, added: given }, "org/shop"), ["lacks"]);
  assert.deepEqual(await answers({ installation: { ...INSTALLED, created_at: "2026-12-02T00:00:00Z" }, added: given }, "org/shop"), ["unknown"]);
  assert.deepEqual(await answers({ installation: INSTALLED, added: given, made: "2026-12-02T00:00:00Z" }, "org/shop"), ["unknown"]);
});

test("each owner is asked one time, and a name that is no repository goes to no command", async () => {
  const calls = [];
  await readClaudeApp(gh({ installation: new Error("no") }, calls), ["org/a", "other/b", "org/c"]);
  assert.deepEqual(calls, ["orgs/org/installations?per_page=100", "orgs/other/installations?per_page=100"]);
  await assert.rejects(readClaudeApp(gh({}), ["org/a?x=1"]), /not the name of a repository/);
});
