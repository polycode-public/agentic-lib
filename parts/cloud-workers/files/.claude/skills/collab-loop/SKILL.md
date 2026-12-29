---
name: collab-loop
description: "Start or steer the /iterate delivery loop so that the cloud workers of every product do the compute, and the laptop only coordinates, lands and proves. Each tick rebuilds its state from git, so it is safe to run again after a compaction, a restart or mid-loop. Invoke as /collab-loop [<wave set name>], or when the operator says \"collab loop\", \"offload to the cloud sessions\" or \"keep the laptop light\"."
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# collab-loop

`/iterate` with one change of shape: the cloud workers build the tasks and run the gates, and the laptop coordinates. The laptop is the
scarce part: several heavy gates at once slow it until tests fail on timeouts. A worker is a VM that never touches it.

The cycle, its order and its rules are those of `.claude/skills/iterate/SKILL.md` and, for a wave set, `.claude/skills/wave-set/SKILL.md`.
Read both. This skill changes only where the work runs and how the loop survives a compaction.

In this skill `collab-loop.sh` is `.claude/skills/collab-loop/collab-loop.sh` and `new-cloud-session.sh` is
`.claude/skills/new-cloud-session/new-cloud-session.sh`, both run from the root of this repository. Each command about a worker takes
`--repo <repository>`, the short name of its product. The products do not depend on each other, so each has its own pool, wave branch and
pull request, and one tick serves them all. In the git commands below, `<directory>` is the folder of the task's product.

Git is the channel, and the loop needs no other. Three parts of the kit add to it, and the text names each one where it matters:
`relay` (a worker's message wakes the loop at once), `tick` (the lock and the commands of the board page) and `board-page` (the page).
Leave out each step of a part that is not here.

## Where work runs

| Work | Where | Why |
|---|---|---|
| Build a task (code, tests, docs) | a worker of the product's pool | it has the product and the tools that its files need |
| The product's `check` and the other gates of its `CLAUDE.md` | a worker | no cloud credentials needed |
| Review of a diff | a worker that did not build it | read and run |
| Merging tasks onto the wave branch, resolving conflicts, the wave's gate | the integrator worker ("The integrator", below) | each landing costs the laptop several commands |
| Signing a landing, `NEXT.md`, plans, pull requests, `/auto-merge` | laptop | the coordinator owns them; commits carry the operator's signature |
| A read of AWS | a worker with `creds`, or the laptop | read-only, one hour |
| An AWS write, a proof on a live site, Claude in Chrome, anything the operator signs in to | laptop | the operator's access |
| A task in this repository | laptop, when it has no pool | `main` takes its files directly |
| A local sub-agent | laptop, when no worker of the product is there | each one adds Node and browser processes |

A task goes to the laptop only when its brief needs something in the laptop rows, or its product has no worker with a session. Say which.

## The state is in git

Nothing the loop needs lives only in this conversation. Every tick reads it back:

| Fact | Where it is |
|---|---|
| A worker's current task | `.collab/<codename>.md` on the work repository's `collab` branch, written by `new-cloud-session.sh post` |
| Its result | the branch `claude/<codename>-<row>` and the `Collab-Status` trailer of its tip |
| The worker's setup | the newest `claude/<codename>-setup-<sha7>` branch: `<sha7>` is the `main` it set up from |
| Landed or not | the content proof against the batch branch (`bin/state workers --repo <repository> --base <batch>`, column `landed`) |
| Rows, waves, gates | `NEXT.md`, `WAVE_SET_<NAME>.md` (state lines `building`, `landed`, `gated <sha>`) |
| CI and deploys | `gh run list -R <owner/name>`, `bin/watch-ci` |

So a tick never asks "what did I send?" It reads it. Run it after a compaction, a restart, or
on top of a loop already running, and it does only what the state still lacks.

```bash
bin/state workers --repo <repository> --base <batch-branch>
.claude/skills/collab-loop/collab-loop.sh load
```

## Prime (first run, or after a compaction)

1. `/iterate`'s "Before the first cycle". Read the wave set plan when
   one is named, and read only the board rows the loop dispatches: `grep -n '<row id>\|Wave set\*\*:
   <set>' NEXT.md`, then each row by its line number. Never read `NEXT.md` whole in the loop; a `/board` render still does. With none, the cycle is `/iterate`'s own, over the board's
   machine-only rows; `/wave-set` defines a set.
2. `ListAgents`. A restarted worker keeps its old session's name, so send to the `[ref]` of the
   newest live row of that name. A worker's session is named `<repository> <codename>`. A pool code name with no live peer has no session: print the
   `/new-cloud-session --repo <repository> <codename> --base <batch>` command for the operator, who signs in to start
   it, and carry on with the workers there are.
3. Run `bin/state workers --repo <repository>` for each pool in use. A worker whose `setup` is `needed` gets the setup task as the first
   task of its next queue, only when that queue also holds a real task ("Bring a worker up to
   date"). Never post or wake a worker for a setup task alone: an idle worker stays idle.
4. With the part `relay`, connect it, so that a worker's result wakes the loop at once (see "The relay" below):
   for each worker whose `collab` branch has no `.collab/relay`, run
   `new-cloud-session.sh --repo <repository> relay-register <codename>` after its key is on `collab`.
5. Arm the Monitors, once each (`TaskList` first; never two of one kind):
   - with the part `relay`: a Monitor with the command
     `node .claude/skills/collab-loop/relay-listen.mjs`. Arm it again on each expiry. Never a
     Monitor with a `ws` source: it puts each full frame into the context and acknowledges nothing;
   - the cloud watcher, `.claude/skills/collab-loop/watch-cloud.sh` ("The cloud watcher", below). It is the wake with no
     relay, and the fallback when the relay is down;
   - the CI watcher over `main` and the open PRs, while anything is in flight:
     `GH_REPO=<owner/name> bin/watch-ci "$PWD/target/watch-ci/<repository>"`, once for each
     product with work in CI (`/watch`).
6. Start the loop: `/loop` with `/collab-loop [<wave set>]` as the prompt and no interval. Monitor
   events and agent completions wake it; `ScheduleWakeup` at 1200 to 1800 s is the fallback.

## One tick

Run these in order, every wake. Each step is a no-op when the state already has its result.

**With the part `tick`, the loop takes the same lock as a tick in the cloud.** Do steps 1 to 4 of `.claude/skills/tick/SKILL.md` (`bin/tick lock`, then the open commands) before step 1 below, and its steps 6 to 9 (`bin/tick unlock`) after the last one; when the lock is refused, arm the wake and end the tick.

**With the part `tick`, a set that `bin/lane state` names runs in the cloud.** Dispatch and land none of its lanes here. Its questions on the board are this session's.

**A tick that ends while anything runs arms its wake first.** It re-arms each expired Monitor and
calls `ScheduleWakeup` (1200 to 1800 s) as the fallback. Without it the loop stands still and the workers idle.

1. **State.** `bin/state workers --repo <repository> --base <batch>` for each pool in use, and `collab-loop.sh load`. A worker with the status `unknown`
   was not read: its cause and its last good line are under the table. It can be busy, so send it nothing until
   a read answers.
2. **Setup.** A worker with `setup needed` gets the setup task at the head of its next queue, in
   front of a real task ("Bring a worker up to date"). A worker with no real task gets nothing.
3. **Land.** For each worker whose status is `done` and `landed` is `no`: `collab-loop.sh --repo
   <repository> fetch <codename> <row>` and read the diff and the report in the tip's body. Then hand the row to the
   integrator ("The integrator", below) and sign what it returns. With no integrator session, or
   for one row that touches no shared file, squash it here onto the batch worktree without
   `.collab/`, one commit per row with the why in its body:
   ```bash
   git -C <batch-worktree> merge --squash --no-commit refs/remotes/cloud-<codename>/claude/<codename>-<row>
   git -C <batch-worktree> reset -q -- .collab; git -C <batch-worktree> checkout -- .collab 2>/dev/null
   ```
   The commit uses this session's own trailers, never the worker's `Claude-Session`. Then the
   content proof: `git -C ../<directory> diff <cloud-ref> <batch> -- <its files>` is empty. A `wip` tip is not
   landed. A `not-done` tip is read: give the cause to the next task, or move the row to the
   laptop when the cause is in the laptop column. When a `not-done` tip holds a question, answer it in
   that worker's next task, under a new task id, or ask the operator when the decision is theirs.
4. **Re-sync.** After a landing, push the batch to every worker that will build on it next:
   `collab-loop.sh --repo <repository> sync <codename> <batch>` (fast-forward only). When the worker's copy of the
   batch has moved, push the new head under a new name, `claude/<batch>-<sha7>`, and name that as
   the base; never force-push a work repository.
5. **Dispatch.** Keep every worker busy: a worker that pushes `done` gets its next task in the
   same tick, before any landing that can wait. For each idle worker (status `idle`, or its last task `done` and
   landed), take the next item in this order and send it as a task:
   1. a gate of a batch that is about to be pushed, only when the operator asked for the split
      gate (see "Gates in the cloud"); by default the integrator runs the gate;
   2. the fixes for every red job of one CI round on the batch, as one task, so they ride one push
      (`/watch`, "Push discipline");
   3. the next machine-only task of the wave in board order whose files no running task touches. A
      task that has no `NEXT.md` row yet (a plan task of the set) gets its row in the same tick, in
      `## In flight`, with its worker named ("When a task goes on the board", under Rules);
   4. a review of a landed row by a worker that did not build it.
   Send each task twice: `new-cloud-session.sh --repo <repository> post <codename> <task-file>` (the record), then
   `SendMessage` to the worker's peer name with a short wake that names the file (`.collab/<codename>.md` on `origin/collab`). The task text is in "The task message" below.
   **Post a queue, never one task.** A worker's file holds its next two tasks or more ("The
   queue", below), so a finished task never waits for a tick.
6. **Stale.** A worker that is `stale` (no push 60 minutes after its task, `COLLAB_STALE_MINUTES`)
   gets one `SendMessage`: "Push what you have with Collab-Status: wip, then carry on." A worker
   still stale after a second interval loses the task: post it to another worker, and name the
   stale worker to the operator with its claude.ai/code session (Chrome shows it in the operator's
   Claude tab group; read only).
7. **Local.** Run only what is in the laptop rows, one heavy command at a time, behind one lock and with the Mac held awake:
   `lockf -k /tmp/{{folder}}-heavy.lock caffeinate -i bin/in <repository> <command>`. Before one, read `collab-loop.sh load`. When
   the load is over the number of cores or `CPU_Speed_Limit` is under 100, send the command to a worker or wait.
8. **Push and merge.** As in `/iterate`: the batch gets one push after its gates pass in the cloud, then `/watch`, `/auto-merge`,
   `/watch` over `main`, and the proof of the site when the product has one. After the pull request is open, push once per CI round
   (`/watch`, "Push discipline").
9. **Measures.** On the first tick of a UTC day, run `bin/measure daily`, and after a wave set is live
   `bin/measure set <NAME>`. Commit the new rows of `measures/`.
   With the part `board-page`, a tick that landed, pushed, merged or dispatched something ends with `bin/publish-board`,
   so that the operator's page is not older than the work.
10. **Board.** When a wave lands or a PR merges, `/board` with its write-back, then `/unblock`
   and `/compact-ready`.

## Gates in the cloud

By default the integrator runs the whole gate on its newest head ("The integrator", item 4), and no other worker runs a gate. Split the
gate across idle workers of the same pool, all on the same head, only when the operator asks for speed. Each part is a task with
`base: <batch>`, no code change, and the gate's output in the tip's body. Its branch is `claude/<codename>-gate-<name>-<sha7>`, so a
second run on a new head is a new task. The batch is gated when every gate task on its head is `done` with no failure. A failed gate gets
its fix as a task on the batch, then the gates run again on the new head.

**A wave that one worker built needs no second gate.** Its last task then names every gate, and the worker runs them on its tip. The
content proof of the landing shows that the wave's head equals that tip. A wave with the work of two workers or more merges tips
that nobody tested together, so its head gets the gate.

## The queue

A task file holds several tasks, in order, each in the form of "The task message", separated by a
line `---`. The worker does them in order and starts the next when it has pushed the last (the
`worker/WORKER.md`, "The task message"). Each task has its own branch. In a chain, the base of a
task is the worker's own branch of the task before it (`claude/<codename>-<row>`), so the chain
needs no landing between its rows.

- Keep two tasks or more in every builder's file. When a worker pushes `done`, append to its queue
  in the same tick; do not replace a task that it has started.
- Give a chain to one worker. Give tasks with no shared source file to different workers.
- Tasks that share only a list file (a catalogue, a table of names, a count in a test) run at the same time on different workers.
  Each brief says: add your entries alone, and keep a change of a count in a commit of its own. The integrator keeps the entries of
  both sides, and takes each count from a run.
- A worker's report body stays under 60 lines. Longer detail goes in `docs-out/<task>.md` on its
  branch, which never lands.

## The integrator

One worker holds the wave branch and nothing else. It builds no row.

1. The coordinator pushes each `done` row to the integrator's repository under a wave name
   (`git -C ../<directory> branch -f claude/<set>-<row> <fetched ref>`, then
   `collab-loop.sh --repo <repository> sync <integrator> claude/<set>-<row>`) and appends one task to its queue: `task: integrate-<row>`, `base:` its own
   branch of the integration before it (the first one names the wave branch).
2. For each row the integrator merges the row's branch onto its integration branch with one merge
   commit (a merge with `--no-ff`), without `.collab/`. It rebuilds a generated file with its generator. It resolves another conflict only
   when both sides' tests then pass; otherwise it pushes `not-done` and names the two rows.
3. A merge of one wave into the next (`integrate-wave-<n>`) is the same task with a wave branch as
   the row.
4. **The rolling gate.** When its queue is empty, the integrator runs the product's whole gate on its newest head, and fixes a break by
   the set as its own commit.
5. **The laptop signs.** For each merge commit of the integrator's branch, in order, the
   coordinator reads the conflict notes, proves the row's content
   (`git -C ../<directory> diff <row ref> <merge commit> -- <the row's own files>` is empty, or each difference is a
   named generated file), and makes the landing commit from that commit's tree, with
   this session's trailers and the row's why in its body:
   ```bash
   c=$(git -C <wave-worktree> commit-tree -S "<merge commit>^{tree}" -p <wave head> -m "<message>")
   git -C <wave-worktree> merge --ff-only "$c"
   ```
   The wave branch then equals the integrator's tree, commit for commit, and the gate that the
   integrator ran on that tree is the wave's gate.
6. A change that the laptop makes on a wave branch itself (a landing by hand, a fix) goes to the
   integrator before its next task: push the wave head under a new name and name it as the base.

## Bring a worker up to date

A worker reads its product's `CLAUDE.md` when its session starts and has run the environment's setup script once.

- **The kit** (`worker/` here): run `new-cloud-session.sh --repo <repository> kit <codename>` after a change. The worker compares the kit
  before each task, so no setup task is needed. When `environment-setup.sh` changed, say in the next brief that the worker runs it first.
- **The product:** when `collab-loop.sh --repo <repository> setup-needed <codename>` names a changed file, run
  `collab-loop.sh --repo <repository> sync <codename>`, then put the task `setup-<sha7>` (sha7 of the product's `origin/main`) at the head of
  its next queue, in front of a real task. Its brief: make `claude/<codename>-setup-<sha7>` at `origin/main`, read `CLAUDE.md` again,
  install the dependencies again when a lockfile changed, run the checks of `WORKER.md`'s "At the start" and put their output in the body,
  commit with `--allow-empty` and `Collab-Status: done`, and push.

A `not-done` names what the VM lacks. When a restart is the fix, print the `/new-cloud-session` command for the operator.

## The task message

```
task: <row id, or gate-<name>-<sha7>, or setup-<sha7>>
base: <branch in the work repository>
brief: <what to build, with file:line evidence>
gates: <one command a line>
report: the last commit body by .collab/worker/WORKER.md, with Collab-Status: done|wip|not-done
```

The brief carries everything a local sub-agent's brief would: the evidence, the files, the
licence-header rule, the comment and test-name rules, and that the worker never edits `NEXT.md`
or a plan.

The brief holds the whole text of the task, because the board and the plans are in this repository, and a worker has a clone of
its product only. Put the row's own text and only the
plan sections it cites in its brief, cut out with `sed -n '<start>,<end>p'`, or in one file per
worker under `.collab/ref/` on its `collab` branch. Never send whole plans, reviews or `NEXT.md`. A task that needs AWS says "load AWS
credentials", after `new-cloud-session.sh --repo <repository> creds <codename>` has pushed them.

## The cloud watcher

`.claude/skills/collab-loop/watch-cloud.sh` prints one line per new or moved `claude/*` tip in
every pool, and keeps a repository's last snapshot when its read fails, so a failed read reports
nothing. Run it as a Monitor with the 30-minute maximum from the root of this repository, and arm it again
on each expiry while any worker has a task.

## The relay, with the part `relay`

The stack that `relay_stack` of `repositories.toml` names carries one signed, encrypted line from a worker to the coordinator:
`<branch> <sha> <done|not-done|wip>`. A worker sends it after each push when `collab` holds `.collab/relay`.

- Register a worker once per key: `new-cloud-session.sh --repo <repository> relay-register <codename>`. A new session
  makes a new key, so register again after a restart.
- `bin/relay` holds the connection, as a process of its own. It makes a new URL and connects again
  before each connection ends, and after a drop. It writes each message to `events/<day>/`, then
  acknowledges it. `bin/relay status`, `start`, `stop` and `run` control it. Its log is
  `target/relay.log`. A listener starts it again after a `stop`, so end the Monitor first. After a
  change to `lib/relay/` or `bin/relay`, stop it, so that the next start runs the new code.
- Listen: a Monitor running `relay-listen.mjs` ("Prime", step 5). It starts `bin/relay` when none
  runs. It prints first each event that no session has read, then each new one, so a new session or a
  compaction misses nothing.
- After a gap in the connection, `bin/relay` compares the tips of the workers' branches with the last
  tips that it saw. It writes an event for each tip that no message reported.
- A message event is a wake signal: run the tick, which reads the state from git. The event shows
  the worker's own line. Most lines name a branch, a commit and a status; a longer one is a warning
  or a question for the coordinator, so read it and check it against the code.
- A line `relay: not connected, <cause>` or `relay: none runs` needs its cause fixed, for example
  with `aws sso login --sso-session <aws_sso_session of repositories.toml>`. The process tries again by itself.

## Rules

- **When a task goes on the board**. A task gets a `NEXT.md` row only when one of these holds: (1) it starts: it is assigned to a cloud session, a sub-agent or a background process, and its row is written in the same commit or tick as that dispatch; (2) it is a machine-ask or human-driven step that must be resolved to unblock a task that is about to start. Every other task stays in its `PLAN_*.md` or `WAVE_SET_*.md`, whatever its readiness. Never board the tasks of a plan or a set ahead of their dispatch. A worker's task that is a gate, a fix round or a review is part of its batch's row and needs no row of its own. A human step goes on the board only when the next task to dispatch waits on it.

- **Stay on the plan**. The loop does the tasks of its plan. A serious bug
  found on the way (data loss, a security hole, a broken main) is fixed in the set, and its fix is the whole response. Every other
  follow-up goes in the plan as a task, with no question and no worker. Ask the operator only what a task of the plan cannot go on
  without; never repeat an unanswered question in a report, and never hold or slow the plan for one.
- `/iterate`'s rules hold, and so do the `CLAUDE.md` rules on merges, removals, AWS writes and
  prose.
- The coordinator dispatches and never builds a row in the main session. Under this skill a
  local sub-agent is the exception, used only for work in the laptop column.
- Never give a worker a credential that writes, or a security finding that is not its own task.
- Never force-push a work repository. A refused sync is read, never overridden.
- A worker's own commit never lands as it is: the landing commit is made here, with this
  session's trailers and the operator's signature. The tree of a landing commit may be the
  integrator's, after the content proof.
- `.collab/` files never land on the batch.
- Name a worker by its code name in prose, never by a session id.

## Report

Each tick that changed something ends with one line per worker (code name, task, status), the
batch head and its gate state, the laptop's load line, and what the next tick does. The last
lines are the ETA lines, and the notifications follow, both as in `/iterate` ("Report").
