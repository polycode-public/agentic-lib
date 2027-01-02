---
name: cloud-supervisor
description: Talk the operator through the set-up of the supervisor in the cloud, one step at a time — check the wave set and the product, make or switch on the two cloud tasks (the tick and the worker) after one yes, give the operator the press that starts the set, follow the set to its merge, and switch both tasks off. Invoke as /cloud-supervisor [<wave set>], as /cloud-supervisor stop, or when the operator says "cloud supervisor", "start the supervisor in the cloud" or "run the set with the laptop shut".
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026-2027 Polycode Limited -->

# cloud-supervisor

The supervisor in the cloud is two cloud tasks of claude.ai, and no session that a person keeps open:

- **`supervisor: tick`** starts on a command on `main`, on a worker's push, and once an hour. It does one tick
  (`.claude/skills/tick/SKILL.md`) and ends.
- **`supervisor: worker`** starts when a tick writes a task file. It builds one task
  (`.claude/skills/tick/worker.md`), pushes one branch and ends.

Run this skill in Claude Code on the laptop. After step 3 the laptop can be shut.

`<product>` is the short name of the product in `repositories.toml`. When that file has the table `[supervisor]` alone, this
repository is its own supervisor: `<product>` is `supervisor`, its checkout is `.`, and each cloud task has one source. The
checkout of another product is `../<folder>`. `<github>` is the value `github` of the product.

## The settings

Each one is a key of the table `[supervisor]`. Read them there. Ask the operator for one that is missing and has no default,
and offer to write it there. In a public repository the operator can keep the environment's id out of git: give it with
`--environment` each time.

| Key | What it is | With no key |
|---|---|---|
| `cloud_environment` | The `env_` id of the claude.ai/code environment that both tasks run in. The page of its settings asks for `/environments/env_...`, and a task that `RemoteTrigger` `list` shows has it too | The id in `.claude/skills/new-cloud-session/environment.txt`, which the part `cloud-workers` keeps. With no such file, ask |
| `cloud_tick_model`, `cloud_worker_model` | The two models | `claude-haiku-5-5` and `claude-sonnet-5-6` |
| `cloud_minute` | The minute of the hourly run of the tick, `"0"` to `"59"` | `17` |
| `board_page` | The address of the board page, when the repository has the part `board-page` | Step 3 uses GitHub's form. With the part, ask |
| `claude_app` | The page where a person gives the Claude GitHub App a repository | `https://github.com/apps/claude/installations/select_target` |

## How to talk

- One step in each reply. Say "Step n of 5" and its name, then what is true, then the one thing that the operator does. Wait.
- Name a button only by the words in this file or in a screenshot of the operator. At another screen, ask for a screenshot.
- Run this skill again at any time. It reads what is there and goes on at the first step that is not done.
- **Never make the command of step 3, in any way.** It approves a merge that can deploy to prod, so it is the operator's.

## Step 1 of 5: the check

The set is the name in the arguments, or else the one that `bin/lane state` names. Read these together:

| Check | Read | When it fails |
|---|---|---|
| The set can run in the cloud | `bin/lane state` names it, and each task is `new` | Its `WAVE_SET_<NAME>.md` needs `## Briefs`, and must be on `main` of this repository |
| It may merge there | The document has `Merge in the cloud: <product>`, for one product with no `own_merge_gate` | Ask the operator before you write that line |
| The operator's command counts | `people` in `.agentic-lib/allowed.json` has the GitHub login of the operator, on `main` | Ask for the login. The operator decides who is in that list |
| No cool-down | `grep -n "^\*\*COOL-DOWN is on since" NEXT.md` finds nothing | Stop. `/wake` is the operator's |
| No old command waits | `bin/tick commands` says `no open command` | Show it. The first tick would do it |
| The settings | The table above | Ask for what is missing |
| The Claude GitHub App has this repository and the product | `node .claude/skills/cloud-supervisor/calls.mjs access <product>` | It reads GitHub first. An owner of an organisation can see whether the app has each repository, and on GitHub Enterprise Cloud the audit log names each one that it got in the last three months. When it says `no visit is needed`, ask for none. Else it prints the steps of one visit. Give them with the question below, and the word of the person is the check |
| The two cloud tasks | `RemoteTrigger` with `list`, against `made.json` in this folder | A task that is gone from claude.ai: put `null` in its `id` and empty its `events` in `made.json`. A task with the name `supervisor: tick` or `supervisor: worker` and with this repository as its first source that `made.json` does not have: write its id there, and ask the operator which events its page shows. Never make a second one |

`RemoteTrigger` is a tool of Claude Code. Load it with ToolSearch. When this session does not have it, say so and stop.

Correct what a document of ours has wrong, and read again. Then show in a few lines: the set, its tasks and its product,
what step 2 makes or switches on, the environment and the two models, and that step 3 lets the cloud merge to `main`, which can
deploy the product to prod. When `access` printed steps, give them here, before the question, so that the person goes to GitHub one time.
Ask one question, in a paragraph of its own: are both repositories saved there, and may I make and switch on the two cloud tasks? With no visit to do,
ask the second half alone.

## Step 2 of 5: the two cloud tasks

After the yes:

1. Print the calls: `node .claude/skills/cloud-supervisor/calls.mjs <product>`. Without a proof that the app has both, the program prints the steps
   and no call. Add `--app-has-them` only after the person said that the visit is done. When the wave table of the set names another
   model for the worker, add `--worker-model <id>`.
2. Send each call with `RemoteTrigger` in the printed order, with its `action`, `trigger_id` and `body` as they stand. When a
   call fails, stop there. Never send `create` or `create_webhook_trigger` twice: first read with `list`, or ask the
   operator what the page of the task shows.
3. After a call with `makes`, write the new id in `made.json` under that word at once, and put it in the calls that hold
   `<the id that the create call of the ... answers>`. After a call with `records`, add its second word to the `events` of its first
   word. The API lists no events, so this file is the only record of them.
4. Read both tasks with `get`. Each is `enabled`, has the sources that the calls name, and has no connector in
   `mcp_connections`. The tick has the schedule `<minute> * * * *`.
5. Run `node --test test/kit/cloud-supervisor.test.mjs`, commit `made.json`, and push it as a command of its own:
   `git push origin main # this repository`.
6. With the part `board-page`, run `bin/publish-board`, so that the page has the set as it is now.

**403 `repo_access_denied`** at a `create` and **400 `github_app_not_installed`** at an event mean that the Claude GitHub App does not have
the repository that the call names, whatever the person saved. A public repository that the app
lacks can be read and not pushed to. Run `access` again and give its steps. A repository that
the page only offers in a search is not yet in the list. Then print the calls again and go on: what `made.json` records is not
made again, and the tick stays off until the last call.

Give the two links, `https://claude.ai/code/routines/<id>`, and go on to step 3 in the same reply.

## Step 3 of 5: the operator starts the set

**With the board page**, give these steps, with the name of the set in place of `<set>`:

1. Open the address of `board_page`, on the phone or the laptop.
2. Press "Start" beside `<set>`.
3. Press "Open GitHub's form". Leave "Send it with a token" alone: a command that a token wrote starts the work, but it does not
   approve the merge.
4. A new tab of GitHub has the file filled in. Press Commit there, to `main`.
5. Say "committed" here. Or shut the laptop: the rest needs neither the laptop nor this session.

**With no board page**, print the address with `node .claude/skills/cloud-supervisor/calls.mjs form <set>`, and give these steps:

1. Open the address, signed in to GitHub with the login that is in `people`. It is GitHub's own form for a new file, and it has the
   command filled in. Change nothing.
2. Press Commit there, to `main`. A pull request in its place does not start the set.
3. Say "committed" here. Or shut the laptop: the rest needs neither the laptop nor this session.

Each address makes one command. When the file is there already, print a new one. Never open the address yourself and never press
Commit.

When the operator committed before step 2 was done, the command waits on `main`. Finish step 2, then send `RemoteTrigger` with `run` for the tick once.

Before you say that the laptop can be shut, read what runs on it (the file that `bin/state handover` names), and name what would stop.

## Step 4 of 5: follow it

Read at each word of the operator, or every 5 minutes with a background command. Show one line for each stage that has its
evidence, with its time.

| Stage | Evidence |
|---|---|
| The command is on `main` | `git fetch -q origin main && git log -3 --format='%h %ad %s' origin/main -- commands # this repository` |
| The tick runs | `RemoteTrigger` with `list_runs` for the tick, and `get_run_log` for its words |
| The set is approved, the lane started | `bin/lane state` |
| The worker is done | `git -C <checkout> ls-remote --heads origin 'claude/<set>-*'` |
| The pull request, its checks | `bin/merge find claude/<set>-set --repo <product>`, then `bin/merge gates <n> --repo <product>` |
| Merged, and live | `gh run list -R <github> --branch main --limit 3` |

| What is seen | What to do |
|---|---|
| No run 5 minutes after the commit | `RemoteTrigger` with `run` for the tick. A tick that runs twice does nothing twice |
| The command is refused | `bin/tick commands` or its record says why, such as a login that is not in `people` |
| A question on the board | Show it word for word, with what a yes and what a no would change. The answer goes through "Answer" on the page. With no page, say back what you will record, and write it on the board after the operator's yes |
| The worker reports `not-done` | Read its report. A corrected brief needs a new start by the operator, because the messages changed |
| The merge is a question | Say which gate, with its line. `/auto-merge` on the laptop has the pull request |
| The operator wants it to stop | "Hold" beside the set, on the page. No other lane starts and nothing merges. With no page, `/cloud-supervisor stop` ends both tasks |

Do no work of the set here. A repair on the laptop takes away the proof that the cloud can do it.

## Step 5 of 5: prove it, and switch it off

1. Run the prod proofs of the set's document, on the laptop.
2. Switch both tasks off, as `/cloud-supervisor stop` does. An idle tick each hour costs tokens.
3. Do what the document has under "After the deploy", close its tasks in their plans, and take the row off `NEXT.md`. Delete the
   set's files under `tasks/` in the same commit.
4. Print the times: the command, the pull request, the merge, live.

## `/cloud-supervisor stop`

Print the calls with `node .claude/skills/cloud-supervisor/calls.mjs stop` and send them. Then read `RemoteTrigger` `list`: each task with the
name `supervisor: tick` or `supervisor: worker` and with this repository as its first source has `enabled` `false`. `made.json` can lack one,
such as a task whose id nobody wrote down, and the calls do not name it: switch it off with the same `update`. The tasks and their events stay, so the next set needs no new ones. Say what is part-way, from `bin/lane state`.
