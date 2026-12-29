// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The guard of the pushes as a call. A cloud session with two repositories loads no hook and no deny rule, so the
// checks of the hook run there only when something asks for them.

import { join } from "node:path";
import { HERE } from "../repositories.mjs";

const GUARD = join(HERE, ".claude/hooks/guard-push.mjs");
const NEVER = ["git push --force origin claude/x", "npm test && git push origin main", "git rebase -i main", "git branch -D main"];

// Why the guard refuses a command line that runs in `cwd`, or null.
export async function guardRefusal(run, line, cwd, guard = GUARD) {
  const text = (await run(process.execPath, [guard], { input: JSON.stringify({ tool_input: { command: line }, cwd }) })).trim();
  const { permissionDecision, permissionDecisionReason } = text ? JSON.parse(text).hookSpecificOutput : {};
  return permissionDecision === "deny" ? permissionDecisionReason : null;
}

// Throws unless the guard is there and refuses what it must.
export async function proveGuard(run, guard = GUARD) {
  for (const line of NEVER) if (!(await guardRefusal(run, line, HERE, guard))) throw new Error(`the guard of the pushes let this pass: ${line}`);
}

// One push of one commit to one branch, with no force. The guard reads the same line first. The commit is not the checkout,
// so the check of the kit's pre-push hook would test other files: the hook scans for secrets alone, and CI tests the commit.
export async function pushCommit(run, path, commit, branch) {
  const args = ["-C", path, "push", "-q", "origin", `${commit}:refs/heads/${branch}`];
  const refusal = await guardRefusal(run, `git ${args.join(" ")}`, path);
  if (refusal) throw new Error(refusal);
  await run("git", args, { seconds: 60, env: { SKIP_PUSH_TESTS: "1" } });
}
