// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Puts the patch of a model in a draft pull request, in a job with no model. Nothing of the patch runs there.

import { asData, git } from "./answer.mjs";

// What a patch may not change: what GitHub, git or Claude Code runs, and the rights in AWS.
// A laptop can take .GitHub and .github as one folder, and Claude Code and git read some names in each folder.
export const CLOSED = /^(\.github|\.githooks|\.agentic-lib|infra\/iam)(\/|$)|(^|\/)(\.git|\.claude|\.mcp\.json|CLAUDE(\.local)?\.md|\.gitmodules|\.gitattributes)(\/|$)/i;
const LINKS = ["120000", "160000"];
const MOST_LINES = 500;

const isClosed = (name, closed) => CLOSED.test(name) || closed.test(name);

// The problems of a patch. An empty list lets it become a pull request.
export function problemsOf(patch, { most = MOST_LINES, closed = CLOSED } = {}) {
  const files = [...patch.matchAll(/^diff --git (.*)$/gm)].map(([, names]) => names);
  const problems = files.flatMap((names) => {
    const both = names.match(/^a\/(\S+) b\/(\S+)$/);
    if (!both) return [`a name that is not plain: ${names}`];
    return both.slice(1).some((name) => isClosed(name, closed) || name.split("/").includes("..")) ? [`a change of ${both[2]}`] : [];
  });
  if (/^(?:(?:new file|deleted file|old|new) mode|index [0-9a-f]+\.\.[0-9a-f]+) (120000|160000)$/m.test(patch)) problems.push("a link");
  // git writes no content of such a file, so the patch cannot be applied.
  if (/^Binary files .* differ$/m.test(patch)) problems.push("a file that is no text");
  const lines = patch.split("\n").filter((line) => /^[+-](?![+-]{2})/.test(line)).length;
  if (lines > most) problems.push(`${lines} lines, and ${most} is the most`);
  return [...new Set(problems)];
}

// The same of what git made of the patch, whatever the patch says of its names. A rename is a deletion and a new file here.
function stagedProblems(root, closed) {
  const parts = git(root, "diff", "--cached", "--raw", "-z", "--no-renames").split("\0");
  const problems = [];
  for (let index = 0; index + 1 < parts.length; index += 2) {
    const [modes, name] = [parts[index].slice(1).split(" ", 2), parts[index + 1]];
    if (isClosed(name, closed)) problems.push(`a change of ${name}`);
    if (modes.some((mode) => LINKS.includes(mode))) problems.push("a link");
  }
  return [...new Set(problems)];
}

const BOT = ["-c", "user.name=github-actions[bot]", "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com"];

// Applies the patch, pushes it as `branch` and opens the draft. Gives { notes, url }: what to say of it, with no `url` when there is no
// pull request. `about` is the first sentence of its text, and the answer of the model comes after the warning. `limits` is what problemsOf() takes, for a part that closes more files.
export function proposeDraft(gh, { repository, root, file, patch, branch, message, title, about, answer, limits = {} }) {
  if (!patch) return { notes: [] };
  const problems = problemsOf(patch, limits);
  if (problems.length === 0) {
    git(root, "apply", "--index", file);
    problems.push(...stagedProblems(root, limits.closed ?? CLOSED));
  }
  if (problems.length > 0) return { notes: [`Its change was left out: \`${problems.map((text) => asData(text, 200)).join("; ")}\`.`] };
  git(root, "switch", "--create", branch);
  git(root, ...BOT, "commit", "--quiet", "--message", message);
  git(root, "push", "origin", branch);
  try {
    const pull = gh.send("POST", `repos/${repository}/pulls`, { draft: true, title, head: branch, base: "main", body: `${about}. An agent proposes this change, and nobody has read it yet. GitHub starts no check for a pull request of a workflow: close it and open it again to start them.\n\n${answer}` });
    return { notes: [`It proposes a change: ${pull.html_url}`], url: pull.html_url };
  } catch (error) {
    return { notes: [`Its change is on the branch \`${branch}\`. GitHub did not open the pull request: ${asData(error.message, 200)}`] };
  }
}
