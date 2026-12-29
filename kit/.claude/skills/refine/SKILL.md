---
name: refine
description: Check every open row of NEXT.md before a wave (references, brief, model, shared facts, human steps, dependencies), write it back and render /board. Invoke when the operator asks for a readiness, feasibility or context pass, or says "refine the board".
---
<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# refine

Five passes over `NEXT.md`, in the main context with no sub-agents, then the write-back and `/board`. A sub-agent reads only its brief. Each fact that it must find again costs tokens, and each wrong one costs a run.

## Before the passes

`NEXT.md` and the plans are here. The code that a row names is in the repository of its `**Repository**` field. Bring this repository, and each repository that a row names, up to date:

```bash
git fetch -q origin && git pull -q --ff-only origin main && git log --oneline -1 # this repository
git -C <checkout> fetch -q origin && git -C <checkout> pull -q --ff-only origin main && git -C <checkout> log --oneline -1
```

`<checkout>` is `.` when the row's repository is this one (`supervisor`), and `../<folder>` for one beside it, with its `folder` in `repositories.toml`.

Every check runs against those commits. A path in a row with no `../` starts at the root of the row's repository. A plan, a wave set and `NEXT.md` start here. Act on each `[unread]` block of `~/.claude/inboxes/{{folder}}.md`, when this machine has it.

## Pass 1: references

Check every path, symbol, line number, run id, issue number, plan section and external fact of every row.

- **Paths exist.** Loop over every backtick path, with `<checkout>/` in front. A missing file has usually moved: `find <checkout> -name '<basename>' -not -path '*/node_modules/*'`.
- **Line numbers match.** Check each with `sed -n '<n>p' <checkout>/<file>`. A row names the anchor text with the line. Correct the number, never the anchor.
- **Symbols exist.** `grep` each function, constant, variable, workflow job and input. Replace an old label of a row with the command or file that it stood for (`git log -S'<label>' -- NEXT.md # this repository`).
- **Counts are current.** Run each quoted count again and replace the number.
- **External state is current:** alerts, issue timelines, run jobs. Read-only reads need no approval. A cleared blocker moves the row up a section.
- **Wave set labels match their plan.** Each labelled row is in the plan's wave table under the same wave and lane, and the reverse. Never add a row or task to a set here. `/wave-set` and the operator do that. A plan whose rows have all left is a candidate for the archive.

Write each correction into the row as you go.

## Pass 2: feasibility

For each row that a sub-agent runs, read the code that it names. Put into the brief what the agent would have to find.

- **The method serves the goal and its consumer.** Name who uses the output. Rewrite a row whose wording contradicts its goal.
- **The mechanism is the one that the code uses.** Read the call site and name a mechanism that works, with the line. A test that the row asks for must reach what it asserts. A workflow's proof is a dispatch, not a unit test.
- **Diagnosis first when the cause is unknown.** The brief names the query or log that settles it, and the two or three likely causes.
- **The runtime that the agent finds.** A fresh worktree has no build output. `bin/worktree-add` links `node_modules`. The brief names the setup and build steps, and the formatter runs on the row's own files only.
- **Lint and format gates.** The brief names them, from the repository's `CLAUDE.md`. A workflow change carries a YAML parse.
- **What the change exposes.** A change that publishes an unfinished feature waits for its launch step. A public repository publishes on merge. The brief says what lands now.
- **Limits the change can hit:** a resource count, a concurrency group, a rate limit. Name the headroom.
- **A CI threshold** is set from runs on that job's runner.
- **The call site and the forbidden patterns:** file and line, and compatibility aliases, whole-tree formatting or broad ignore rules that the change could reach.
- **Shell scripts** name their runtime. On macOS `/bin/bash` is 3.2: no associative arrays, no `mapfile`. Ask for `bash -n` and `shellcheck`.
- **A new resource raises the counts in the tests that assert them.** Search for the count assertion and name the new value.
- **An allow-list in a test** names only the case that it exempts.
- **The model,** the lowest that fits: Haiku for a one-file edit or a dispatch-and-read, Sonnet for a bounded change against a pattern, Opus for a design or a change to deploy order and rollback. A row over about 25 files is two agents.
- **A parser brief** names one real input file and the expected result that the first test asserts.
- **The constants of a brief:** those of "Briefing a sub-agent" in `/do-next`, with no plan, label or date references in comments or test names. A brief that dispatches a workflow names the repository (`-R`) and the exact inputs.

## Pass 3: context

A fact from one row often serves another. Add it to each such row in one sentence, and name the other row.

- Rows that share a file or module say so in both places, so that one agent does them in order.
- Rows over the same data name the same facts once each.
- A row whose output another consumes names the shape that it writes and the row that reads it.
- A fact that removes a blocker or a sub-task rewrites the blocked row's line.

## Pass 4: split the human step out

A row that mixes a human step with machine work stalls at the human step.

- **The human row** is the smallest step that a person must take: a decision between named alternatives, a credential made in a console, a sign-in with a second factor. It names what to do, where, and where the result goes (for example a GitHub secret by name). It goes under `## Human-driven`, or `## Machine-ask` when a session drives it with the person present. Label it `O<row>`.
- **The machine row** keeps all that a session can build or verify without that step. It is `ready` unless it cannot proceed, and its blocker names only the human row.
- A row whose every step is human stays whole. A row whose only human step is the merge is machine-only.

## Pass 5: dependencies

Every "Blocked on …" is a claim about the present. Test each.

- **Live or stale.** It is live while its row is open, its date is in the future, or its outside event has no record. It is stale when the row closed, the pull request merged or the date passed. Remove a stale blocker.
- **Cycles.** Split the part that each row needs from the other, so that the chain runs one way.
- **Splittable.** Split a blocked row into a ready part and a blocked part (`ENG3a` builds, `ENG3b` proves).
- **Missing links.** A blocker that names a row that nobody wrote is a gap. Write the row, or rewrite the blocker.
- **A plan's dependency graph** changes in the same commit.
- **Wave order.** A row's wave is later than the wave of each row that it follows, or both are in one lane in order. No two lanes of a wave own one file. A row of a set that gained a blocker leaves the set: remove its label and its table entry, and say so in the commit.

Record the removed blockers, broken cycles and splits in the commit message.

## Write-back

Put `NEXT.md` in board order (in flight, machine-only, machine-ask, human-driven, blocked; in a section by size, fewest files first). Run `node --test test/kit/next-shape.test.mjs`. Make one commit whose message gives the corrections, decisions and splits, and push it (`git push origin main # this repository`). Then run `/board`.

## Required checks

A dispatched workflow's checks do not count toward a pull request's required checks. A required check comes from a push or `pull_request` run, skipped by `if:` when it has nothing to do.
