---
name: watch
description: Arm a background Monitor over the GitHub CI of each repository that has work in CI (main and every open PR's head branch), then fix what goes red until the whole scope is green. Invoke when the operator says "watch the builds", "keep it green", or hands over a branch to get through CI.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# watch

This skill is a brief for one background monitor for each repository in scope. Arm it, keep working, and act on the events it
sends. The watch ends on evidence, never on elapsed time and never on a check summary.

**Use the `Monitor` tool, `persistent: true`.** It runs the poll loop detached and turns each
stdout line into a notification, so the session stays free while CI runs. Do not write a foreground
poll loop: it occupies the session for the length of a build, which is the thing this skill exists
to avoid. Do not write a `sleep N; check` task that has to be re-armed by hand either. The monitor
re-arms itself and exits when the run is terminal.

For a single "tell me when it finishes", `Bash` with `run_in_background: true` and a command that
exits on the condition is lighter: one notification, no filter to get wrong.

## Scope

**Each repository of `repositories.toml` that has an open pull request or a run in progress.**
`bin/state repositories` shows which. `<owner/name>` is its `github` in that file. In each one, the scope is
**main, plus the head branch of every open pull request**, re-read each cycle:

```bash
{ echo main; gh api "repos/<owner/name>/pulls?state=open&per_page=100" --jq '.[].head.ref'; } | sort -u
```

A PR merging or opening changes the scope, and picking that up is this skill's job. The script
reads each page of the list over REST. When that read fails it prints `PR LIST FAILED` each cycle, keeps the
watch alive and never prints a tally, so a failed read never looks like a scope of main alone.

## The monitor's brief

Arm this under the `Monitor` tool (`persistent: true`), once for each repository in scope:

```bash
GH_REPO=<owner/name> bin/watch-ci "$PWD/target/watch-ci/<repository>"
```

`GH_REPO` gives the repository that the script watches. The state folder is different for each repository.
The script polls
every 75 seconds, seeds silently on its first pass (one `SEEDED` line with the counts), emits one
`RED <branch> <workflow> run <id> (<conclusion>)` per newly failed latest run, one
`MERGEABLE #<n> <branch> (<sha>)` per PR per head once its latest runs are all terminal and none
failed, one `CANCELLED <branch> <workflow> run <id>` per latest run that ended `cancelled`, one
`WAITING <branch> <workflow> run <id>` per run that waits for the approval of a person, and exits 0 with one
`TALLY: all terminal, <n> latest runs, <r> red, <c> cancelled` line when nothing in scope is still running. When the newest commit of a pull request has no run, the tally ends with
`, no run on the head of: <branches>`: its counts are then of an earlier commit, and no green. A push can be too new, or a `paths:` filter left
it out. It gives up with
`NO DATA` after three empty cycles. Re-arm it after each push, because a new head means new runs.

What it covers, so the brief need not be rewritten per session:

- **Every terminal state**: `failure`, `timed_out`, `action_required`, `startup_failure` and `stale` (GitHub gave it up) are
  red; `success`, `skipped` and `neutral` are not. A `cancelled` latest run is its own event and its
  own count, because no later run of that workflow and event replaced it: the workflow did not run.
  A cancelled run that a later run replaced is not a latest run and stays quiet.
- **Low volume**: reds once each, readiness once per head, one tally.
- **State from the API**: REST by `gh api` with `jq`, never a log grep. So it works in a cloud session too.
- **Empty result sets counted**, not read as green.
- **A failed `gh` call skips the cycle** instead of ending the loop. Each cycle then has the line `RUNS FAILED <branch>`. When it comes
  again and again, read the cause with one `gh api` call: a sign-in that ended or the limit of the API does not go away by itself.
- **A run that waits for a person keeps the watch alive.** Give the operator the address of the run when `WAITING` comes.
- **Probe merge-readiness every cycle, from push and pull_request events only.** A watch that only reports reds leaves a PR sitting green
  for however long nobody looks. Each poll, for every open PR that is not a draft, take the **latest
  run of each distinct workflow on its branch from push or pull_request events** and call the PR ready when **none of those latest
  runs is still incomplete, and none of them failed**:

      gh api "repos/<owner/name>/actions/runs?branch=<headRef>&per_page=60" \
        --jq '[.workflow_runs[] | select(.event == "push" or .event == "pull_request")] | group_by([.workflow_id, .event]) | map(max_by(.id)) | .[] | [.id, .name, .event, .status, .conclusion] | @tsv'

  A pull request whose branch has no run is not ready.

  Only push and pull_request events gate the merge readiness check. Workflow dispatch runs, scheduled runs, and other non-gating events
  do not affect merge readiness, preventing hand-dispatched workflows from blocking ready PRs.

  Incomplete is `queued` or `in_progress`. Failed is `failure`, `timed_out`, `action_required`, `startup_failure` or `stale`.
  A latest run that is `cancelled` also holds the PR back: nothing replaced it. Anything else —
  `success`, `skipped` or `neutral` — does not hold the PR back, because a workflow can
  legitimately skip under a `paths:` filter. A cancelled run that a later run replaced is not a
  latest run. Requiring a literal `success` from every workflow that has ever touched
  the branch would leave a PR never ready for reasons that are not defects.

  A shell loop cannot invoke a skill, so the probe's job is only to notice and say so: emit
  `MERGEABLE #<n> <branch>` and let the agent decide. Emit it once per PR per readiness, not every
  cycle, or a ready PR floods the channel until someone merges it.

## When a mergeable PR appears

**Run `/auto-merge`.** Do not merge by hand: that skill is the only sanctioned path and it re-checks
every gate properly, including the ones a shell probe cannot see — uncommitted work in the branch's
worktree, a branch ahead of origin, a PR head that no longer equals the branch tip.

The probe is a hint, not a verdict. It can be wrong in both directions: green checks on a stale head
look ready and are not, and a PR whose runs have not registered yet looks unready and merely is
early. `/auto-merge` is what settles it, and `bin/merge gates <n> --repo <repository>` shows each gate at once.

If `/auto-merge` merges anything, the scope changes — the PR's branch leaves it and `main` gains a
deploy. Re-read the scope on the next cycle rather than carrying the old one.

## A runner-setup change is tried in one job first

A change to runner setup alone (an install script, a toolchain action, a job's packages) is first run in one
job: dispatch a workflow of the repository that runs that job alone, on the branch, where one exists. One
push re-runs every job of the pull request.

## When a red arrives

**Gather the whole run's failures before fixing anything.** One run's worth, diagnosed together,
fixed together, pushed once. Many tests behind one failed deploy job are one
failure. A run that delegates to another inherits its failure, so check whether two red runs are
one cause.

Open the run; never report its state from memory or from a check summary.

```bash
gh api "repos/<owner/name>/actions/runs/<run-id>/jobs?per_page=100" \
  --jq '.jobs[]|select(.conclusion=="failure")|.id as $job|.steps[]|select(.conclusion=="failure")|[$job,.number,.name]|@tsv'
```

The first column is the id of the job. Fetch its log, strip the ANSI codes, and tee before filtering:

```bash
gh api "repos/<owner/name>/actions/jobs/<job-id>/logs" --allow-escape-sequences \
  | sed 's/\x1b\[[0-9;]*m//g' | tee /tmp/job.log | grep -iE "error|fail|✘" | tail -20
```

**Three reds that are not defects.** A cancelled run is usually a supersession, so check for a
later run in the same group. A commit can legitimately trigger nothing under a `paths:` filter, and
"no run for this commit" is a distinct state from "run failed" — though a change that should have
triggered a workflow and did not means the filter is the bug. And with `cancel-in-progress: false`
GitHub keeps one run queued per group and drops the older pending one when a third arrives, so a
deploy can silently never happen.

**Fix the right layer.** If a test asserts something the product genuinely does wrong, fix the
product. Name the layer you fixed, not the symptom you saw: a fix that moves the failure from step
7 to step 10 worked, and a second layer was behind it.

**Check what changed underneath you.** Another repository's `main`, a live endpoint, an upstream
action. The repository that is red is not the only variable.

## Push discipline

**Never push to a branch while any of that branch's deploy runs are in flight.** Check each
deploy workflow. Confirm by reading the runs, not by assuming elapsed time. A
cancelled deploy mid-change leaves infrastructure part-applied, which costs more than the wait.

**Push once per CI round on an open PR.** Each push starts the runs again, and can cancel the runs
before it. When a round ends, gather every failure of that round and every finding of the proofs. Land all their fixes on the branch, run their blast radius locally, then push once.
Then wait for the next round.

Verification must mirror the gate: a YAML parse is not what CI runs. Before you push a workflow change, run
the repository's own workflow check, as `bin/in app npm run lint:workflows`.

## Stop condition

All at once, in every repository in scope, each verified by reading:

1. Every open PR's required checks pass.
2. main's workflows are green on its latest commit **that runs them** — enumerate the real
   workflows with `gh api "repos/<owner/name>/actions/workflows?per_page=100" --jq '.workflows[].name'` rather than assuming a set, and say which commit you judged
   against when the latest one triggers nothing.
3. No run queued or in progress on any branch in scope, established by counting rows.

A green PR whose deploy has not started is not done.

If blocked by something only the operator can do, say so in one line, name it, show the whole
command, and keep the monitors running. A block on one branch does not stop the watch.
