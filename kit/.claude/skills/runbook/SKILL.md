---
name: runbook
description: Keep the operator's runbook, the one list of the operator's outstanding steps, and give the steps of one task on request. Invoke when the operator asks for the runbook, "what do I have to do", or the steps for a task.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# Operator runbook

One file, always at the same path in this repository. The `visibility` of `[supervisor]` in `repositories.toml` says which:

- `private`: `operator/NEXT_OPERATOR_RUNBOOK.md`. Commit it after each rewrite, with the subject "Operator runbook of <yyyy-mm-dd>".
- `public`, or no value: `private/operator/NEXT_OPERATOR_RUNBOOK.md`, which git ignores.

Create it when it is missing. Never write a dated runbook: two copies make the operator read the stale one.

The file holds tasks, not steps. Steps are given on request, for one task at a time, because written steps go stale.

## Sources, in this order

1. The runbook file, when it exists.
2. `NEXT.md`.
3. The inbox (`~/.claude/inboxes/{{folder}}.md`), when this machine has it: decisions and cool-down markers not yet on the board.

## Verify before you carry a task

A board says what a session believed when it last wrote. Check each task against the live source: GitHub for secrets, variables, pull requests and runs, the mail connector for messages, the registry or console for what is published or deployed. Where the board and the source differ, the runbook states the live finding and says that the board is behind.

## Web-check every entry when you write it

Search the web for the current procedure: the provider's page, the form name, the permission names, the fee. Record what you checked, the URL and the date in **Checked**. An entry with no **Checked** line is not finished.

## Entry format

The operator's own inputs come first, so that they can gather them before they start.

```markdown
### <Letter>. <Row id> — <what it achieves>

**You supply** — <each value that only the operator holds, or "Nothing">
**Sign-in** — <service, account, second factor, and whether the agent can hold the session>
**Where** — <every URL, verbatim, no placeholders>
**Done when** — <one condition that another person can verify>
**Checked** — <what was verified, the source URL, the date>
**Driver** — browser-agent | operator | either
```

- **You supply** names a secret and never reproduces it.
- **Sign-in** names the second factor.
- **Where** has no placeholder. Find the account name from the registry or console.
- **Driver** is `operator` when a secret shows on screen, when a payment or credential is entered, or when the action changes a public register.

## Steps, on request

Give the steps when the operator starts a task, from the entry and a fresh look at the live state. Number from 1, one action each. State the ownership once at the top. Give each URL or command verbatim. Name any other task by what it is.

When a browser agent drives, each step is at most three minutes of work and ends with a read-back of the page. The agent stops and reports before the next step. A sign-in, a second factor prompt and a form are three steps.

## Feed deviations back

When a step does not match what the page does, correct the runbook in the same turn:

1. Record what the page said, verbatim.
2. When the procedure changed, do the web check again and update **Checked**.
3. When it blocks the task, move the blocker into **You supply** or **Sign-in**.
4. When it closes the task, delete the entry and record the outcome in the coverage table.

A recorded stop is usable. A guess is not.

## Consolidating dated briefs

Each folded-in brief gets a row in the closing coverage table: row id, outcome and present location. Name a brief whose rows are all closed as closed. Put a `> **SUPERSEDED by NEXT_OPERATOR_RUNBOOK.md**` banner on each dated file. Delete one only when the operator says so.

## Structure of the file

```markdown
# Operator runbook

<One line: the count of open tasks, and the single blocker if there is one.>

## State
<Only what changes what the operator does.>

## By urgency
<Dated items first, then the rest, each with its task letter.>

## Tasks
<Entries.>

## Queued behind machine work
<One line each.>

## Order for a browser session
<Short and reversible first, the irreversible one last.>

## Coverage
<Each row of each dated brief, with its outcome.>
```

## Messages to sessions

Work items belong in `NEXT.md`, messages in the inboxes. When a session needs to act (a row unblocked, a board that differs from live state), append one `[unread]` block to its inbox. Check for a cool-down marker first, and say in the block that it is for after cool-down.

## Style

The answer, then the list. Cut any part that states no fact. An entry lets the operator act with nothing to look up.
