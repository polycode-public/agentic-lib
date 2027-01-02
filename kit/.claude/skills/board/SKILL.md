---
name: board
description: Render the open-work board from NEXT.md, the plans, the alarm issues, what is live and a branch audit of every repository. Shows the default roadmap of NEXT.md; "/board all" shows every roadmap and "/board <name>" another one. Invoke when the operator asks for the board, the open items, or "what's in flight".
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# board

Render the board from `NEXT.md`, the `PLAN_*.md` documents and the `WAVE_SET_*.md` documents, all at the root of this repository. Read every file again at every render.

## The roadmap

A roadmap is a goal that several plans share. `NEXT.md` lists the names under `## Roadmaps`, with the line `**Default roadmap**: <name>.` A plan names its roadmap on the line under its title: `**Roadmap**: <name>.` A row has the roadmap of its own `**Roadmap**` field, or else of its plan. With no section `## Roadmaps`, each form of the command shows everything, and there is no sweep.

| Invoked as | What Parts 1 and 2 show |
|---|---|
| `/board` | The rows, plans and wave sets of the default roadmap, and those with no roadmap |
| `/board <name>` | The same for the roadmap `<name>` |
| `/board all` | Every row, plan and wave set |

Run this first, with `default`, `all` or the name:

```bash
bin/state board --roadmap default
```

When it says `THE BOARD IS IN`, this repository has a supervisor: tell the person that line, and stop. This holds for each skill that starts with `/board`. In every other case it prints the rows and the plans to show, those of another roadmap, and the plans with no roadmap. For a name that `NEXT.md` does not have, say so and give the names.

**Parts 3, 4 and 5 and the handover cover every roadmap**, in each form of the command.

**The sweep.** Give each plan under `Plans with no roadmap` its roadmap before Part 1:

1. Read its title, its assertions and its `Follows` lines. The roadmap is obvious when the operator named it, when `NEXT.md` lists one alone, or when every other plan of the same repository or stream has the same one. Write the line and say so in one sentence after Part 5.
2. In all other cases, ask with `AskUserQuestion`: one question for each plan, with the names of `NEXT.md` and a new roadmap as the options. For a new roadmap, add its line to `NEXT.md` too.
3. With no operator present, leave the plan with no roadmap. Each render then shows it.

Only the operator changes the default roadmap.

**A skill that runs `/board` for a wave or a wave set** gives the roadmap of its plans, or `all` when they have more than one.

## The repositories

Run this before Part 1:

```bash
bin/state repositories
```

It reads every repository of `repositories.toml`, this one included. It prints worktrees, branches, open pull requests, runs in progress and open issues under one heading for each. The heading gives the short name, the folder for `git -C`, which the text below calls `<checkout>`, and the name for `gh -R`, which it calls `<owner/name>`. `<checkout>` is `.` for this repository.

A line that starts with `- UNKNOWN:` is a read that failed, with its cause. The indented lines below it are the last good read, with its age. Read it again by hand. Never render it as "none".

Each command names its repository, because a `git` or `gh` command with no repository answers for this one.

A repository that stands alone has one heading. The render then leaves out the column `Repository` and the short names, and has one list or one table where the text says "for each repository".

## Output shape

A mode line, then exactly five parts, in this order, under the headings `## Part 1` to `## Part 5`.

**The mode line** gives three facts.

Roadmap. Name the roadmap that this render shows, and count what it leaves out: `Roadmap: launch (default). Not shown: 1 task and 5 plans of billing.` For `/board all`, and with no section `## Roadmaps`, say `Roadmap: all`.

Cool-down. `/cool-down` writes its marker at the top of `## In flight`, and `/wake` deletes it:

```bash
grep -n "^\*\*COOL-DOWN is on since" NEXT.md
```

When the marker is there, say so with its timestamp. Under cool-down nothing on the board is dispatched. When it is not there, say nothing about it.

Monitors. `/watch` runs a background poller that belongs to one session:

```bash
pgrep -fl 'watch-ci' 2>/dev/null | head -5
```

The end of a monitor's state folder names its repository. Say which monitors run and over what scope, or that none does. A red with no monitor needs an owner now.

**Part 1. A table** with every open item of `NEXT.md` that the roadmap shows:

| # | Item | Plan | State | Where | Needs | Size | Model | Status | GH issue |

Row order:

1. In-flight rows first, whatever their class.
2. Then machine-only, machine-ask, human-driven, blocked.
3. In a group, a row that unblocks more rows comes first, counted through the chain.
4. Then an alarm or a pipeline failure.
5. Then the rows that can start, fewest files first by `Size`. A row with no count follows the counted ones.
6. Equal sizes keep the order of `NEXT.md`.

A `waiting` row stays in its class's group, after the rows that can start, the soonest first. In the blocked group, the row whose blockers are closest to clearing comes first. Never group rows by plan.

**Check the declared blockers before you order.** Every "Blocked on …" names rows, dates or outside events. A blocker is stale when its row has closed, its pull request merged or its date passed. It is also stale when the board contradicts it. A date is live until the date. A row whose only wait is a date or a passive event is `waiting`. An outside event stays live until the board or a repository records it.

A row with only stale blockers moves to the section of its class. A row with some keeps the live ones. List the removed blockers after the lists, one line each, and write the correction to `NEXT.md`. A row that unblocks another says so in its `Status` (`unblocks DOC9`).

Columns:

- `#`: the label of `NEXT.md`. A label is not a GitHub issue number.
- `Item`: a short name.
- `Plan`: the `PLAN_*.md` that owns the row, by the part after `PLAN_`. Read it from the row's **Source** line and confirm it by `grep`. Give `—` when no plan has it.
- `State`: one word.
  - `in-flight`: work moves now, on evidence checked in this render. The evidence is an agent's worktree, a change on a branch or an open pull request, or a run that the row waits on.
  - `ready`: nothing prevents the start. Work of the operator that can start today is `ready`.
  - `waiting`: only a future time or an event with no actor moves it. `Status` names that time or event.
  - `blocked`: it waits on another item, a decision not yet made, or an outside party.

  A change that is on `main` and waits only for a passive event is `waiting`. A branch that `git -C <checkout> ls-remote --heads origin` does not list is not in flight. Nor is a branch whose pull request is merged: `bin/merge find <branch> --repo <repository>` says so.
- `Where`: for an in-flight row, the short name of the repository, the branch, the pull request and each running run (`app: claude/brent-docs, PR #12`). Read it from `bin/state repositories`. For another row give `—`.
- `Needs`: one of three.
  - `machine-ask`: a session does the work, and a person authenticates or approves. Examples are an SSO login, a command that the session's policy denies, or a write that needs the operator's yes.
  - `human-driven`: a person does the work. Examples are a proof of identity, a payment, or a decision between named alternatives.
  - `machine-only`: everything else, also when the only human step is the merge of the pull request.

  For `machine-ask`, `Status` names the ask. Judge `Needs` from the work, not from the row's **Owner** line. Say after the lists when the two differ.
- `Size`: `~n files` from the item's estimate, or `—`.
- `Model`: `Fable`, `Opus`, `Sonnet` or `Haiku`, the lowest that fits. `operator` for a `human-driven` row. `—` when not chosen.
- `Status`: one clause of 12 words or fewer, true at this render.
- `GH issue`: the short name and number when the row cites one (`app #18`), else `—`.

**Wave sets.** A row that ends with `**Wave set**: <name> W<n> <lane>.` starts its `Status` with `<name> W<n>` (or `<name> beside`). A row of a wave in progress is `in-flight`, with the wave branch in `Where`. While the set is not on `main`, Part 5 lists its branches as `open`.

**Part 2. The plans.** Every root `PLAN_*.md` and `WAVE_SET_*.md` that the roadmap shows appears once, in exactly one of five sub-parts. Each sub-part prints its heading, and `none` when it has no plan.

A task is open when the plan does not record it as landed (a merge commit, a pull request number, "on main"). It is on the board when its label, or a row whose **Source** names it, is in `NEXT.md`. Search both with `grep`. The plans under `plans/strategy/` are not part of a render.

**Part 2a. Plans with open tasks not on the board.** One list for each plan, headed `**<the file of the plan>**`, in the plan's order. Each line gives the label, a short name, then the state and the blocker:

```
**PLAN_APP_ENGINE.md**
- ENG11 Release workflow [ready, —]
- ENG12 Link from the site [blocked, ENG11]
```

The state is `ready`, `waiting` or `blocked`, by the tests of Part 1. These lists are the board's intake. A task goes onto `NEXT.md` only by the rule of `/iterate` ("When a task goes on the board"). A render puts none there.

**Part 2b. Wave sets.** One entry for each `WAVE_SET_<NAME>.md`: its Status, then one line for each repository that the set changes, then one line for each plan whose tasks it has:

```
- WAVE_SET_BRENT.md: building wave 2.
  - app: W1 gated, W2 building.
  - site: pull request #7, checks green.
  - PLAN_APP_ENGINE.md: ENG3 to ENG6, wave 1 landed.
```

A plan whose every open task is in a set is listed here only.

**Part 2c. Plans with every open task on the board.** One line each: the plan, the count of open tasks, then the count and labels for each `State`:

```
- PLAN_APP_ENGINE.md: 4 open, all boarded: in-flight 2 (ENG3, ENG4); ready 2 (ENG5, ENG6).
```

**Part 2d. Plans held off the board.** One line for each plan that the operator keeps off the board, with the reason in a few words. Read its whole Status section and run `grep -n -i 'held' <plan>` before you list a plan in 2a. A held task is never `ready` in 2a. A plan that an active wave set mostly has is not held.

**Part 2e. Plans with no open task.** One line each, as a candidate for `plans/archive/`. A render does not archive.

**Part 3. Alarm issues.** Read the open issues of each repository, and take those with the label `alarm`:

```bash
bin/state issues
```

A repository whose issues are `UNKNOWN` is not without alarms: say that it was not read. With none, print one sentence: `No open alarm issue.` Otherwise print one row for each cause:

| Repository | Cause | Issues | Recommended action | NEXT.md item |

The action is one of `close as stale`, `close as superseded`, `fix` (name the file), `tune` (name the threshold), `keep open and watch` or `investigate` (say what).

**Part 4. What is live.** One row for each repository that has a `deploy` workflow and a `site` in `repositories.toml`:

```bash
gh run list -R <owner/name> --workflow <deploy> --branch main --status success --limit 1 --json headSha,updatedAt
```

| Repository | Site | Live commit | Deployed (UTC) | Commits on main after it | Follow-up |

The live commit is that of the newest successful deploy on `main`. Count the later commits with `git -C <checkout> rev-list --count <headSha>..origin/main`. `Follow-up` names a deploy that failed or a deploy that a commit on `main` still waits for. A read that failed is "unverified".

**Part 5. Branch audit.** It covers every repository of the list. `bin/state repositories` fetches each origin with `--prune`. It prints each local and `origin/*` branch except `main`, with its commits ahead and whether its content is on `origin/main`. Check also whether the tip is an ancestor of the integration branch (`git -C <checkout> merge-base --is-ancestor <ref> <batch>`).

Print one table for each repository that has such a branch, then one line that names the repositories with `main` alone:

| Branch | Where | Ahead of main | Last commit | Class | Action |

- `open`: its content is not on `main`, and an open pull request or the integration branch has it.
- `unique, desirable`: its content is nowhere else, and an open task needs it. Name the task.
- `stale`: its content is on `main`, or a plan on `main` replaced its design. The operator deletes it.
- Give the `worktree-agent-*` branches of a repository one line: the count, and the names with content not landed.

A worktree or branch goes in the removal block only when it can go now. Its content is on `main` or the batch, and no agent, gate or deploy uses it. Never print a removal with a condition. Never delete anything from this skill. The removal is the operator's.

After the tables, print one fenced block with the `!` prefix that removes every stale worktree, local branch and merged origin branch. Join the commands with `;` so that one failure does not stop the rest. Give each command its own `git -C`. The block appears in every render until it is empty.

```
! git -C <checkout> worktree remove --force --force /path/to/worktree1; git -C <other checkout> worktree remove --force --force /path/to/worktree2
```

Branch names follow `CLAUDE.md`, and `/do-next` for a batch. A branch with an old form of name gets a note in `Action`: rename before the next push.

## Rules

- **Every render is complete for its roadmap.** Print all five parts in full from a fresh read. Never write "no change", "as before" or a summary in place of a part. The operator reads each render on its own.
- Show only open and in-flight work.
- Never annotate an item "deferred" or "later". A status word gives state, not priority.
- Drop the reference to an issue that is closed.
- **After Part 5, the open issues that have no place yet.** Run `bin/state issues --new` and print its lines: the repository, the number and the title of each open issue that no row of `NEXT.md` and no plan names. It leaves out the alarms, which are in Part 3. When it prints nothing, print nothing and write no heading.
- Add no commentary beyond the tables, the lists and those lines. Add one sentence for each file fix that the render made, with its commit.
- **Keep `NEXT.md` in board order.** It has five headings: `## In flight`, `## Machine-only`, `## Machine-ask`, `## Human-driven`, `## Blocked`. The heading is the classification, so a row has no separate tag for it. Each blocked row names its blocker. Each in-flight row names its branch, pull request and running run. Inside a heading, rows run as in Part 1. Move each row whose class, state or position changed, before you render. A row of another roadmap keeps its text and its place among the rows of its own roadmap.
- **Each alarm issue has a home on `NEXT.md`.** A cause to close joins the operator's item that lists issues to close. A cause to `fix`, `tune` or `investigate` gets an item `AL<n>` with its file, owner and model. `keep open and watch` needs no item.
- **A render changes nothing on GitHub.** Never close, label or comment on an issue during a render. Do it after the render.
- **Show every operator command in full,** in its own fenced block with the `!` prefix:

  ```
  ! gh run rerun <run-id> -R <owner/name> --failed
  ```

- **Write back.** Make each `NEXT.md` entry match the status that you printed, and move each row to its section. Run `node --test test/kit/next-shape.test.mjs` and fix the file when it fails. Commit the board and plan changes to `main` of this repository and push (`git push origin main # this repository`).
- **Fix every stale fact that the render finds,** in the same write-back. Tick a plan task that landed and correct the plan's Status line. Correct each reference to a closed row, a moved file, a gone branch or a cleared blocker. Name the evidence in the commit message. To pull a held task onto the board, or to archive a plan, stays the operator's decision.
- **A task that the render creates is a fact, not an offer.** Report it once, with its plan or section. Never offer to start it, and never ask about it. `.claude/hooks/board-questions.mjs` reads each board reply. It continues the turn when a question names no Machine-ask, Human-driven or Blocked task.

## Then `/unblock`

Run `/unblock` after the write-back is pushed. It tests the blocked, machine-ask and human-driven rows that this render shows, asks the open decisions and prints the commands that move a row. Its corrections are a second commit of `NEXT.md`. It changes nothing on GitHub during a render.

## Then `/compact-ready`

Every render ends with `/compact-ready`. It saves the handover file. The render names the file's path and its commit, if it is in git, in one line, and never prints its text. Its answers for `/compact`, `/clear` and a restart are the last thing in the reply.
