---
name: write-plan
description: Write a new PLAN_*.md at the root of this repository, or add a stream or tasks to one, in the form that the board, /wave-set, /plan-review-loop and /build-intent read. Invoke when the operator asks for a plan, a PLAN_*.md or "plan docs", gives a new goal that no plan holds, or asks to rename, split or join plans.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026-2027 Polycode Limited -->

# write-plan

A plan holds the operator's goal, the facts, the design and the tasks. `NEXT.md` holds only what is in motion. Load the `plain-prose` skill before you write.

## 1. Find the place

1. Read the title and the status of each `PLAN_*.md`. When one holds the goal, add to it. Two plans never hold one task.
2. Name the file, at the root of this repository:

   | This repository | The name | Example |
   |---|---|---|
   | Stands alone: `repositories.toml` has `[supervisor]` and no other table | `PLAN_<SUBJECT>.md` | `PLAN_REPAIR_CAFE.md` |
   | Has products beside it | `PLAN_<REPOSITORY>_<SUBJECT>.md`, or `PLAN_<REPOSITORY>.md` for the main plan of a repository | `PLAN_APP_SEARCH.md`, `PLAN_SUPERVISOR_BOARD.md` |

   `<SUBJECT>` is one to four words in capitals, with `_` between them. `<REPOSITORY>` is the short name in `repositories.toml` of the repository that the plan is about, in capitals, with `_` for each `-`. When a repository that stood alone gets its first product with no such move, rename its plans (`git mv <old name> <new name> # this repository`), and correct each row and wave set that names one. When it gets a supervisor, `/spawn-repository` moves its plans there and gives them these names. A repository whose `NEXT.md` has the line **The board is in** holds no plan: write it in its supervisor.
3. A repository that is not in `repositories.toml` gets its table there first.
4. A strategy with no task in delivery goes in `plans/strategy/`, with the same form of name.
5. A goal of more than about 12 tasks is several plans: a main plan with the decisions, the order and the proof of the whole, and one plan for each stream. Each stream owns its files, so that lanes can build at the same time.

## 2. Get the facts

1. Read the `CLAUDE.md` of the repository that the plan is about, and its `orient-*` skill when there is one.
2. Read the code and the documents that the goal touches. Run the tests, and try a claim before you write it as a fact.
3. Give each fact its evidence: a file, a command or a commit, and the date when it can change.
4. Look for what exists already (`/capabilities`).

## 3. Write

The line under the title is `**Roadmap**: <name>.` `NEXT.md` has the names under `## Roadmaps`. With no such section, leave the line out. Take the roadmap of the plans that share the goal. When it is not obvious, ask the operator: a name of the list, or a new one, which gets its line in `NEXT.md` in the same commit.

Then the sections, in this order. Programs read the roadmap, `## Status` and the task lines.

| Section | What it holds |
|---|---|
| `## Operator assertions (verbatim)` | The operator's words, each as a quote with `(operator, <date>)`. Never change them |
| `## Status` | One paragraph: what is started, and what holds the rest. A new plan says "Held off the board until the operator says start." |
| `## Goals` | Outcomes that the operator owns, each with a way to see that it is reached |
| `## Where it stands` | The facts that shape the tasks, with their evidence |
| `## The design` | The decisions, each with its reason in one sentence. A choice that the operator can change goes in a table with its default |
| `## Tasks` | The task lines. In a main plan, the order comes before them |

A small plan leaves out a section that would be empty, but never the first two or the last. The plan of `/build-intent` also has the sections of `.claude/skills/build-intent/forms.md`.

**A task is one line:**

```markdown
- [ ] **WEB2. The page is right on a phone.** Small screens, a keyboard and a screen reader. **Proof**: the journey `opening-hours` passes at both widths. **Follows**: WEB1. **Owner**: Claude Code. **Model**: Sonnet. **Size**: ~4 files. **Repository**: supervisor.
```

- **The label** is two to six capitals and a number. A stream has letters of its own that no other plan uses. A label is never used again for another task.
- **Proof** is something that a person or a program can see: a test with a seeded fault, an address that answers, a second run that changes nothing.
- **Follows** names only the tasks whose result this one needs, with `; ` between them. Leave it out when there is none.
- **Owner** is `Claude Code` or `Operator`. **Model** is the lowest tier that fits. **Size** is a count of files. **Repository** is a short name of `repositories.toml`.
- A step for a person is named in the task, or is a task of its own when another task waits on it.
- A task never waits on a date. It waits on a task, a person or a result.

**What a plan leaves out:** the story of a finished task, rejected options, a personal address, a secret and a security finding.

## 4. Check

1. `node --test test/kit/plans.test.mjs` checks the names, the roadmaps, the fields, the labels, each `Follows`, and that no tasks wait on each other in a circle.
2. Read each task as a worker that knows nothing else. A task that needs the conversation is not finished.
3. `bin/state board --roadmap all` prints the plan with its roadmap and its open tasks.

## 5. Finish

1. Commit the plan, and push it to `main` (`git push origin main # this repository`). A plan needs no pull request.
2. **A plan starts nothing.** No task goes on `NEXT.md` before the operator says start. In `/build-intent`, the answer to its question is that start.
3. A plan of more than a few tasks goes through `/plan-review-loop` before anyone builds it.
4. Tell the operator the plans, the order, what the reading found, and only the decisions that hold a task, each with its default.
5. After the operator's start, `/wave-set` makes a set of the tasks. A closed task gets `[x]` in the turn that closes it.
