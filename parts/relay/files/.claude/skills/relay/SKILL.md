---
name: relay
description: Set up, use and correct the relay, the signed channel that wakes the coordinator at the moment a cloud worker reports. Invoke for "/relay", "set up the relay", "the relay does not connect", when a worker must be registered, or when a line "relay: not connected" or "relay: none runs" arrives.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# relay

The workers need no relay: git is the channel, and `watch-cloud.sh` finds a new branch by a poll. With the relay a worker's line,
`<branch> <sha> <done|not-done|wip>`, wakes the coordinator at once. Git stays the store of each result.

The stack is `collab-relay.mjs` in `infra/stacks/`: one Lambda function behind a WebSocket API and an HTTP API, and one table. The
coordinator holds one connection, and a worker posts over HTTPS. The function checks the SSH signature of each request. Each body is
`age` ciphertext that the recipient alone can read, and the table drops it after seven days.

`relay.sh` below is short for `bash .claude/skills/new-cloud-session/new-cloud-session.sh`.

## Set it up, once

The account comes first (the skill `aws-account`).

1. Install what the tests of the relay use, which `package.json` names, and commit `package-lock.json`:

   ```bash
   bin/in supervisor npm install
   ```

2. Make the coordinator's key: `relay.sh relay-key`. The private half stays in `~/.ssh` of this machine. The public half is
   `worker/coordinator.pub`: the stack takes it at the deploy, and each worker gets it with its kit. With no such file the relay
   refuses each registration.
3. Commit `worker/coordinator.pub` and push it to `main`. The push deploys the stack, so ask the person first. The skill
   `aws-stack` says how to read the run.
4. Run `relay.sh --repo <repository> kit <codename>` for each worker that is leased.
5. Prove it. Arm the listener (below), then send a line to yourself: `relay.sh --repo <repository> relay-send coordinator <file>`.
   The listener prints the text of the file.

## For each worker

When its key `.collab/<codename>.pub` is on its `collab` branch, run `relay.sh --repo <repository> relay-register <codename>`. A worker that
found a queue goes on with its first task after the line `ready: <codename>`, and looks for the relay at each report. The command gives the worker's public key to
the relay, and writes `.collab/relay` on the worker's `collab` branch: the address, then the namespace of the signatures. The worker
uses the relay when that file is there. A new session makes a new key, so register again after a restart.

## Listen

Run `node .claude/skills/collab-loop/relay-listen.mjs` as a Monitor, once, and arm it again on each expiry. Never use a Monitor
with a `ws` source: it puts each full frame into the context and acknowledges nothing.

- The listener starts `bin/relay` when none runs. It prints first each message that no session has read, then each new one. So a
  new session or a compaction misses nothing.
- `bin/relay` is a process of its own that holds the connection. It connects again before each connection ends and after a drop,
  writes each message to `events/<day>/`, then acknowledges it. After a gap it compares the tips of the workers' branches with
  the last ones, and writes a message for each tip that nobody reported.
- A message is a wake signal. Read the state from git, and land a branch only by its own check. A longer line is a question or a
  warning: check it against the code.

## Commands

| Command | What it does |
| --- | --- |
| `bin/relay status`, `start`, `stop`, `run` | Controls the process. Its log is `target/relay.log` |
| `relay.sh relay-key` | Makes the coordinator's key pair once, and writes `worker/coordinator.pub` |
| `relay.sh --repo <repository> relay-register <codename>` | Registers the worker's key |
| `relay.sh --repo <repository> relay-send <codename\|coordinator> <file>` | Encrypts the file to the party, signs it and posts it |
| `relay.sh relay-url` | Prints the signed address of the coordinator's connection, valid for 5 minutes |
| `relay.sh relay-open [frame-file]` | Decrypts one frame, and prints its id and text |
| `relay.sh relay-ack <id>...` | Takes messages out of the coordinator's inbox |

## When it does not work

| Line | Do this |
| --- | --- |
| `relay: not connected, <cause>` | Correct the cause. Most often the sign-in ended: the skill `aws-stack` has the command. The process tries again by itself |
| `relay: none runs, ...` | Run `bin/relay start`, and read `target/relay.log` |
| `... does not match ...coordinator.pub` | This machine has another key than the one in git. Use the machine that made it, or make a new key, push it, and register each worker again |

After a change to `lib/relay/` or `bin/relay`, end the listener, then run `bin/relay stop`, because the listener starts it again. The next
start runs the new code. While the relay is down, `watch-cloud.sh` is the wake.
