---
name: compact-ready
description: Save the session's live work into commits and the handover file, then answer yes or not yet for /compact, /clear and a restart. Invoke when the operator asks "compact ready", "can I compact", "can I clear" or "can I restart", at the context limit, after a verified merge and after each /board render.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# compact-ready

A compaction keeps a summary, `/clear` keeps nothing, and a restart ends the process. This skill puts what a later turn needs into commits, `NEXT.md`, the plans and the handover file. `/handover` reads the file afterwards. This skill destroys nothing: never stop a process, remove a file, push code or merge.

## At the context limit

On the laptop the hook `.claude/hooks/compact-ready-at-limit.mjs` asks for this skill once, when 100,000 tokens remain before the automatic compaction's window ends (`compact_ready_remaining` in `repositories.toml` changes that). The automatic compaction comes soon after, and what runs goes on through it.

1. Do sections 1 to 3 at once. Wait for nothing: an unfinished item goes into the file as it is, with its next step.
2. Read no large file or log.
3. Skip section 4. Reply with one line and go on with the work.

## 1. Gather

Run `.claude/skills/compact-ready/gather.sh`. It reads every repository of `repositories.toml` and prints what is not quiet. That is uncommitted files, commits not on origin, worktrees, open pull requests, runs in progress and the state of the handover file. Read an `UNKNOWN` line again by hand. In the commands below, `<checkout>` is `.` for this repository and `../<folder>` for one beside it, with its `folder` in that file.

Then take from the session what no command shows:

- Each background command, Monitor and sub-agent (`TaskList`), and each wakeup, `/loop` and job (`CronList`).
- When the part `cloud-workers` is added, each cloud worker with a task.
- Each request, decision, rule or source that the operator gave in chat and that no file holds.
- Each scratchpad or `/tmp` file that a later step needs.

## 2. Save

| Found | Measure |
|---|---|
| Your own uncommitted files | Commit them, or name them in the handover file as left on purpose. Leave another session's files |
| Commits on `main` not on origin | Push as its own command (`git -C <checkout> push origin main`), when `direct_to_main` in `repositories.toml` allows the files |
| A sub-agent in an edit | `SendMessage` it to commit and report |
| A sub-agent's work not landed | Land it: one commit for each row, then `git -C <checkout> diff <agent-branch> <batch> -- <files>` is empty |
| A merge between gates and verification | Finish it first |
| A `NEXT.md` row whose state changed | Write it back, run `node --test test/kit/next-shape.test.mjs`, commit, `git push origin main # this repository` |
| A request, decision, rule or source of the operator | Write it, in the operator's words, into its row, plan or memory |
| A scratchpad file that a later step needs | Copy it under `target/` of this repository |

## 3. Write the handover file

It is one file, rewritten in place. It holds ids and paths, so the `visibility` of `[supervisor]` in `repositories.toml` says where it is, and `gather.sh` prints its path:

- `private`: `sessions/HANDOVER.md`, in git.
- `public`, or no value: `private/sessions/HANDOVER.md`, which git ignores. It is on this machine alone.

**What goes in:** only what is live now and is not on `NEXT.md`. A step of a board task goes into its row. The reader has no memory of this session, so give each id, path, commit and command in full, and say what to do when the thing ends. Leave out each question or suggestion that the session raised itself.

```
# Handover

Written <date>T<time>Z. It holds only what is live and has no board task.
A path is from the root of this repository, unless it is absolute.

## 1. Running
<label, id, start in UTC, log, how its end shows, what to do then, the command that starts it again>

## 2. Batches
<repository, branch, worktree, tip; the next steps in order, to the merge and the proof>

## 3. Operator steps open
<each step in full, with its URL or command>

## 4. Paths
<each file that a later step needs>

## 5. First actions
<numbered; the loop's command first when one runs>
```

A section with nothing live is empty. When all are, write the headings alone with no other line.

Commit and push the file when it is in git, then run `gather.sh` again. Its last line must say `committed and pushed`, or `not in git` for a public repository. Each thing that it lists must be in the file or on `NEXT.md`. Then print the whole file. When `/board` runs this skill, print only the path and commit.

When the part `board-page` is added, run `bin/publish-board` last. When it fails, say so in one line and go on: the page is never a cause of `not yet`.

## 4. Answer

Print one line each for `/compact`, `/clear` and a restart: `yes`, or `not yet: <cause>`. The answer is true at the moment that it is printed. "Yes after <action>" is `not yet`: do the action, gather again and answer.

| Cause of `not yet` | `/compact` | `/clear` | Restart |
|---|---|---|---|
| A sub-agent is in an edit with work not committed | x | x | x |
| A merge is between its gates and verification | x | x | x |
| A question dialog is open | | x | x |
| A local command or sub-agent holds progress that takes over 10 minutes to repeat (name it, the minutes done and the expected end) | | x | x |

Nothing else is a cause. A pull request in CI, a deploy, a Monitor and a pending yes go on unaided, and the file names them.

For each `yes`, print the line for the operator to run, in a fenced block:

- `/compact Keep every operator request and decision, and what changed since the handover file was written. /handover reads the handover file next.`
- `/clear`
- Restart: close Claude Code, then run `./ccode` in this repository. Never print `claude --continue` or `--resume`.

For a `not yet`, print no line. After a merge or a board render, these answers are the last thing in the reply.
