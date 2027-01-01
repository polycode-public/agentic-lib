---
name: clean
description: Find what the repositories of repositories.toml have left behind (merged branches, their worktrees, logs, test artefacts, build output) and what needs attention (inbox messages, board items, issues, failing workflows, pull requests, security alerts, unpushed work), remove or close what the operator agrees to, and return each repository to main. Invoke when the operator says "clean", "clean up" or "tidy the repo".
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# clean

Gather every category first, show them together, ask once, act once. Nothing is removed or
closed before the operator has answered, and nothing outside the agreed categories is touched.

## Scope

Each repository of `repositories.toml`: this one (`supervisor`), and each one beside it when there are any.
In a command, `<repository>` is its short name and `<owner/name>` its GitHub name. `<checkout>` is `.` for this one, and
`../<folder>` for one beside it, with its `folder` in that file. Every command names its repository: `git -C <checkout>`, `gh ... -R <owner/name>`, or
`bin/in <repository>` for its scripts and npm.

An archived repository (`archived = "yes"`) is read-only on GitHub. Its local leftovers can be removed. Its
issues, alerts, pull requests and runs are reported only.

A worktree is never the working directory for this skill. Run every loop under `bash` (the session shell is
zsh, which does not split an unquoted `$var` into words). Tee every piped output to a file in the session
scratchpad before a filter. Read each repository's own `CLAUDE.md` before acting in it.

## Part 1 — gather

Read, do not assume. Run all the gathers before showing anything. Categories 1 to 4 are leftovers
that can be removed. Categories 5 to 11 are items that need attention: some can be closed or
fixed by this skill, the rest are reported with the action that clears them.

**1. Merged branches, in every repository.** `git -C <checkout> fetch --prune origin` first. Local
branches are candidates for removal. Origin branches are listed for the operator to see, never
deleted by this skill and never given a delete command: remotes are the operator's.

```bash
bash -s <checkout> <<'EOF'
for ref in $(git -C "$1" for-each-ref --format='%(refname)' refs/heads refs/remotes/origin \
             | grep -v -E '^refs/(heads/main|remotes/origin/main|remotes/origin/HEAD)$'); do
  short=${ref#refs/heads/}; short=${short#refs/remotes/}
  ahead=$(git -C "$1" rev-list --count origin/main..$ref)
  if [ "$ahead" = 0 ]; then echo "$short merged"; else
    files=$(git -C "$1" diff --name-only origin/main...$ref)
    if [ -z "$files" ] || git -C "$1" diff --quiet origin/main $ref -- $files; then echo "$short content-on-main ($ahead commits)"; else echo "$short UNIQUE ($ahead commits)"; fi
  fi
done
EOF
```

`merged` and `content-on-main` (a squashed worktree branch whose every change already sits on
`main`) are candidates. `UNIQUE` never is; list it under "kept" with its commit count. A branch
with an open pull request is kept whatever the diff says
(`bin/state repositories` lists them). A bare `origin` or `origin/HEAD` is a
symbolic ref, never a branch.

**2. Worktrees of merged branches, in every repository.** `git -C <checkout> worktree list
--porcelain`; a worktree is a candidate when its branch is a candidate in category 1. Run
`git -C <worktree path> status --short` for each candidate first: one with uncommitted tracked changes is kept
and reported, because removal would lose that work. Untracked `node_modules` does not count.

**3. Logs and test artefacts.** Globs run under `bash` with `shopt -s nullglob`. At the root of each
repository and of each of its worktrees: `*.log`, `test-results/`, `playwright-report/`,
`.pytest_cache/`, and the same names under `target/`. Never a file that holds credentials or a lock of a
running program. List each file under `target/` that a document cites (Part 3, "Cited evidence").

**4. Build output and libraries.** `target/` (Maven), `cdk.out/` and `cdk*.out/`, `build/`, `node_modules/`
and `.venv/`, in each checkout and in each worktree that survives category 2. A library folder is followed
by its install command (`bin/in app npm ci`, or `bin/in site uv sync` for Python). Only what
`git -C <checkout> check-ignore <path>` accepts is a candidate. Show sizes with `du -sh`.
The `target/` of this repository is never a candidate: it holds the helpers and the state that the
plans, the handover file and the monitors name, and no build makes it again. `private/` is never a candidate.
List each file under `target/` that a document cites (Part 3, "Cited evidence").

**5. Unpushed and uncommitted work, in every repository.** Report only; this skill never commits,
pushes, stashes or discards another session's work.

```bash
git -C <checkout> status --short                       # uncommitted, untracked
git -C <checkout> log --oneline --branches --not --remotes   # commits on no remote
git -C <checkout> status -sb | head -1                 # main ahead of or behind origin
```

A local `main` that is only behind `origin/main`, with a clean tracked tree, is a candidate for a
fast-forward (Part 4). Any other item is reported with the session or branch that owns it.

**6. Inbox messages.** `~/.claude/inboxes/{{folder}}.md`, when this machine has it: every `[unread]` block. A block addressed
to this session is a candidate: act on it as `~/.claude/inboxes/README.md` says, then mark
it `[read]`. A block addressed to another session is listed under "kept"; it is that session's to mark.
A message whose content is no longer true gets a reply only when the recipient is blocked on the change.

**7. Board items in the other repositories,** when there are any. Every `NEXT.md` and `PLAN_*.md` of a product: the count of
open items (`- [ ]` entries, or the plan's open tasks) and their labels. Report only. This repository's own
`NEXT.md` is `/board`'s.

**8. GitHub issues needing attention, in every repository.**

```bash
bin/state issues
```

An open issue with the label `alarm` is a candidate to close when its cause is gone, with the evidence in
the closing comment. Every other open issue is listed with its age and labels, and
this skill never closes it.

**9. Failing workflows, in every repository.** The latest run of each workflow on each branch:

```bash
gh run list -R <owner/name> --limit 100 --json workflowName,headBranch,conclusion,databaseId,createdAt \
  --jq 'group_by(.workflowName+.headBranch)[]|max_by(.createdAt)|select(.conclusion=="failure" or .conclusion=="startup_failure")'
```

For each, read the failed step (`gh run view <id> -R <owner/name> --log-failed`, tee'd) and name the
cause in one line. A red on `main` is reported first. A red on a dependabot branch usually means
two grouped updates must land in order; say which PR lands first.

**10. Open pull requests, in every repository.** `bin/state repositories` gives the number and the branch of each, and
`bin/merge gates <n> --repo <repository>` whether it merges and which checks failed.
Report only. A merge goes through `/auto-merge` and nothing else.

**11. Security alerts, in every repository.**

```bash
gh api "repos/<owner/name>/dependabot/alerts?state=open&per_page=100"
gh api "repos/<owner/name>/code-scanning/alerts?state=open&per_page=100"
gh api "repos/<owner/name>/secret-scanning/alerts?state=open&per_page=100"
```

A 403 or 404 that says the feature is off for the repository is reported as "off", not as an
error. Each open alert is listed with its severity, package or rule, and path, and with the
`NEXT.md` task that carries it or "no task". An open secret-scanning alert is
reported first, whatever its age. Report only: a fix is a board task. An alert's detail goes to
`private/security/`, which git ignores, because a stranger can read a public repository.

## Part 2 — show and ask

One table per part: the leftovers (categories 1 to 4) and the attention items (5 to 11), one line
per category per repository, with the count, the size where it is known, and the names in full
(a branch, a worktree path, a file, an issue number, a run id, an alert number).
Empty categories are not shown and not asked about. Then one `AskUserQuestion` with
`multiSelect: true`, one option per category that this skill can act on (1 to 4, the inbox blocks
in 6, the issues to close in 8, the fast-forwards in 5), each option's description naming what it
removes or closes. The report-only items (7, 9, 10, 11, and the rest of 5 and 8) are not options;
they are listed with the action that clears them. No change before the answer.

## Part 3 — act, all agreed categories in one go

Run the agreed actions in category order and report each command's result.

- **Branches.** `git -C <checkout> branch -D <local…>`. Origin branches are listed only.
- **Worktrees.** `git -C <checkout> worktree remove --force --force <path>` for each (the doubled flag
  overrides locks), joined with `;`, then `git -C <checkout> worktree prune`.
- **Cited evidence.** Do this before you delete anything under `target/`. Here, run
  `grep -rn 'target/' NEXT.md PLAN_*.md WAVE_SET_*.md plans sessions private/sessions`. In each
  product, run it on its own `NEXT.md` and plans. Move each cited file that exists to
  `private/evidence/<task or plan>/`, and change its path in the document. A public document then
  names no path into `private/`: it says what the evidence showed.
- **Logs and artefacts.** `rm -f` the files and `rm -rf` the directories named in the table.
- **Build output.** `rm -rf` the directories named in the table, then the install command of each
  repository whose libraries went, in the foreground with a 600 s timeout.
- **Inbox blocks.** Act on each, then change its marker to `[read]`.
- **Issues.** the evidence first, `gh api repos/<owner/name>/issues/<n>/comments -f body="<the evidence>"`, then
  `gh api -X PATCH repos/<owner/name>/issues/<n> -f state=closed`.

`git -C <checkout> worktree remove` and `git -C <checkout> branch -D` can be denied to the session by
the permission settings. When a command is denied, print the whole remaining block for that category in a
fenced block prefixed with `!`, in full, and carry on with the next category; the operator runs the
block or leaves it, and nothing else waits on it.

## Part 4 — back to main, in each repository

"Ongoing work" in a repository means any of: uncommitted tracked changes in its main checkout
(untracked files ignored), a worktree kept in category 2 because it holds uncommitted work, a
local branch reported `UNIQUE` in category 1 with no pull request, or a commit in category 5 that
is on no remote. When none of these exists in a repository:

```bash
git -C <checkout> fetch --prune origin
git -C <checkout> checkout main
git -C <checkout> pull --ff-only origin main
```

When ongoing work exists, say what it is and leave that checkout where it is.

## Report

Fact first: what was removed or closed, per category and repository, with counts; then what was
kept and why (a `UNIQUE` branch, a dirty worktree, another session's inbox block);
then the report-only items with the action that clears each (a PR to land first, a failing run's
cause, an alert with no task); then any block handed to the operator; then the branch and head of
each repository's checkout. Nothing else.
