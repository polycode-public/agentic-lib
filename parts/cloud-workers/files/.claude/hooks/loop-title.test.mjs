// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

import "../../test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { HERE, readRepositories } from "../../lib/repositories.mjs";
import { isOurs, titleFor } from "./loop-title.mjs";

const workspace = mkdtempSync(join(tmpdir(), "loop-title-"));
after(() => rmSync(workspace, { recursive: true, force: true }));

function repository(name, files) {
  const root = join(workspace, name);
  mkdirSync(root);
  for (const [file, text] of Object.entries(files)) writeFileSync(join(root, file), text);
  return root;
}
const waves = (...repositories) => `## Waves\n\n${repositories.map((name) => `### ${name}\n\n**W1. A**\n`).join("\n")}`;

const root = repository("several", {
  "repositories.toml": '[supervisor]\nfolder = "factory-home"\n\n[app]\nfolder = "app-folder"\n\n[site]\nfolder = "site-folder"\n',
  "NEXT.md": "## Roadmaps\n\n**Default roadmap**: launch.\n",
  "PLAN_APP_ONE.md": "# PLAN: one\n\n**Roadmap**: growth.\n",
  "PLAN_SITE.md": "# PLAN: site\n\n**Roadmap**: site-folder.\n",
  "WAVE_SET_AVON.md": `# WAVE SET: avon\n\nTasks of \`PLAN_OLD.md\` and \`PLAN_APP_ONE.md\`.\n\n${waves("app", "site")}`,
  "WAVE_SET_CLYDE.md": `# WAVE SET: clyde\n\n\`PLAN_SITE.md\`\n\n${waves("site")}`,
});
const alone = repository("alone", {
  "repositories.toml": '[supervisor]\nfolder = "shop"\n',
  "PLAN_SHOP.md": "# PLAN: shop\n",
  "WAVE_SET_AVON.md": `# WAVE SET: avon\n\n\`PLAN_SHOP.md\`\n\n${waves("supervisor")}`,
  "WAVE_SET_TAMAR.md": "# WAVE SET: tamar\n",
});

test("a wave set gives its name, its roadmap and its first repository", () => {
  assert.equal(titleFor("/collab-loop avon", root), "avon · growth · app-folder");
});

test("a roadmap with the name of its repository stands one time", () => {
  assert.equal(titleFor("/collab-loop clyde", root), "clyde · site-folder");
});

test("with no wave set, the title is the default roadmap and this repository", () => {
  assert.equal(titleFor("/collab-loop", root), "launch · factory-home");
});

test("a repository that stands alone, with no roadmap and no board, has its own name in the title", () => {
  assert.deepEqual(["/collab-loop avon", "/collab-loop tamar", "/collab-loop"].map((prompt) => titleFor(prompt, alone)), ["avon · shop", "tamar · shop", "shop"]);
});

test("a board with a fault costs the roadmap alone", () => {
  const broken = repository("broken", { "repositories.toml": '[supervisor]\nfolder = "shop"\n', "NEXT.md": "**Default roadmap**: launch.\n\n## In flight\n\n- [ ] a row with no label\n" });
  assert.equal(titleFor("/collab-loop", broken), "shop");
});

test("another prompt, a set with no plan and a mention of the command give no title", () => {
  for (const prompt of ["/board", "/collab-loop brent", "change the /collab-loop skill", "run /collab-loop avon", "/collab-loop ../avon"]) assert.equal(titleFor(prompt, root), null, prompt);
});

test("a title of a person stays, and each title that the hook gives is replaced", () => {
  for (const title of [undefined, "", "avon · growth · app-folder", "clyde · site-folder", "launch · factory-home", "factory-home"]) assert.equal(isOurs(title, root), true, title);
  for (const title of ["my own name", "app-folder", "release · monday", "a · b · c · app-folder"]) assert.equal(isOurs(title, root), false, title);
});

const HOOK = join(import.meta.dirname, "loop-title.mjs");
const run = (input, file = HOOK) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [file], { input, encoding: "utf8" });
  assert.deepEqual([status, stderr], [0, ""]);
  return stdout;
};
const { folder } = readRepositories(join(HERE, "repositories.toml")).supervisor;

test("the hook prints the field that renames the session, also by a symbolic link", () => {
  const link = join(workspace, "hook.mjs");
  symlinkSync(HOOK, link);
  for (const file of [HOOK, link]) {
    const { hookEventName, sessionTitle } = JSON.parse(run(JSON.stringify({ prompt: "/collab-loop", session_title: `old · ${folder}` }), file)).hookSpecificOutput;
    assert.deepEqual([hookEventName, sessionTitle.split(" · ").at(-1)], ["UserPromptSubmit", folder]);
  }
});

test("the hook prints nothing for another prompt, the title of a person and a wrong input", () => {
  for (const input of [JSON.stringify({ prompt: "hello" }), JSON.stringify({ prompt: "/collab-loop", session_title: "my own name" }), "no json", ""]) assert.equal(run(input), "", input);
});
