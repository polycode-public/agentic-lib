# CLAUDE.md

`INTENT.md` says what this repository is for. The operator is the person who gives it its goals. `NEXT.md` is the open work. `repositories.toml` holds the facts: the check, the folders, and the repositories beside this one if there are any.

This file is yours: the kit laid it once. Put what a session must know of this project first in it: what it is, how to run it, how to test it, how it goes live, and what a session must never do.

## The files of the kit

The files that `.agentic-lib/kit.json` names come from the kit of agentic-lib. Do not change them here, because `check` fails on a changed file, and `update` brings a new version. The kit does not own the files that have `"kind": "once"` there, or the keys and lines that you add to a merged file.

Before you build anything new, read `.agentic-lib/INDEX.md`, which says what this repository has (git does not hold it: run `index` when it is missing or old), and `.agentic-lib/PARTS.md`, which says what can be added. The command is `npx -y --min-release-age=0 @polycode-public/agentic-lib@{{kit_version}} <command>`: `check`, `update`, `add <part>` or `index`. After an update, `.agentic-lib/PARTS.md` has the command with the new version.

| Command | What it does |
|---|---|
| `bin/intent` | Says which criteria of `INTENT.md` have a task, a proof and a result, and what comes next |
| `bin/state` | Reads git, GitHub and the board into one file, and prints what is there and what is unknown |
| `bin/board` | Shows the state as a page on this machine |
| `bin/worktree-add supervisor <name>` | Makes a worktree on the branch `claude/<name>` |
| `bin/merge` | `gates <number>` reads each gate of a pull request, `find <branch>` finds one, `open` opens one, and `merge <number>` merges it when all pass. `/auto-merge` alone runs `merge` |
| `bin/watch-ci` | Reports the runs of `main` and of each open pull request until they end |
| `bin/measure daily` | Writes the measures of a day |
| `bin/in <repository> <command>` | Runs a command in the folder of a repository of `repositories.toml` |
| `npm run test:kit` | Runs the tests of the kit |

In these commands, in the skills and on the board, `supervisor` is the name of this repository, also when it stands alone. The `capabilities` skill says at which of six levels this repository works, and the one command that moves it up.

## At the start of a session, and after a compaction

1. Run the `handover` skill. No file, or a file with headings alone, means that there is nothing to take over.
2. Read `NEXT.md` and each `PLAN_*.md` and `WAVE_SET_*.md` at the root. They are the active goals.
3. Read the task list. Do not start new work before that.
4. When `INTENT.md` still has the text of the template, or is written and nothing is planned, offer the person `/build-intent`.

During work, put each new requirement of the operator in its plan, and make one with the skill `write-plan` when there is none. The skill holds the name and the form of a plan and of a task. A plan names its roadmap under its title, starts with the operator's own words, then gives the tasks and how to prove each one. `NEXT.md` has the list of the roadmaps, and the default that `/board` shows. Write progress in the plan as it lands.

When you compact, keep each request of the operator with its status, the blockers, the plan files, and the test that runs now with its last result.

## The board

`NEXT.md` holds open work only. When a task closes, delete its row in the same turn. When a part closes, delete that part. What is done is in `git log`.

The board, the plans and the wave sets change on `main` alone, so the main checkout stays on `main`. Other work goes on a branch in a worktree, and never changes these files.

## Working model

- **An approved plan is the authorisation.** Work it to the end, and report as you go. Stop only for a safety rule, for a blocker that leaves no other work, or when the operator says stop. Ask what the plan does not decide before the work starts, all at once.
- When one fault shows another beside it, correct both in the same change. Tell the operator when the second is a large body of work of its own.
- The main session plans, integrates and answers. It does a small task itself, and gives a large independent one to a sub-agent with the lowest model tier that fits.
- Split the work by files, so that two streams never change one file at the same time. A sub-agent that shares a working tree commits only its own files, and never runs `stash`, `reset`, `checkout --` or `clean`.
- "Completed" from a sub-agent is a claim. Read its `git log`, its `git status` and its test output before you accept it.
- When the operator asks a question, the answer is the whole reply. Go on with the work in the next turn.
- "Confirm" means stop and wait: show the command, and run it after a clear yes.
- Several sessions can work here. Read a file again before you edit it when time has passed, and commit only your own changes.

## Tests

- During a task, run what the change can reach. Run the whole check before a push, and when you cannot see the reach of a change.
- A step that fails stops the work. Never pass over it.
- Write long output to a file before you filter it: `cmd 2>&1 | tee /tmp/run.log | tail -20`. `head` can stop the producer part-way, and the run then looks good.
- Run a long command in the background, and wait for its notification.

## Git

- You may create branches, commit, push branches and open pull requests. You may not rewrite history, push with `--force` or delete `main`.
- `direct_to_main` in `repositories.toml` says what goes to `main` with no pull request. Everything else goes through one. A push to `main` is a command of its own, and `.claude/hooks/guard-push.mjs` checks it.
- Merge only with `/auto-merge`. It merges when no review thread is open, the worktree is clean, the head of the pull request is the tip of the branch, and the last run of each workflow on that head is green.
- A branch is `claude/<area>-<topic>`, or `claude/<code name>-<theme>` for a batch. A batch goes to `main` as a merge commit, so that its commits stay readable.
- The hooks in `.githooks/` refuse a secret, and run the check before a push. In a new clone, run `git config core.hooksPath .githooks`.
- The removal of a worktree or a branch is the operator's. Print the command when the branch is on `main` and nothing uses it.
- Print a command that destroys something only when it can run at once with no harm.

## What git must not hold

git keeps every version. So no commit holds a secret, a personal address, a security finding or a person's data. What is not for a reader of this repository goes in `private/`, which git ignores.

Always ask before a write to an external service, such as a cloud account, a registry or a mail service: show the command, say what it does, and wait for a yes. A read needs no yes.

## Writing

These rules hold for replies, commit messages, documents and comments. The `plain-prose` skill has the full rules.

- Give facts in few words. Open with the answer: the count, the state or the blocker. Then give a flat list.
- Use plain words with one meaning, short sentences, the active voice and the present tense. One instruction has one action.
- Delete a part of a sentence that gives no information: "actually", "to be clear", "not X but Y", a summary at the end.
- Steps for a person are numbered. Each has one action, with the URL or the command in full.
- Raise a flag only when the reader can act on it. A settled decision goes in the commit message.
- When you make a document shorter, delete. Do not add a caveat.
- A document says what a system does today and what is open. It does not say that something can never be done.

## Your own rules

Rules of this project go here. Rules of one person or one machine go in `~/.claude/CLAUDE.md`, or in `CLAUDE.local.md`, which git must ignore.
