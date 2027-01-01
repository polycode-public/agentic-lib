---
name: iterate
description: Run the delivery cycle unattended until the board has no machine-only row that can start, from board to wave, watch, merge and board again. Invoke when the operator says "iterate", "run the cycle" or "keep going until the board is clear".
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# iterate

The cycle runs under `/loop` in dynamic mode:

```
/rc (operator) → /board → /do-next (one wave) → /watch → /auto-merge → /watch → /board → …
```

It ends when `/board` shows no machine-only row in state `ready`. The parts are existing skills. This one fixes their order.

## The repositories

`NEXT.md`, the plans and the wave sets are at the root of this repository, and each change to them is a commit on its `main`. A wave, branch, worktree, pull request, gate and deploy each belong to one `<repository>` of `repositories.toml`, which is `supervisor` in a repository that stands alone. "The repository of a batch" in `.claude/skills/do-next/SKILL.md` has the form of each command. When a wave or set changes two repositories, steps 2 to 4 run for each, and `/watch` and `/auto-merge` name the repository.

## When a wave set is defined

A `WAVE_SET_<NAME>.md` whose Status is not `on main` changes the cycle. The operator's `/iterate` on a `defined` set is its approval: write `approved <date>` into the plan first. The cycle is then:

```
/board → wave 1 (/do-next in wave-set mode, no push) → gate → park → wave 2 → … → last wave
       → set branch → every gate → one push → /watch → /auto-merge → /watch → proofs → /board
```

- Follow "How a set is delivered" in `.claude/skills/wave-set/SKILL.md` and the plan's Gates and Push sections. Do not re-plan the waves from the board.
- The proofs that a started set's plan lists are approved by its start: run them without a question. A write that no plan or row names needs the operator's yes.
- **No push, pull request or `/watch` until the set branch passes every gate.** A wave ends with its gates and a `gated <sha>` line.
- While the set is open, dispatch only rows with its `**Wave set**` label. A `beside` row runs at any time. A row with no label waits for the next set, unless it is an alarm or a pipeline failure.
- Write the plan's state lines as each wave moves, and its Status line as the set moves. Rows leave `NEXT.md` when the set is on `main` of its repository ("Merging the pull request" in `/do-next`).
- Keep the gates serial, and check the machine's load before you trust a timing. A gate on a loaded laptop fails on timeouts. Go from one wave to the next with no question.
- When the set branch cannot pass, push a prefix of the waves as the plan's last section says, and say which waves stay local.

## Before the first cycle

1. **Remote Control.** When a `/remote-control is active` line with a session URL is present, never print or suggest `/rc`. On a connected session `/rc` opens the disconnect panel, and a reconnect gives a new URL. Otherwise print `/rc` once for the operator.
2. **Sign-ins.** When a row needs a sign-in, such as AWS, check it with a command that only reads. The time until it expires is the budget that the waves fit into. When it has expired, run the login once, not at every tick.
3. **Inboxes.** Act on every `[unread]` block of `~/.claude/inboxes/{{folder}}.md`, when this machine has it.
4. **Start the loop.** `/loop` with this cycle as the prompt, no interval. `ScheduleWakeup` is a fallback heartbeat. Agent completions, Monitor events and background commands wake the session.

## One cycle

### 1. Board

Run `/refine` first before the session's first wave, or when the board gained rows. Then run `/board` in full, with its write-back (`git push origin main # this repository`). It shows the default roadmap of `NEXT.md`. For a wave set of another roadmap, run `/board <name>`. The wave's input is the Part 1 rows that are `ready` and `machine-only`, in board order. In a wave set it also holds the set's plan tasks.

**When a task goes on the board.** A task gets a `NEXT.md` row only when one of these holds: (1) it starts, so its row is written in the same commit as its dispatch; (2) it is a machine-ask or human-driven step that unblocks a task about to start. Every other task stays in its plan or wave set. A row whose remainder is a scheduled run or a date cannot start.

### 2. Wave

`/do-next`'s shape, with these rules:

- **One batch branch for each wave in each repository** (`claude/<codename>-<theme>`), in a worktree made by `bin/worktree-add`. Every agent worktree branches from it.
- **One agent for each row.** Rows that share a file go to one agent, a commit for each row. A row over about 25 files is two agents, design then build.
- **Fill until file contention stops you.** There is no target count. When a row needs a sign-in that expires, the batch and one redeploy must finish inside its time.
- **Lowest tier that fits:** Haiku for a one-file mechanical change, Sonnet for a bounded change against a pattern, Opus only for a design. A hard row never shares a lane with mechanical ones.
- **Every brief** has what "Briefing a sub-agent" in `/do-next` lists.
- **Land each report as it arrives,** as "Landing a wave" in `/do-next` says. Read the diff first. Fix a fragile assertion or a comment that restates the code on the batch.
- **Before the first push,** run the repository's check and gates on a clean worktree of the batch branch. Fix every failure. Then one push, one pull request and `/watch`.

**A long gate reports every 15 minutes.** Arm a background Monitor on its logs. Each wake gives the operator one line: the gates passed, the failures so far and the expected end. The Monitor stops when the gate ends.

### 3. Watch

`/watch` arms `bin/watch-ci` as a Monitor with `GH_REPO` set to the repository. Arm it again while anything in scope runs. Diagnose a red from the run's jobs and logs (`gh api repos/<owner/name>/actions/jobs/<id>/logs`, tee'd, then `grep`). Gather all the failures before a fix, and name the layer. The fixes ride on the same branch in one push.

### 4. Merge

On the `MERGEABLE` event, run `/auto-merge`. It runs `gh pr merge <n> -R <owner/name> --merge` as a command of its own. Then verify the merge, update the local `main`, close the rows ("Merging the pull request" in `/do-next`) and watch that `main`. Merge one pull request at a time, and wait for the deploy of the first to end. A pull request that follows a row of another repository merges after that row is live.

### 5. Close the cycle

When `main` is stable, run `/board` again with its write-back. That render runs `/unblock` and `/compact-ready`. On an unattended tick the decisions print as a list. Print the removal block for the wave's worktrees and branches. Close each alarm issue that the wave settled, with the evidence in the comment.

## Pacing

- An agent completion, a Monitor event or an exit of a background command wakes the session. While anything runs, the fallback `ScheduleWakeup` is 1200 to 1800 seconds.
- With nothing running and a known unblock time today, check each hour and wake just after it.
- With nothing that can start before another day, stop the loop: `ScheduleWakeup` with `stop`, stop each Monitor, and send one push notification. It gives the outcome, each operator decision that would restart the loop, and the next scheduled event. The operator restarts with `/iterate`.
- A direct question from the operator gets its answer as the whole reply. The cycle resumes on the next turn.

## Blocked commands

The removal of a worktree or branch, a change of a ruleset or an Actions setting, and a write that the session's permissions deny are the operator's. Print each as one fenced block with the `!` prefix, with its repository, when it arises. Collect them again in Part 5 of the next board. Carry on, and never ask another session to run one.

A write to a cloud account that the permissions allow is not blocked. Say what it changes. On the operator's yes, run it, read the result and report it. No such write runs before that yes.

When a denied command must run inside a time window, give the operator a script that waits for the condition and then runs it.

## Report

Each cycle ends with one line for each merged pull request (repository, number, rows, merge commit), what is live, the open alarm issues, and what comes next or why the loop stopped.

Then one ETA line for each open pull request or wave: its next step and its end time in UTC (`brent W2: gate running; live 16:40Z`).

1. List the steps left: wave gates, set gate, CI, merge, deploy, proofs.
2. Give each step the time that it took in the last set. Read run times with `gh run list -R <owner/name> --workflow <file> --json createdAt,updatedAt,conclusion`, and gate times from the last set's state lines.
3. Add the times to now. A step that runs counts only its time left.

Send a `PushNotification` under 200 characters only when a pull request merges, a set is live, an ETA moves later by an hour or more, or the loop stops.
