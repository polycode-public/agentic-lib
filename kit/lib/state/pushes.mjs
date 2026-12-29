// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Who put a commit on main. The name in a commit is text that its writer chose, and GitHub's own author of a commit
// comes from the email in that text. GitHub's record of pushes holds the account that signed in, so it decides.

import { MAIN } from "./tick.mjs";

const SPANS = ["day", "month", null];
const FIELDS = ".[] | {before, after, type: .activity_type, login: .actor.login, at: .timestamp}";

// Returns pushes(span), which reads the record of main once for each span: the last day, the last month, or all.
export function makePushes(run, github) {
  const read = new Map();
  return (span) => {
    if (!read.has(span)) {
      const path = `repos/${github}/activity?ref=refs/heads/main&per_page=100${span ? `&time_period=${span}` : ""}`;
      read.set(span, run("gh", ["api", path, "--paginate", "--jq", FIELDS], { seconds: 60 }).then((text) => text.split("\n").filter(Boolean).map((line) => JSON.parse(line))));
    }
    return read.get(span);
  };
}

// The push that brought `commit` to main: { login, type, at }. It throws when the record does not have it.
export async function pushOf(git, pushes, commit) {
  const after = (await git(["rev-list", "--ancestry-path", `${commit}..${MAIN}`])).split("\n").filter(Boolean);
  const holders = new Set([commit, ...after]);
  for (const span of SPANS) {
    const [first] = (await pushes(span)).filter((push) => holders.has(push.after)).sort((a, b) => a.at.localeCompare(b.at));
    // When the main before that push had the commit already, an older push brought it.
    if (first && !holders.has(first.before)) return first;
  }
  throw new Error("GitHub's record of pushes does not have it yet");
}

export const authorOf = async (run, github, commit) => (await run("gh", ["api", `repos/${github}/commits/${commit}`, "--jq", '.author.login // ""'])).trim() || null;

// Whether GitHub itself made the commit, as it does for its form of a new file. A cloud session cannot make such a
// commit: its proxy refuses the API that writes a file. The operator's own token can, on the laptop, by GraphQL.
export async function isFromForm(run, github, commit) {
  const text = await run("gh", ["api", `repos/${github}/commits/${commit}`, "--jq", "{committer: .committer.login, verified: .commit.verification.verified}"]);
  const { committer, verified } = JSON.parse(text);
  return committer === "web-flow" && verified === true;
}
