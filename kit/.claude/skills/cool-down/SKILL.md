---
name: cool-down
description: A mode that slows new work and settles what is in flight, with the notes that /wake reads to resume. Invoke when the operator says "cool down", or when a batch stacks problems faster than it lands them.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# cool-down: stop adding, start settling

Cool-down is a mode. It stays on until the operator lifts it in their own words. It changes which work is allowed. It is for a batch that adds rows faster than it lands them, with failing workflows and a board that is no longer true.

The mode covers every repository that has work in flight. The marker, `PARKED.md`, the plans and the board are in this repository. Branches, worktrees and pull requests are in the repositories of `repositories.toml`. Each command names its repository: `<checkout>` is `.` for this one and `../<folder>` for one beside it.

Each rule has a **Waking** note. `/wake` reads them here.

## Turning it on

Write the marker at the top of `## In flight` in `NEXT.md`:

```
**COOL-DOWN is on since <ISO-8601 UTC>.** No new board rows except a degradation. Agents commit
and stop. One branch is driven green at a time. Lifted only by the operator in their own words.
```

Commit it alone, push it (`git push origin main # this repository`), and say what it forbids.

**Stop the loop and the watch in the same turn.** End `/iterate` with `ScheduleWakeup` `stop: true`, and `TaskStop` each `/watch` Monitor. Both would resume forbidden work at the next wake signal. When neither runs, say so.

## The five rules

### 1. No new board rows, with one exception

A new row is allowed only when it unblocks a row on the board, or records a degradation. A degradation is anything that used to work and now does not, or that never worked and was believed to.

Everything else goes to `PARKED.md` at the root of this repository, one line each with enough detail. Create the file when it is missing. Lose no discovery.

**Waking:** give `PARKED.md` to the operator to triage. Promote nothing yourself. Each picked line becomes a row, each dropped line is deleted. Remove the empty file.

### 2. A live degradation gets its own branch

A degradation that users see now does not join the batch. Branch from `main` of the repository with the fault, carry only that fix, open its own pull request, and tell the operator to merge it first, with the reason.

**Waking:** account for every hotfix branch first. When merged, delete its row and list its branch for removal. When open, keep it first in the merge order and say so again. Explain a branch that is neither.

### 3. Agents finish the current item, commit and stop

Message each running agent: land the current piece, commit it, start nothing new. Do not interrupt an edit. Dispatch no new agent. Land each verified commit on the batch, then check `git -C <worktree> status --short` inside its worktree.

**A green pull request stays open.** A merge starts a deploy, which is more work in flight. The one exception is a fix under rule 2.

**Waking:** before any dispatch, check `git -C <worktree> status --short` in each worktree of each repository (`git -C <checkout> worktree list`). Recover uncommitted work first. Never resume an agent whose worktree is gone: dispatch a fresh one with a brief from the board. Resume at the batch's normal width.

### 4. One branch at a time, proven locally before a push

One branch counts across all repositories. For each:

1. Wait for every workflow on it to conclude.
2. Gather every failure and triage them together. Several often have one cause.
3. Reproduce each failure locally and get a passing result.
4. Push once with every fix. Then go back to step 1.

Repeat until the branch is green. There is no cap on pushes.

**Fix only what our commits broke.** A scheduled run that failed before this batch goes to `PARKED.md`, or to a row when it is a degradation. Check the workflow's history first.

**A branch is settled only when nothing is committed after its last push:** `git -C <checkout> log --oneline origin/<branch>..<branch>` prints nothing. A merge takes only what was pushed, with no warning. Check this before you tell the operator that a pull request is ready.

**Waking:** the local proof rule stays. The one-branch rule lifts only when each branch open during cool-down is green or closed.

### 5. The tracking documents catch up

- Each in-flight and just-landed row names its repository, worktree, branch and pull request.
- Each open row's status is true now. Delete closed rows, and name the repository's commit.
- Each plan whose decisions moved records them.
- Commit the documents separately from code.

**Waking:** work from the documents, not from memory. Where a row and your memory differ, the row wins, or you correct the row first.

## Resequencing and the board

Move a row in `NEXT.md` when its state, owner or position changes, in the order that the `board` skill defines.

**Run `/board` as the last action** of cool-down and of wake. When neither end is reached in 60 minutes, give the report below, render the board, then carry on.

## The report

End each cool-down or wake turn with these four lines:

- **Agents**: how many ran, how many committed and stopped, how many remain.
- **Branches**: repository, workflow state, commits ahead of the remote and what it waits for.
- **Board**: rows added and why, rows closed, entries parked.
- **Next**: the one thing that most reduces what is outstanding.

## Waking up

Only the operator lifts cool-down, in their own words, such as "carry on" or "resume". Silence is not consent. `/do-next` is such an instruction, and runs these steps before its first dispatch.

Each step depends on the one before:

1. Run `/auto-merge` for each repository with an open pull request, before the marker comes off. It shortens what is outstanding before any new dispatch.
2. Delete the marker from `NEXT.md`.
3. Account for every hotfix branch (rule 2).
4. Check every worktree for uncommitted work (rule 3).
5. Confirm that each branch open during cool-down is green or closed, with no unpushed commit (rule 4).
6. Read the tracking documents (rule 5).
7. Give `PARKED.md` to the operator (rule 1).
8. Resequence the board and run `/board`.

Dispatch only after all eight. When a step cannot complete, say which and why, and stay cool.
