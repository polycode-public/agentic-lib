---
name: wave-set
description: Define a wave set, the largest set of board rows that one pull request for each repository can carry, built in waves of worktree lanes before one push. Invoke when the operator says "wave set", "plan the waves", "one PR for the board", or asks to batch the board.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# wave-set

## The goal

Use what is already paid for, and spend little on what is billed by use.

- The laptop and the Claude subscriptions are paid for. Local builds, tests and sub-agents cost nothing more.
- A push costs CI minutes, and a merge to `main` can cost a deploy.
- So a wave set does all the work that it can locally, in as many waves as needed. Then it pays for **one push, one pull request and one deploy** for each repository.

More local waves are cheap. A second push is expensive. When no rule covers a case, keep the work local for longer.

## Words

- **Wave set**: the waves that land together, as one pull request for each repository. It has a code name, as `/do-next` picks it.
- **Wave**: lanes that run at the same time, each in its own worktree. A wave has a **wave branch**. Wave 1 branches from `origin/main`, and each later wave from the tip of the wave before.
- **Lane**: the chain of tasks that one worker does in order, one commit for each row. A worker is one sub-agent or a chain of sub-agents on one worktree. Its branch comes from the wave branch and is squash-merged back.
- **Set branch**: the branch at the tip of the last wave. It is the only branch that is pushed.
- **Beside**: a row that needs no pull request. It runs at any time.

For the set `brent`, the wave branches are `claude/brent-w01`, `claude/brent-w02`, the lane branches `claude/brent-w01-<lane>` and the set branch `claude/brent-set`. Each repository of the set uses the same names. A set can hold any mix of repositories, because the projects do not depend on each other.

`NEXT.md`, the plans and `WAVE_SET_<NAME>.md` are at the root of this repository. "The repository of a batch" in `.claude/skills/do-next/SKILL.md` has the form of each command, with `<checkout>`. A repository that stands alone is the one repository of each set, under its short name `supervisor`.

## 1. Read the board, and only the board

Read `NEXT.md` in full. The candidates are the rows under `## Machine-only`, and the plan tasks that the operator names for the set. **Never take another task from a `PLAN_*.md`**: a task held in a plan is held on purpose. Read the plans for the facts that each candidate cites. A goal of the operator that no plan holds goes to `/write-plan` first.

**When a task goes on the board.** A task gets a `NEXT.md` row only when one of these holds: (1) it starts, so its row is written in the same commit as its dispatch; (2) it is a machine-ask or human-driven step that unblocks a task about to start. Defining a set boards nothing. The set's plan names a plan task by its label and its plan, and `/iterate` writes its row at dispatch.

## 2. Choose the rows

A machine-only row is in the set unless one of these tests removes it:

1. **Its input or proof needs this set to be live first.** It waits for the next set. Name the row and the reason.
2. **It has no pull request.** It runs beside the set.
3. **Not even its build can be done locally.** A row whose code builds locally and whose proof is on a deploy stays in, with the proof on the set's proof list.
4. **It waits for a person or a third party.** It is not machine-only.

The rows of each `**Repository**` form that repository's pull request. The set is the largest one: every row that passes is in, unless the operator's answer narrows it. Size is no reason to leave a row out.

## 3. Order the rows into waves

Read each row's `Follows` line and the file chains in the shared facts of `NEXT.md`.

- **A lane owns its files for the wave.** Rows that share a file are one lane in series, or the later row goes to a later wave.
- **A row goes in the first wave where each row that it follows is earlier,** in an earlier wave or earlier in its lane.
- **Derived work goes after its sources.** Screenshots, translations, recordings and visual reviews follow the last row that changes what they show.
- **One model tier in a lane.** Where a file chain forces two tiers together, the lane is a chain of agents on one worktree.
- **A row over about 25 files** is two agents, unless it is one scripted replacement.
- **A small change in a file that another lane owns** rides in that lane as its own commit, and the plan says so.
- **Check each lane's files against every other lane of its wave** before you write the plan. Hand-written files are shared more often than generators are, and `Follows` lines alone do not show it.
- **Split a file that many rows change.** The first of those rows makes the file a shell with one module for each row, and each later row fills its own module. The rows then order by what they need, and the file no longer sets the order.
- **Do not minimise the number of waves.** Minimise shared files inside a wave.
- **The last wave of a set that changes what a person sees is the look wave.** It has the screenshots of a run on the wave before, and a review of them by a worker that built none of the pages. Its fixes land in the same wave.

## 4. Name the set

Take the next code name as `/do-next` does. The plan is `WAVE_SET_<NAME>.md` at the root, with the name in capitals. One plan covers every repository of the set.

## 5. Ask

Use `AskUserQuestion`, at most four questions, each able to stand alone. Ask only what the board and these rules do not decide:

- **Scope,** when a real alternative exists: the largest set first, then smaller sets with what each leaves out.
- **Gate depth** of the set branch, when the depths differ in time or in what they need.
- **A product decision** that a row leaves open and that the build cannot start without.

Never ask about a task that is not on the board. Never ask how the set is delivered: decide it and write it in the plan.

## 6. Write the plan

The plan is a tracking document. The rows on `NEXT.md` keep their briefs. Its sections, in this order:

1. `## Operator assertions (verbatim)`: the operator's words that define the set.
2. `## Status`: one line. `defined <date>`, then `approved <date>`, `building wave <n>`, `set branch gated`, `pushed`, `on main`. The operator's `/iterate` on a defined set is the approval. Never write a start condition. A question about the order of sets asks only the order, and no option of it starts a set.
3. `## Goal`: the goal above, in short.
4. `## The set`: the rows for each repository, each row left out with its test, and the rows beside.
5. `## Waves`: the shape below.
6. `## Gates`: what runs on each wave branch and on the set branch, for each repository.
7. `## Push`: the steps to `main`, the order of the repositories and the proof list by label.
8. `## After the deploy`: the work that needs the set live.
9. `## When the set branch fails`: the fallback.

`bin/state` and `bin/measure` read the waves, so keep this shape: a `###` heading for each repository, then for each wave a bold name, a table and a state line.

```
## Waves

### app

**W1. Engine**

| Lane | Tasks in order | Model | Files |
|---|---|---|---|
| engine | ENG3, ENG4 | Sonnet | src/engine/ |

State: pending
```

The state is `pending`, `building`, `landed` or `gated <tip sha>`. When the part `tick` is added and the cloud delivers the set, the `tick` skill says what else the plan holds.

A row leaves `NEXT.md` when its change is on `main` of its repository ("Merging the pull request" in `/do-next`). Move the plan to `plans/archive/` when its last row has left.

## 7. Label the rows

Each row of the set on `NEXT.md` gets one field at the end of its tag line: `**Wave set**: <name> W<n> <lane>.` A row beside gets `**Wave set**: <name> beside.` A plan task gets its row and label at dispatch. A machine-only row with no label is not in the set. Add one sentence to the shared facts of `NEXT.md` that names the set, its plan and its branches.

Run `node --test test/kit/next-shape.test.mjs`, commit `NEXT.md` and the plan together, and push (`git push origin main # this repository`).

## 8. Then `/refine`, then `/board`

`/refine` checks the labels against the plan, and the wave order against each `Follows` line. `/board` renders the result, with the roadmap of the set's plans when it is not the default.

## How a set is delivered

`/iterate` and `/do-next` point here.

**Build, one wave at a time.**

1. Create the wave branch with `bin/worktree-add <repository> <name>-w<nn> <base>`. The base is `origin/main` for wave 1, and the tip of the wave before for each other wave.
2. Dispatch every lane of the wave at once, each in its own worktree from the wave branch, with the brief rules of `/do-next`.
3. Land each lane as it reports: `git -C <lane worktree> status --short`, then `git -C <wave worktree> merge --squash <lane-branch>`, one commit for each row, then the content proof. Never merge a generated file by hand: take either side and run its generator.
4. When the last lane has landed, run the generators that the wave touched and commit.
5. Gate the wave branch with the repository's check and the gates of its `CLAUDE.md`, in the background. Fix every failure on the wave branch. A long gate reports every 15 minutes, as `/iterate` says. A wave of one lane has a head with the content of that lane's tip. When the lane's worker ran every gate on its tip, and `git -C <wave worktree> diff <lane-branch> HEAD` is empty, the wave needs no second gate.
6. Park the wave: write `gated <tip sha>` and commit the plan on `main` of this repository. The wave's worktree and branch stay until the set is on `main`.
7. The next wave branches from that tip. A lane that started before the gate fixes takes the difference before it lands: `git -C <checkout> diff <tip it branched from> <gated tip>`, applied as one commit.

**Write the restart state at each boundary:** dispatch, lane landed, gate start, `gated`. The wave's state line records the lanes dispatched, each agent and its row, the lanes landed with their commit, the gate's log path and the ETA in UTC. A fresh session restarts from that line and `git -C <worktree> log --oneline`.

**Never push a wave branch or a lane branch.** A push starts CI. The board and the plans never change on these branches ("The board stays on `main`" in `/do-next`): each state line is a commit on `main` of this repository.

**Gate the set branch.** Make it with `git -C <checkout> branch claude/<name>-set claude/<name>-w<last>`. Run every gate that the plan lists, and the proof that the board stayed on `main`. All pass before the push.

**Push once in each repository** (`git -C <checkout> push -u origin claude/<name>-set`). Open one pull request whose body lists the rows by wave, and hand over to `/watch`. A fix from CI goes in one fix push (`/watch`, "Push discipline"). `/auto-merge` merges with `--merge`. Then run the proof list. A pull request that follows a row of another repository merges after that row is live.

**When the set branch fails** and the cause is not found quickly, push a prefix: the tip of the last wave that passed its gates and needs nothing from later waves. The later waves start the next set, rebased on the new `main`.

## A row that arrives late

A row that reaches the board after the set is defined joins only by the operator's answer. Ask one question with the options and the cost of each: in the set, alone, or split. On a yes, check its files against its wave.
