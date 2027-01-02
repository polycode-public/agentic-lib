---
name: capabilities
description: Find what the repositories already have before you build anything new. Invoke before you add or write a script, workflow, check, test harness, report, alarm, page or skill, when a task says add, build, create, automate, check, sync, report, measure, publish, deploy or clean up, and when you need the command that does something.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# capabilities

The index and the catalogue below are generated. The code and the READMEs are the record.
Use or extend what you find. Add a new mechanism only when nothing fits.

## Read first

1. `.agentic-lib/INDEX.md`: what this repository has. When it is missing or older than your change, run `npx -y --min-release-age=0 @polycode-public/agentic-lib@{{kit_version}} index`.
2. `.agentic-lib/PARTS.md`: the parts of the kit, those added here and those on offer. A part on offer can do the job before you build it.

## Find

Search in this order. Stop at the first place that does the job.

1. **This repository.** The tables in `README.md`, then `bin/`, `lib/`, `.claude/skills/` and `.claude/hooks/`. When it stands alone, it is the only place, and the commands below search it with `.` as `<checkout>`.
2. **The repository that the task is in.** `<checkout>` is `../<folder>`, with its `folder` in `repositories.toml`.

   ```bash
   git -C <checkout> ls-files scripts bin .github/workflows .github/actions .claude/skills
   grep -n -i '<word>' <checkout>/README.md <checkout>/CLAUDE.md <checkout>/package.json
   git -C <checkout> grep -n -i '<word>'
   ```

   The npm scripts are in `package.json`. A Python repository lists its commands in `pyproject.toml`.
3. **The other repositories**, by the same commands. Call a reusable workflow of another repository
   before you copy it.

Try the words of the task and their synonyms. Read the code before you rely on a name or a document.

## Decide

- A thing does the job: run it in its repository, with `bin/in <repository>` or with the `-C` or `-R` option.
- A thing does most of the job: extend it. Do not write a second tool beside it.
- Two things overlap with the task: extend the closest, and say which in the commit.
- Nothing fits, and it is more than one task: write the plan first (`/write-plan`).
- Nothing fits: build it, and add its line to the README of its repository in the same commit.

Say in your report or PR body what you used, or that nothing fitted.

## The level of this repository

A repository works at one of six levels. It is at the highest one whose sign holds. A move changes nothing that is there, but for level 5: the board and the plans go to the supervisor.

| Level | What it is | Sign | What it adds | Move here with |
|---|---|---|---|---|
| 1 | One session, and a sub-agent for each task | `.agentic-lib/kit.json` is there | `/board`, `/do-next`, `/watch`, `/auto-merge` | `init` |
| 2 | The cycle runs with nobody at the computer, until the board is clear | the operator starts `/iterate`, and no longer `/do-next`: no file shows it | `/iterate`, `/refine`, `/unblock`, `/handover`, `/compact-ready` | `/iterate` |
| 3 | Many tasks in one push and one deploy | a `WAVE_SET_*.md` at the root or in `plans/archive/` | `/wave-set`, `/plan-review-loop`, `/session-report` | `/wave-set` |
| 4 | Cloud sessions build | a `pool-*.txt` in `.claude/skills/new-cloud-session/` | `/new-cloud-session`, `/collab-loop`, `/document-check` | `add cloud-workers`, then `/new-cloud-session` |
| 5 | A supervisor, with the repositories that it builds beside it | a table beside `[supervisor]` in `repositories.toml` | `/spawn-repository`, `/repo-sync`, one `orient-*` skill for each | `add estate`, then `/spawn-repository` |
| 6 | The supervisor runs in the cloud, steered from the board page | `tick` and `board-page` in the `parts` of `.agentic-lib/kit.json` | `/tick`, `/board-page` | `add tick board-page` |

`init` and `add` are commands of agentic-lib ("Read first"). `.agentic-lib/PARTS.md` says what each part needs from a person.

**When to move up.** To 2, when one batch of `/do-next` has reached `main` with no repair by hand. To 3, when a push or a deploy takes longer than the tasks that it carries. To 4, when tests on this computer fail on timeouts, or when work must go on while it sleeps. To 5, when a second product starts. To 6, when the commands must come from a phone. A repository whose `NEXT.md` has the line **The board is in** is a build repository, and its level is that of its supervisor. Levels 4, 5 and 6 each work without the ones between: a repository that stands alone can have cloud workers and a tick.
