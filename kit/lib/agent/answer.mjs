// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What a model leaves, as data: its answer and its patch. The job that runs it has the key and no right to write. A job with no model
// puts the two on GitHub, by patch.mjs.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Text of a system, of a model or of a stranger, as text and nothing else: no mention, no link, no end of the block.
export const asData = (text, most = 600) =>
  String(text)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ")
    .replaceAll("`", "'")
    .replaceAll("<!--", "< !--")
    .slice(0, most);

// In a block, so that no link, no picture and no "Fixes #1" of it acts.
export const asBlock = (text, most = 6000) => `\`\`\`text\n${asData(text, most).replaceAll("@", "@\u200b")}\n\`\`\``;

export const git = (root, ...words) => execFileSync("git", ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...words], { cwd: root, encoding: "utf8", maxBuffer: 2 ** 26 });


// The JSON that `claude -p --output-format json` printed. Empty when it broke off.
export function readResult(file) {
  try {
    return (existsSync(file) && JSON.parse(readFileSync(file, "utf8"))) || {};
  } catch {
    return {};
  }
}

// { answer, patch }, with no secret in them. `root` is the copy from before the model, and `tree` is the folder that the model worked
// in. Nothing of that folder runs here, and its .git is not read, because a filter of its configuration is a command.
export function readWork({ root, tree, result, secrets }) {
  const inTree = (...words) => git(tree, `--git-dir=${join(root, ".git")}`, `--work-tree=${tree}`, ...words);
  inTree("add", "--intent-to-add", "--all");
  const patch = inTree("diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--ignore-submodules=all");
  const said = typeof result.result === "string" ? result.result.trim() : "";
  // An error of the API comes as a result too, with is_error.
  const answer = said && !result.is_error ? said : `The agent gave no answer (${asData(said || (result.subtype ?? "it broke off"), 300)}).`;
  if (secrets.some((secret) => secret && (answer + patch).includes(secret))) throw new Error("the answer holds the key, so nothing of it is kept. Replace the key");
  return { answer, patch };
}
