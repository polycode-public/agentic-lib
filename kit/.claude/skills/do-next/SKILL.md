---
name: do-next
description: Work NEXT.md top to bottom as waves of concurrent worktree sub-agents, one branch and one pull request for each repository, then hand over to /watch. Invoke when the operator says "do next", "work the backlog" or "clear NEXT.md", or when a landed batch leaves items open.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# do-next: work `NEXT.md` with the coordinator model

You are the coordinator. You plan, dispatch, merge, push and answer the operator. Do a task of a handful of commands yourself, and dispatch a large independent one. Keep the main chat free: anything long goes to a sub-agent or a background task.

Work `NEXT.md` top to bottom and take the unblocked items. When a blocker clears, promote the item and resequence the board. Go on until the board is empty or the operator stops you. An approved plan is the authorisation. A green suite or a landed wave is the middle of the work.

Plans are `PLAN_*.md` and wave sets are `WAVE_SET_*.md`, at the root of this repository. `NEXT.md` and `CLAUDE.md` give the shape rules of the board, and the skill `write-plan` those of a plan.

## The repository of a batch

The session starts at the root of this repository. A row names the repository of its change in its `**Repository**` field, by the short name of `repositories.toml`: `supervisor` is this one, and each other name is a folder beside it. In a repository that stands alone, each row says `supervisor`. A batch is for one repository, `<repository>`. Rows of two repositories are two batches, each with its own branch, worktrees, gate and pull request.

A command names its repository, and has the same form for this one and for one beside it:

- `<checkout>` is `.` for `supervisor`, and `../<folder>` for another repository, with its `folder`.
- `<owner/name>` is its `github`, and `<check>` its `check`. `app` is an example of a short name.

| Command | Form |
|---|---|
| git in the main checkout | `git -C <checkout> <command>` |
| git in a worktree | `git -C <worktree> <command>` |
| gh | `gh <command> -R <owner/name>` |
| A script, in the main checkout | `bin/in app <command>` |
| The check, in a worktree | `(cd <worktree> && <check>)` |
| An npm script, in a worktree | `bin/in app npm --prefix <worktree> run <script>` |
| Maven, in a worktree | `bin/in app ./mvnw -f <worktree>/pom.xml <goal>` |
| Python, in a worktree | `bin/in app uv run --directory <worktree> pytest` |

`<worktree>` is an absolute path. `bin/in <repository> <check>` tests the main checkout, so its green result says nothing about a branch.

The gate of a branch is the repository's `check` and the gates that its `CLAUDE.md` names. Before the first brief for a repository, read its `CLAUDE.md`, and invoke its `orient-<short name>` skill if there is one.

## If cool-down is on, wake first

To invoke this skill is to lift cool-down. When `NEXT.md` has the marker, run `/wake` first and in full. The wake ends with a board render, which is also this skill's `/board` step.

When a wake step cannot complete, say which and stay cool. Settle that step, and do not dispatch around it. The session goes into cool-down again only when the operator says so, or when a batch stacks problems faster than it lands them.

## Start with `/board`

Invoke `/board` before you dispatch anything. It puts the rows in order, reports alarms and unpushed work, and writes the board back. Do not skip it because you rendered one earlier: runs finish and pull requests merge between renders.

## Check the inboxes

On a machine with several sessions, they coordinate through the inboxes (`~/.claude/inboxes/README.md`). With no such folder, skip this section. Check when you have not checked for five minutes, while you watch a run, and when a sub-agent reports:

- `~/.claude/inboxes/{{folder}}.md`

Act on every `[unread]` block in the same turn, then mark it `[read]`. Read before you merge: a message can change what the batch holds. Never poll in a tight loop.

## The shape of a batch

**One branch. One pull request. Waves inside it.** A push costs CI runs and can start a deploy, so put in one push everything that can share it.

The batch branch is `claude/<codename>-<theme>`, from `origin/main` of `<repository>`. Give it its own worktree, and leave the primary checkout on `main`:

```bash
bin/worktree-add <repository> <codename>-<theme>
```

It prints the path of the worktree. Each sub-agent worktree branches from the batch branch, so that each wave builds on the last one. A worktree for an analysis or review agent branches from `origin/main` after a fetch, and the brief names that commit.

### Naming the batch

The code names of batches and wave sets are in `.claude/skills/do-next/code-names.txt`, one a line, in alphabetical order. The list is this repository's own, and its first form is British rivers. The next batch takes the name after the last batch's, and the first follows the last. The theme is one or two lowercase words for the area of most rows (`engine`, `site`, `ops`, `cdk`, `docs`).

The same names serve every repository. This finds the next one, from the root of this repository:

```bash
checkouts() { awk -F'"' '/^\[/{own=($0=="[supervisor]")} /^folder = /{print own ? "." : "../"$2}' repositories.toml; }
used=$({ checkouts | while read -r c; do git -C "$c" for-each-ref --format='%(committerdate:unix) %(refname:short) %(subject)' refs/heads refs/remotes/origin; done | sort -rn
    checkouts | while read -r c; do git -C "$c" log origin/main --merges --format='%ct %s' -n 400; done | sort -rn; } \
  | grep -oE 'claude/[a-z]+-' | sed -e 's#claude/##' -e 's/-$//')
names=$(grep -v '^#' .claude/skills/do-next/code-names.txt)
last=$(printf '%s\n' "$used" | grep -xF "$names" | head -1)
printf '%s\n' "$names" | awk -v last="$last" 'NR==1{first=$0} hit{print; done=1; exit} $0==last{hit=1} END{if(!done) print first}'
```

With no match, it prints the first name.

### The board stays on `main`

`NEXT.md`, the plans and the wave sets of this repository change on its `main` alone, in the main checkout, and each change is pushed at once. This holds also while a batch of this repository is open. The batch branch then has the copy of its branch point, which nobody edits, so the merge keeps the one of `main`. A sub-agent reads its brief and not that copy. Before each push of a batch, this must print nothing. For a batch of another repository, name `NEXT.md` alone.

```bash
git -C <batch worktree> diff --name-only origin/main...HEAD -- NEXT.md 'PLAN_*.md' 'WAVE_SET_*.md'
```

Put a file that it prints back to the branch point, and commit:

```bash
git -C <batch worktree> restore --staged --worktree --source="$(git -C <batch worktree> merge-base origin/main HEAD)" -- <file>
```

## Wave-set mode

When `/iterate` runs a wave of a wave set, this skill builds that one wave and stops. These rules differ:

- **The plan fixes the wave.** Take the lanes and row order from the wave's table, and each brief from the row on `NEXT.md`. A row with another wave's label, or none, is not dispatched.
- **The batch branch is the wave branch** `claude/<name>-w<nn>`, made with `bin/worktree-add <repository> <name>-w<nn> <base>`. Wave 1 starts from `origin/main`, and each later wave from the tip of the wave before. A lane is one agent, or a chain of agents on one worktree with the branch `claude/<name>-w<nn>-<lane>`. It lands by `git -C <wave worktree> merge --squash <lane-branch>`, one commit for each row.
- **Nothing is pushed and no pull request is opened.**
- **Never merge a generated file by hand.** On a conflict, take either side and run its generator. After the last lane lands, run every generator that the wave touched and commit.
- **Gate the wave branch** with the check and the gates of the repository. A wave of one lane can take the gate of its lane (`/wave-set`, "How a set is delivered"). An agent in a lane worktree runs its blast radius only.
- **Park the wave.** Write `gated <tip sha>` on the wave's state line in the plan, in a commit on `main` of this repository. Its worktrees and branches stay until the set is on `main`, so print no removal block before then.
- Rows of another repository in the set build in that repository, with its own gates, under the same branch names.

## Waves

A wave is a set of concurrent workstreams, grouped by area of `<repository>`, so that no two agents own the same file.

1. **Sequence the board.** Take the unblocked items in order and group them by the directories that they change.
2. **Items that share a file are one workstream.** Give them to one agent in one brief, in the order the plan fixes, a commit for each item. A small change in a contended file goes with the large item as a separate commit, and the brief says that it is unrelated. Two agents on separate regions of one file is the fallback, and both briefs say so.

   Tell an agent with a long chain to commit what is done and report where it stopped. To extend a running agent, use `SendMessage`, which keeps its context.
3. **Run a design wave when the plan is not detailed enough.** A higher tier writes a design document at the root of this repository, and each brief gives its absolute path. A Sonnet or Haiku agent must be able to build from it with no question. Keep design and mechanical work in separate waves.
4. **Pick each tier,** the lowest that fits. Opus for an architecture decision or a comparison that the operator chooses from. Sonnet for a bounded change against an existing pattern. Haiku for renames, sweeps and one-file edits.

## Briefing a sub-agent

A fresh agent has none of your context. Every brief says:

- **Its worktree path and branch,** and that it works only there. It commits its own files. It never runs `stash`, `reset`, `checkout --` or `clean`. It never pushes, opens a pull request or edits `NEXT.md`.
- **Its checks before a commit:** each generator that its files feed, the formatter and linter of the repository on its files, and each test that names a string, selector or address that it changed.
- **It never reads a file that can hold a credential:** `~/.npmrc`, `~/.aws`, `~/.ssh`, `~/.config`, `.env`, a keychain or the output of `env`. A mask on one field does not make the read safe.
- **One whole suite at a time on one computer.** Each agent puts the same lock before it: `lockf -k /tmp/{{folder}}-heavy.lock <command>` on a Mac, `flock /tmp/{{folder}}-heavy.lock <command>` on Linux. Several whole suites at once give false timeouts. During work it runs single test files.
- **It must not call the `Agent` tool or fork.** Only the coordinator fans out, and the coordinator splits large work before dispatch.
- **Every Bash call starts with `cd <worktree>`, uses `git -C <worktree>`, or is a `bin/in` command that names the worktree.** The agent's shell starts in this repository.
- **Every worktree is made with `bin/worktree-add`,** which links the `node_modules` of the main checkout.
- **Every Read, Edit and Write path is absolute under the worktree.** The file tools resolve a relative path against the session's start folder.
- **A wait is a `sleep` loop inside one Bash call with a timeout.** An agent that hands its wait to a Monitor does not resume.
- **A background command that expands a list runs under `bash -c`,** because zsh does not split an unquoted variable.
- **What it owns and what it must not touch,** with the reason, and the name of any agent nearby.
- **For a workflow change:** a called workflow inherits the caller's `github.event_name`. It can request no permission that its callers do not grant. `gh` in a job with no checkout needs `-R`. Then search the sibling workflows for the same defect.
- **The evidence:** run ids, log lines, timestamps, file and line.
- **Commit before a long verification.** A long command can end the agent's turn, and uncommitted work is then lost. Write, commit, verify, then add a fixing commit. For a check of a few seconds, verify first. The agent starts a long check in the background and reports at once. The coordinator reads the result.
- **A proof that has a cost for each attempt** is fixed and proven on the cheapest path first, in the same turn.
- **The licence header** of the repository, where it has one, goes on each new file before the first commit.
- **Blast-radius testing only:** the tests that its change reaches. Tests that need a live environment belong to the deploy.
- **A gate or threshold of a CI job** is set from runs on that job's runner.
- **A report-back contract:** what changed and why, what it left, any adjacent defect with file and line, the commands run with counts, and its commit SHAs.
- **For a judgement call,** the rejected options and the reasons.

## Landing a wave

Merge each workstream when its notification arrives.

- **A sub-agent's "done" is not proof.** Run `git -C <worktree> status --short` first. You get one look at uncommitted work.
- `git -C <batch worktree> merge --squash <agent-branch>`, then one commit that names the item. Fold the agent's fixing commits into the task, and keep the body that explains why.
- To rebuild a batch whose fixes landed after their tasks, make a new branch from the base. Cherry-pick each task's commits with `-n`, commit once for each task, then move the batch branch. Interactive rebase is denied.
- Run the change's blast radius on the merged tree.
- Update `NEXT.md` in the same turn. The row stays under `## In flight` with its batch branch until the merge ("Merging the pull request"). A defect that the agent found is the remainder of that item. Say so when it is separate work.
- Prove that the content landed: `git -C <checkout> diff <agent-branch> <batch> -- <its files>` is empty.
- Then print the removal for the operator, in a fenced block with the `!` prefix, with `git -C <checkout> worktree remove --force --force <path>` joined by `;`. Nothing waits on it.

**An edit of `NEXT.md` can lose rows.** Split on the row boundary, filter by row label and join again. Never replace the text between two markers without a check that they are adjacent. Count the rows before and after with `grep -c '^- \[ \] \*\*' NEXT.md`: the difference is the rows that you added less those that you removed.

## Pushing

**Push once for each wave.** Check that each deploy workflow for the branch has finished, by its runs. Never push into a running deploy. When a dispatched run already covers the head, cancel the run that the push starts, in its first minute.

Before the first push of a batch, run the check and every gate of the repository on a clean worktree of the batch branch, in the background. Fix every failure first. Then run the proof of "The board stays on `main`".

A push of the board is no push of the batch. It goes to `main` of this repository, and needs no gate but its own (`node --test test/kit/next-shape.test.mjs`).

Open the pull request as soon as the branch runs. Its description says what each item turned out to be, including a wrong premise.

**Then invoke `/watch`** for `<repository>`. It reports each terminal state and drives the branch and `main` green.

## When something goes red

Gather all the failures of the run, diagnose them together, fix them together and push once. Read the failing job's log. Count the distinct causes: many failed tests behind one failed step are one failure.

Name the layer that you fixed. When the failure moves to a later step, the fix worked and a second layer was behind it.

Check what changed outside the repository: a registry, another repository's `main`, a live endpoint. A pipeline fix rides on the next ready batch.

## Merging the pull request

Merge with `--merge`, never squash, through `/auto-merge <repository>`. First compare the head of the pull request with the branch tip: a merge takes the pushed head only. Put an orphaned commit into a new branch off the batch branch, with its own pull request.

**Then close the rows,** on `main` of this repository, in the same turn:

1. Bring `main` here up to date: `git pull --ff-only origin main # this repository`.
2. Delete the row of each task whose proof holds, and mark the task done in its plan. A row whose proof waits for a deploy stays until the proof.
3. Commit, with the merge commit in the message, and push: `git push origin main # this repository`.

## What not to do

- Do not let a sub-agent push, merge, open a pull request or edit `NEXT.md`.
- Do not give a workstream its own pull request when it can ride the batch.
- Do not push while a deploy of the branch runs.
- Do not report a run's state from memory. Open the run.
- Do not stop at a green suite to ask whether to continue.
