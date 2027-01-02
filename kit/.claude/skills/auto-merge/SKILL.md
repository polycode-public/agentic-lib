---
name: auto-merge
description: Catalogue worktrees, branches, uncommitted work, PRs and review threads; render the state; merge every PR that is ready; then hand over to /watch. Invoke when the operator says "auto-merge", "merge what's ready", or asks for the merge state of the repository.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# auto-merge

Gather the whole picture, show it, merge only what is unambiguously ready, and hand the result to
`/watch`.

**This skill is the only path by which Claude merges a pull request.** Never run
`bin/merge merge <n> --repo <repository>` anywhere else, however green the checks look, because a
merge is the one action in a repository that a later commit cannot undo. Nothing merges here that
has not passed all of them. The skill never pushes to `main` directly, never deletes an origin
branch, and never rewrites history.

That also means a gate you cannot satisfy is a stop, not an obstacle to route around. If a PR is
ready in every way except one the skill cannot check, say so and leave it to the operator rather
than merging it by hand outside the skill.

**The gates of GitHub have one master**, `lib/state/merge.mjs`, and `bin/merge` reads them by REST. So this skill is the same on the
laptop and in a cloud session, where GraphQL gets a 403. When the part `tick` is added, a tick in the
cloud merges a wave set by `bin/lane merge <set> <repository>` alone, which reads the same gates and the approval of the set.

## The repository

One run acts on one repository, `<repository>`, a short name of `repositories.toml`: `/auto-merge app`.
With no name, run Parts 1 to 7 for each repository of that file that has an open pull request. Each
repository gets its own tables, and the first line of its output names it. A repository that stands alone is the one run,
with no name.

An archived repository (`archived = "yes"`) takes no merge. GitHub holds it read-only. Report its open pull
requests and stop there.

**Every command names its repository.** The session starts at the root of this repository, where a bare
command of git or gh answers for this one with no error. `none` counts only from a command that names
the repository. In each command below, `<checkout>` is `.` when `<repository>` is this one (`supervisor`), and
`../<folder>` for one beside it. `<folder>` and `<owner/name>` are its `folder` and its `github` in
`repositories.toml`. `bin/merge` takes the short name: `--repo <repository>`, and none for this one.

The gates are the same in each repository. The required checks on `main` differ:
`gh api repos/<owner/name>/rules/branches/main` lists them, and a missing one blocks. With none listed,
Part 4 is the check.

## Dry-run mode

`/auto-merge-dry-run` runs this skill with every mutating step suppressed. In dry-run:

- no merge, no commit, no push, no rebase, no branch deletion, no worktree removal
- no write to any file tracked in source control in any repository, including the `NEXT.md` of this one
- no PR comment, no review, no label, no issue change
- `/watch` is not invoked

Everything else is identical: the same gathering, the same tables, the same verdicts. Where the live
run would act, print the exact command it would have run, in a fenced block prefixed with `!`, and
mark the row **would merge** rather than **merged**. Say in the first line of the output that this is
a dry run, and of which repository, because the tables are otherwise indistinguishable.

## Part 1 — gather

Read, do not assume.

```bash
git -C <checkout> fetch --prune origin
git -C <checkout> worktree list
git -C <checkout> branch -vv
git -C <checkout> branch -r
bin/state repositories
```

The last one lists the open pull requests of each repository with their branches. For each one, read the gates:

```bash
bin/merge gates <n> --repo <repository>
```

The first word is the answer, and each gate has a line of its own:

| Answer | Meaning |
|---|---|
| `pass` | Every gate of GitHub passed. The gates of this machine are still to read (below) |
| `wait` | A later read can pass: a run goes on, no run is there yet, or GitHub is still working out the merge |
| `stop` | Something must change: a draft, a conflict, a red run, a request for changes, an open review thread |
| `question` | This place cannot read a gate. It is never a pass: the operator decides |

**Review threads.** REST does not say whether a thread is resolved. A cloud session reads that by a route of its own proxy, and every
other place by GraphQL. `bin/merge` takes the one that answers, and says `question` when none does, or when a review comment is in no
thread that it read. An outdated thread that is not resolved still stops the merge, because nobody has said that it is handled.

A `paths:` or `paths-ignore:` filter can leave a required check with no run on a Markdown-only head. A
skipped required check counts as passing for GitHub. When the gate `required checks` waits for a check with no run, dispatch the workflow
that carries it, then read the gates on a sleep loop in one Bash call until the answer is not `wait`:

```bash
gh workflow run <workflow> -R <owner/name> --ref <headRef>
```

For each worktree, `git -C <worktree> status --short`: its status **inside it**. Uncommitted work in a worktree is real work
and it vanishes when the worktree goes.

For each local branch, whether it is ahead of its remote:
`git -C <checkout> log --oneline origin/<b>..<b>`. A
branch ahead of origin means the PR would merge something older than what exists locally — that is
the "lost commits" case and it blocks the merge.

Also check local `main` of `<repository>` for unpushed commits
(`git -C <checkout> log --oneline origin/main..main`). A commit that an agent made in the main
checkout by mistake is invisible to every PR. In this repository, `main` also takes the commits of the board: push
those before the merge, so that the update of `main` after it is a fast-forward.

## Part 2 — the inventory table

Render this before doing anything, so the operator sees the ground truth even if nothing merges.

| PR | Branch | Worktree | Uncommitted | Ahead of origin | Draft | Review state | Mergeable |
|---|---|---|---|---|---|---|---|

One row per open PR, then rows for branches and worktrees with no PR, so nothing is invisible.
A worktree holding uncommitted work with no PR is exactly the thing that gets lost.

## Part 3 — eligibility

A PR is eligible for the workflow check only when **all** of these hold:

1. `bin/merge gates` answers `pass`. That holds: not a draft, no request for changes, no open review thread, no conflict, the head
   equals the branch tip on origin, and the runs of Part 4. A merge takes the head that it was last updated against, so
   anything pushed after that is left behind.
2. Its head branch has no uncommitted changes in any worktree checked out to it.
3. Its head branch is not ahead of origin — what is on the remote is what will merge.

`bin/merge` cannot see 2 and 3, because they are on this machine. In a cloud session the clone of the session is the one
checkout. A branch that is behind `main` stops the merge only when a rule of `main` asks for a branch that is up to date. In this
repository each board commit then puts the branch behind again: tell the operator, who can turn that rule off.

Say which gate stopped each ineligible PR. "Not ready" without a reason is useless to the operator.

## Part 4 — the workflow check

The gate `runs` takes the **distinct workflows that have run against the head SHA from push or
pull_request events**, and the latest run of each workflow and event. It names each one. To open a run, list them:

```bash
gh api "repos/<owner/name>/actions/runs?head_sha=<head>&per_page=100" --jq '.workflow_runs[] | [.id, .event, .status, .conclusion, .name] | @tsv'
```

**Only push and pull_request events gate the merge.** Workflow dispatch runs, scheduled runs and
issue-triggered runs are not checks on the PR and do not prevent a merge.

It passes only when every one of those latest runs has `conclusion == "success"`. How to read its other answers:

- **`cancelled` is usually a supersession.** Check for a later run of the same workflow on the same
  SHA. If one exists and succeeded, the cancellation is noise. If none does, the workflow did not
  run and that blocks.
- **`skipped` is not a pass.** A workflow that skipped produced no evidence. Treat it as "no run"
  and say so rather than counting it green.
- **A workflow with no run at all may be correct** — `paths:` filters mean a commit can legitimately
  trigger nothing. But a change that should have triggered a workflow and did not means the filter
  is the bug, not the run. Name any workflow you expected and did not see.
- **Still running blocks.** Report it as running, not as a failure, and do not merge.
- **An empty result set is not a pass.** If the head SHA has no runs at all, that is NO DATA, not
  green. Count the rows before interpreting them. Runs take a minute to register after a push, so a
  freshly pushed head with nothing against it means "too early", not "ready".

Never read a PR's state from a check summary alone, and never from memory. Open the runs.

## Part 5 — merge

Merge one PR at a time, and **wait for its merge to land before merging the next**. A pull
request that follows a task of another repository waits until that task is live. In a repository with a
`deploy` workflow, two merges in quick succession start two deploys of the same environment. The
concurrency group drops one, and the second PR's code reaches nothing.

The gate `main is quiet` waits while anything runs on `main`, so that no deploy is in flight. For two minutes after `main` moved it
also waits for the first run of the new commit.

The gate `other pull requests` stops a pull request that holds commits of another open one, because its merge would bring those to
`main` with none of their gates read. Merge the one that it names first. When that one was given up, a person closes it.

In a repository with a `deploy` workflow, a merge starts a deploy. A second deploy during a stack change
leaves infrastructure part-applied. A release or an engine run can also commit to `main`: read `main` again
before you assume what is on it.

`bin/merge` makes a merge commit, so that the commits of the branch stay readable on `main`.

The skill runs the merge itself; it is not a command to hand to the operator. Send it as a Bash
call of its own that starts with `bin/merge merge <n>`, with nothing
before it (no `cd … &&`, no variable assignment, no second command):

```bash
bin/merge merge <n> --repo <repository>
```

It reads each gate again, and merges the head that it read and no other. On any other answer than `pass` it merges nothing and
ends with 3. **Never merge another way after that**: say which gate stopped it.

The kit gives no permission for a merge, so the session's own mode decides, or a person says yes. A person who wants no
question adds `Bash(bin/merge merge:*)` to `.claude/settings.json`. That rule matches only a command with nothing before
`bin/merge`. Run the verification below as a separate call.

**Then verify the merge happened**, because a reported merge can be wrong:

```bash
gh api repos/<owner/name>/pulls/<n> --jq '"merged=\(.merged) head=\(.head.sha[0:8]) mergeCommit=\(.merge_commit_sha[0:8])"'
git -C <checkout> fetch origin
git -C <checkout> log --oneline origin/main..origin/<headRef>
```

The last command must be empty. Anything it lists was left behind by the merge and goes into the
next batch immediately.

After a verified merge: update local `main` of `<repository>`
(`git -C <checkout> pull --ff-only origin main`), then list the branch's worktree, its local branch
and its origin branch for the operator in Part 7 as one fenced `!` command, each part with its
`-C <checkout>`; the removal of
all three is the operator's, and none of them blocks anything.

**Then look at the other open PRs, and leave them alone unless they need a rebase.** A rebase restarts
every run of the branch, and its deploy where the repository deploys branches. For each remaining open PR of
the same repository, in the order they will merge:

1. Read `mergeable` again and intersect its changed files with the merged PR's
   (`git -C <checkout> diff --name-only <merge commit>^1..<merge commit>` against
   `git -C <checkout> diff --name-only origin/main...origin/<headRef>`). Empty intersection and not
   `CONFLICTING`: it merges as it stands on its next turn, no rebase. Record `left as is` in Part 6.
2. File intersection misses a gate that the merged PR made stricter, because a stricter gate reaches every
   file. Check the diff of `<merge commit>^1 <merge commit>` for a new or changed CI step (lint, format, test) and
   for a raised coverage threshold. For each gate that changed, and each remaining candidate, build a
   scratch worktree on the candidate's head merged with the new `main`, then run the gate's command in it.
   ```bash
   git -C <checkout> worktree add --detach <tmp> origin/<headRef>
   git -C <tmp> merge --no-edit origin/main
   ```
   Run the gate's command with `<tmp>` as the working directory. A red result: report `gate <name> red on
   #<n>` in Part 6 and Part 7, leave the PR open, and hand its fix to a sub-agent. Never fix it inside this
   skill. Put `<tmp>` under the session's scratchpad, as an absolute path. Its removal is the operator's, so
   list it in Part 7's removal block.
3. Conflicting, or overlapping files: rebase locally first. In its worktree (or a fresh one from
   `git -C <checkout> worktree add <absolute path> <headRef>`),
   `git -C <worktree> fetch origin && git -C <worktree> rebase origin/main`, then run the change's blast
   radius there. A conflict aborts the rebase (`git -C <worktree> rebase --abort`) and is reported in Part 7 as
   work for a sub-agent; never resolve it inside this skill.
4. Push the rebase with `git -C <worktree> push --force-with-lease origin <headRef>` only when no deploy run on
   that branch is in flight (`gh api "repos/<owner/name>/actions/runs?branch=<headRef>&per_page=60"` shows nothing `in_progress` or
   `queued` for a deploy workflow); otherwise leave the local rebase in place and report it as
   pending the branch's deploy. The lease refuses the push if the branch moved underneath; that
   too is reported, never forced.

Skip any branch with uncommitted work in a worktree or commits ahead of origin, and say so in
Part 7. In dry-run mode print the commands per branch — the gate check's scratch worktree
included — without running them, and mark the row **would rebase**, **would check gates**, or
**left as is**.

## Part 6 — the result table

One row per PR of `<repository>` touched this run, including any just merged.

| PR | Branch | Workflows (latest per workflow) | Worktree | Check result | Action |
|---|---|---|---|---|---|

`Check result` is exactly `ready` or `blocking`, and when blocking it names the gate. The last column
is the action taken, or recommended when nothing was taken. A remaining open PR shows `left as is`,
`rebased onto <sha>`, `rebase pending: deploy in flight`, `rebase skipped: <reason>`, or `gate <name>
red on #<n>` here. End the table with a summary row giving the overall action for the run.

## Part 7 — next actions

Two short lists, no padding:

- **Operator**: what needs a human. Merges that were blocked by a review, an origin branch to delete,
  a decision the skill cannot make. Print every command in full, with its repository, prefixed with `!`.
- **Agent**: what this session does next. Orphaned commits to fold into a batch, uncommitted worktree
  work to rescue, a workflow that should have run and did not.

Say plainly when a list is empty. An absent list reads as an oversight.

## Part 8 — hand over

**If any PR merged, invoke `/watch`** for its repository. The merge starts the runs of `main`, and in a repository with a `deploy` workflow a
deploy. Those runs show problems that a branch build never exercised. Do not declare
the run finished at the merge; the merge is the middle of it.

If nothing merged, say so and do not arm a watch.

**Then, if any PR merged, run `/compact-ready`.** A verified merge is the natural break: the batch's
work is on `main` and its worktree is done. Settle what the skill finds, then act on its answer:
`yes` means print its line in full for the operator (a session cannot run the built-in `/compact` or
`/clear` itself); `not yet` means print no line, carry on, and run `/compact-ready` again at the next
break. Skipped in dry-run mode.
