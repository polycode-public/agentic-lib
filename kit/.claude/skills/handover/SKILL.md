---
name: handover
description: Take over the handover file at session start, after a /clear and after a compaction - check each item against evidence, do its first actions and delete what was taken over. Invoke on "take over", "resume", "read the handover" or /handover.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# handover

`/compact-ready` writes the handover file, and this skill reads it. `bin/state handover` prints its path: `sessions/HANDOVER.md` when `repositories.toml` says that this repository is private, and `private/sessions/HANDOVER.md`, outside git, for a public one. The file holds only what was live when it was written. Some of it is stale when a later context reads it.

**No file, an empty file or headings alone means that there is nothing to hand over.** Skip the rest, say nothing and go on.

## Which case this is

| Case | How to tell | What changes |
|---|---|---|
| New process | The session has just started, with no summary | Nothing |
| After `/clear` | The conversation is empty, the process is the same | Check section 1's items as after a compaction |
| After a compaction | The conversation opens with a summary | What the session started still runs |

After a compaction:

- **Start nothing twice.** Leave running an item that `TaskList`, `CronList` or the process table shows.
- **Read less:** the handover file, the inboxes, and the rows and plans that the file names.
- **The summary is newer than the file** where they differ and no evidence settles it. Write a request that only the summary holds into its row or plan now.
- **Keep the file.** Remove what is stale and correct what changed. An item that still runs stays.
- **Go on with the work.** The output is one line, unless an operator step is open.

## 1. Read

1. Pull this repository when the report says that origin has a newer file: `git pull --ff-only # this repository`.
2. Run `bin/state handover` and read its report.
3. Read the handover file, then `NEXT.md`, then each plan that the file names.
4. Act on each `[unread]` block of `~/.claude/inboxes/{{folder}}.md`, when this machine has it.

## 2. Check each item

Name the evidence for each item. The file's own words are not evidence. `<checkout>` is `.` for this repository and `../<folder>` for one beside it, and `<owner/name>` is its `github`, by `repositories.toml`.

| Section | Item | Evidence |
|---|---|---|
| 1. Running | A command, Monitor, sub-agent or wakeup | It ended with the old process. Read its log. When it finished, take the result. Otherwise start it again with its command, if still wanted |
| 2. Batches | A branch | The report's line for it; `git -C <checkout> log --oneline -1 <branch>` against the tip in the file |
| 2. Batches | A pull request or a run | `bin/merge gates <n> --repo <repository>`, which also says when it is merged or closed; `gh run view <id> -R <owner/name> --json status,conclusion` |
| 2. Batches | A wave set | The plan's Status and wave state lines |
| 3. Operator steps | A step | Its row on `NEXT.md`, and a sign in the repository that it is done |
| 4. Paths | A path | `[ -e <path> ]`. A scratchpad path of an old session is gone, so use the copy under `target/` |
| 5. First actions | An action | A commit, row or run since the file was written that has done it |

Each item is **current** (leave it), **stale** (remove it) or **corrected** (rewrite it with the new fact).

## 3. Take over

1. Do the first actions of section 5 in order, within their rules (cool-down, approvals).
2. Start again each wanted item of section 1, with its label.
3. Carry on each batch of section 2 with its next step.
4. Print each open operator step of section 3 in the first reply, with its URL or command.

## 4. Write back

1. Delete from the file each part taken over and each stale item. Rewrite each corrected item. An empty section keeps its heading.
2. When the file is in git, commit it with a message that lists the three groups, and push (`git push origin main # this repository`).
3. For a `NEXT.md` row whose state changed, write it back, run `node --test test/kit/next-shape.test.mjs`, commit and push.

## Output

One line first: the counts taken over, removed and corrected. Then, one line each:

1. Taken over, with the evidence.
2. Removed as stale, with the evidence.
3. Corrected, with the old and new fact.
4. The open operator steps, in full.

Leave out an empty group.
