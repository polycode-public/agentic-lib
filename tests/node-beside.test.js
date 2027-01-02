// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// A machine of claude.ai has an older Node.js first on PATH, and the one that the command needs in /opt/node<major>.

import { spawnSync } from "child_process";
import { chmodSync, cpSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { afterAll, describe, expect, it } from "vitest";
import { newFolder, removeFolders, ROOT } from "./kit-world.js";

afterAll(removeFolders);

describe("a Node.js that is too old", () => {
  // No machine of a test has a Node.js 999.
  const folder = newFolder("node-");
  cpSync(join(ROOT, "bin"), join(folder, "bin"), { recursive: true });
  cpSync(join(ROOT, "src/refusal.mjs"), join(folder, "src/refusal.mjs"));
  writeFileSync(join(folder, "package.json"), JSON.stringify({ type: "module", engines: { node: ">=999.0.0" } }));
  const file = join(folder, "bin/agentic-lib.js");
  const text = readFileSync(file, "utf8");
  writeFileSync(file, text.replace("`/opt/node$", `\`${folder}/node$`));
  const run = (...args) => spawnSync(process.execPath, [file, ...args], { encoding: "utf8" });

  it("stops, and says what it needs, when no other is there", () => {
    expect(text).toContain("`/opt/node$");
    const { status, stderr } = run("check");
    expect([status, stderr]).toEqual([1, expect.stringMatching(/needs Node\.js 999\.0\.0 or later/)]);
  });

  it("gives the command to the later one beside it, with its words, its end and its PATH, and never two times", () => {
    const beside = join(folder, "node999/bin");
    mkdirSync(beside, { recursive: true });
    const script = (body) => {
      writeFileSync(join(beside, "node"), `#!/bin/sh\n${body}\n`);
      chmodSync(join(beside, "node"), 0o755);
    };
    script('echo "$PATH" | cut -d: -f1; shift; echo "$@"; exit 3');
    const { status, stdout } = run("update", "--target", "a b");
    expect([status, stdout]).toEqual([3, `${beside}\nupdate --target a b\n`]);
    script(`exec "${process.execPath}" "$@"`);
    expect(run("check").stderr).toMatch(/needs Node\.js 999/);
  });
});
