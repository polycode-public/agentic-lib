---
name: unblock
description: Test every blocked, machine-ask and human-driven row of NEXT.md, correct stale ones, ask the operator the open decisions and print the commands that move a row. Invoke when the operator says "unblock", "what do you need from me" or "what can I run", or asks whether the blockers are still true.
---
<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# unblock

A blocker is a claim about the present. This skill tests each claim, corrects the board, and then gives the operator only what moves a row. `/refine` Pass 5 tests the same claims before a wave.

## When it runs

- At the end of every `/board` render, after the write-back and before `/compact-ready`.
- At the end of every `/iterate` cycle, through that cycle's `/board`.
- When the operator invokes it.

## 1. Read

Read `NEXT.md` in full. After a `/board` render, take the rows that it showed. When the operator invokes this skill, take every roadmap. The rows are those under `## Machine-ask`, `## Human-driven` and `## Blocked`, and each in-flight row that one of them names as its blocker.

## 2. Test each row against evidence

Name the evidence for each row. Never mark a row current from memory. `<repository>` is the short name in `repositories.toml` of the row's repository, and `<owner/name>` its `github`.

| The row waits on | Read |
|---|---|
| Another row | Is it on `NEXT.md`, or open in its plan? |
| A date | Today's date |
| A merge or a deploy | `bin/merge find <branch> --repo <repository>`, `gh run list -R <owner/name>` |
| A secret or a variable | `gh secret list -R <owner/name>`, `gh variable list -R <owner/name>` |
| A GitHub setting or an issue | `bin/state issues`, `gh api repos/<owner/name>/...` |
| A message or a reply | The inboxes, the repositories and the mail connector |
| A console value | The API or CLI first |
| A third-party release | The registry, for example `bin/in app npm view <package> <field>` |

Each row then has one result:

- **Current**: leave it.
- **Stale**: the blocker cleared or the ask was answered. Remove it. A row with no live blocker moves to its class's section.
- **Wrong class**: move a row that a session can now drive to `## Machine-ask` or `## Machine-only`. Move an answered `machine-ask` row to `## Machine-only`.
- **Splittable**: part can run now. Split it as `/refine` Pass 4 says.
- **Unknown**: the read needs a login or a console. Say what would settle it.

Read-only commands need no approval. This pass writes nothing to AWS, GitHub settings or a vendor, and changes no issue during a render.

Ask for a login only on evidence. Run a command of that service that only reads first, such as `aws sts get-caller-identity` or `gh auth status`. When it fails, run the login as its own command.

A write to a cloud account that the permissions allow gets no `!` block. Say what it changes, and on the operator's yes run it and report the result.

## 3. Sort what the operator can move

Ask the operator everything that an answer can move. A question comes only from a row under `## Machine-ask`, `## Human-driven` or `## Blocked`, and names it. Never ask whether to start a ready task or a task held in a plan, also one that this session wrote. With no question, print none.

Make three lists, ordered by the number of rows that each item unblocks:

- **Decisions**: a choice between named alternatives, with the context and a recommendation.
- **Approvals**: a step that waits only for the operator's yes, such as a release or a write to a vendor.
- **Commands**: an action that the policy denies or that needs the operator's identity, done by one command.

**Ask ahead.** A row that reaches its approval some tasks later is still asked now, and the answer goes on the row.

Leave out a row whose only wait is a date, a third party or a machine step. Leave out a choice already built and a recommendation already followed. Never ask again what `NEXT.md` or a plan records. A question about money states the amount.

## 4. Ask and print

**Decisions and approvals.** With the operator present, use `AskUserQuestion`, at most four to a call. Each question stands alone, names the row and puts the recommended option first. Put approvals of one kind in one question with `multiSelect`. During an unattended tick, print them as a numbered list and carry on.

**Commands.** Print each in full, in its own fenced block with the `!` prefix, with one line above that says what it unblocks. Print only a command that can run now with no condition. For a console walk-through or a physical step, name the exact action with its URL.

## Quick wins: `/unblock quick wins`

Run steps 1 and 2. Then rank every item that the operator can move by the time to close it, fastest first:

1. A yes to what is built or recommended.
2. One word of go for a command that the session runs.
3. One console action under a minute.
4. A read of one page and a word back.
5. A choice and one short message.
6. A walk-through of several steps.
7. A block of the operator's presence.

In a tier, the item that unblocks more rows comes first. Present the top half (round up) as one numbered list: the row, the question or action, and what it unblocks. Ask and record as steps 4 and 5 say. Leave out what no answer can move today.

## 5. Record

An answer goes onto `NEXT.md` in the same turn:

- Delete the operator's row when the answer closes it, and write the decision with its date into the row that it unblocks.
- Move that row to its class's section.
- Add a machine row for work that the answer creates.
- Write an approval given ahead into the row that needs it, with date and scope. Remove it from the blocker and Owner lines, and from the plan.
- An approval that the operator keeps makes that step human-driven. Split the machine part out.

Run `node --test test/kit/next-shape.test.mjs`, commit `NEXT.md` alone and push (`git push origin main # this repository`). A public repository names a security finding by its id only.

## Output

One line first: the rows moved, questions asked and commands printed. Then:

1. The rows moved, one line each, with the evidence.
2. The Unknown rows, with what would settle each.
3. The commands, then the decisions.

Say nothing about a current row.
