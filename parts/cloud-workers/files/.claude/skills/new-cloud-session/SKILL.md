---
name: new-cloud-session
description: Lease a work repository of one product (<workers>-<codename>) from its pool, or create the next one with Actions off, re-sync it from origin/main, put the worker's kit on it, and start or link a Claude Code cloud session on it. Holds the relay and credentials commands too. Invoke as /new-cloud-session --repo <repository> [codename] [--base <branch>], or when the operator asks for a new cloud session, a cloud worker, or another web Claude to hand tasks to.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# new-cloud-session

A worker is a cloud session on a private copy of one product. It works by `worker/WORKER.md`, the first file of the worker's
kit. The loop that keeps the workers busy is the `collab-loop` skill. Every repository of `repositories.toml` with a `workers`
line has a pool, so a worker can build for any product.

## Run

```bash
bash .claude/skills/new-cloud-session/new-cloud-session.sh --repo <repository> --dry-run
bash .claude/skills/new-cloud-session/new-cloud-session.sh --repo <repository> [codename] [--base <branch>]
```

Run it from the root of this repository or of a worktree of it. `--repo` takes the short name of a product and has no default.
`--dry-run` runs each read and prints each write. Show the operator the output in full. `--base` names a local branch of the
product's checkout; `PRODUCT_CHECKOUT=<folder>` names another checkout for one command. The other forms:

| Subcommand | What it does |
| --- | --- |
| `release <codename>` | Removes `.collab/lease` on `collab`. Keeps every branch. |
| `post <codename> <file>` | Writes the file as `.collab/<codename>.md` on `collab`: the worker's queue. |
| `kit <codename>` | Makes `.collab/worker/` on `collab` equal to `worker/` of this repository. |
| `watch <codename> [--interval <s>]` | Polls `refs/heads/claude/*` every 120 s and prints one line per new tip. |
| `creds <codename>` | Gives the worker one-hour read-only AWS credentials that only it can read. |
| `environment <env_ id>` | Keeps the id of the cloud environment in `environment.txt`. |
| `relay-register <codename>` | Registers the worker's key with the relay and writes the send URL to `.collab/relay` on `collab`. |
| `relay-send <codename\|coordinator> <file>` | Encrypts the file to the party, signs it and posts it to the relay. |
| `relay-key` | Makes the coordinator's key pair once and writes `worker/coordinator.pub`. |
| `relay-url` | Prints the signed `wss://` URL of the coordinator's connection, valid for 5 minutes. |
| `relay-open [frame-file]` | Decrypts one relay frame and prints its id and message. |
| `relay-ack <id>...` | Removes messages from the coordinator's inbox on the relay. |

`environment`, `relay-key`, `relay-url`, `relay-open` and `relay-ack` belong to no pool and take no `--repo`. The commands `relay-*`
need the part `relay` of the kit, and `creds` needs the part `aws`. Each one says so when its part is not here.

## The first pool

1. Give the product its workers in `repositories.toml`. The value ends with `-cloud`, because a worker knows its own repository by
   that word. `worker_setup` lists the paths that a worker reads once:

   ```toml
   workers = "<folder>-cloud"
   worker_setup = "CLAUDE.md package-lock.json"
   ```

2. Make the cloud environment ("The cloud environment", below). It is one for the estate.
3. Run `new-cloud-session.sh --repo <repository> --dry-run`, then without `--dry-run`.

## The pool

`pool-<repository>.txt` holds one code name a line. Each name is the repository `<organisation>/<workers>-<codename>`, and the
worker has the same code name. The script makes the file with the first name. `<organisation>` is the part of `github` before the slash. A code name is in one pool only, because the relay names a worker by its code name alone.

A repository is free when its `collab` branch has no `.collab/lease`. It is also free when the lease is older than 24 hours and
no `claude/*` branch tip on it is newer than 24 hours. The script lists each entry as `free`, `stale` or `busy`, and leases the
first free one. With a code name it leases that one, or stops when it is busy.

The lease is a commit on `collab` that names the worker, the time, the coordinator and the base. The script pushes it without
force, so of two coordinators that lease at the same time, one push is rejected.

**When none is free**, the script creates the next one: the first name of `names/worker-<repository>.txt` that is in no pool and
not on GitHub. A pool with no list of its own takes `names/worker-any.txt`. A list has a theme and 24 words, and no word is in two lists or in the list of `do-next`. It makes a private repository, turns Actions off, and reads that Actions is off before the first push. It appends
the name to the pool file. Commit that file to `main` of this repository in the same turn, because `creds` reads it there.

The operator then has one step for each new repository, which the script prints with its address: open the Claude app's page of
the organisation, under **Repository access** add the repository, and click **Save**. To save visits, make several repositories
with `--no-launch` first.

An archived product (`archived = "yes"`) can have workers, and nothing of theirs lands until the operator unarchives it on GitHub.

## The re-sync and the kit

After the lease the script pushes by URL, fast-forward only: the product's `origin/main` to `main`, and the base branch to its own
name. A rejected push stops the script with the lease held, and prints the release command.

Then it puts the kit on `collab`: `WORKER.md`, `environment-setup.sh`, the coordinator's public key when there is one, and `never-wait.mjs`, the
hook that denies each question and permission prompt of a worker. `environment-setup.sh` holds a copy of the hook and installs it
before the session starts. A `ready: <codename>, no hook` reply means that the environment has an older script. A product
holds nothing of the workers, so a change of the kit is one commit here, then `kit <codename>` for each leased worker. A worker
compares the kit's commit before each task and reads the file again when it moved.

## The cloud environment

One claude.ai/code environment holds the workers of every product. `worker/environment-setup.sh` is the record of its setup script.
After a change, the operator pastes it into the environment's **Setup script** box. Its header names the variables and the network access.
The script installs Node, Java and uv only when a file of a checkout needs them. claude.ai keeps the disk of the first session for later
ones, so a worker of another kind of product can lack a tool. Its start check finds that, and it runs the script again.

`environment.txt` in this folder holds the environment's `env_` id, and the script passes it with `--settings`. `environment <env_ id>` writes it. With no such file the
CLI uses the operator's own `/remote-env` pick, which can be the environment of another estate. To find the id of a new environment, open
its settings on claude.ai/code: the page's request for `/environments/env_...` holds it. A `/remote-env` pick also shows it in
`~/.claude/settings.json`, but it changes the default of every other estate.

## The session

The script keeps a clone of each work repository in `../cloud-sessions/<workers>-<codename>`, with `origin` alone as its remote. It
starts the session by the first method that applies:

| Method | When | What happens |
| --- | --- | --- |
| a. `claude ... --cloud "<first message>"` from the clone | stdin and stdout are a terminal, no `--no-launch`, no `--dry-run` | The CLI clones the current directory's GitHub remote and prints the session's address. The operator runs it, because it needs a terminal. |
| b. The `https://claude.ai/code/new` link | no terminal, which is the case under the Bash tool | The link fills in the message, the repository and the branch. The operator checks the environment and the model, and presses send. |
| c. The steps | always printed | The same by hand. |

- The first message tells the session to read `WORKER.md` from `collab`. It is plain words, because the product has no skill for it.
- The script passes the model, the effort and the mode on the command line, because a start without them takes the coordinator's
  own. `--dry-run` prints them. `CLOUD_WORKER_MODEL` and `CLOUD_WORKER_EFFORT` change the first two. Methods b
  and c set no model: choose it in the form before sending.
- The session's name is `<repository> <codename>`, and the coordinator finds it by that name. After method b or c, type
  `/rename <repository> <codename>` in the session.
- A cloud session reads the hooks and the `deny` and `ask` rules of its clone's `.claude/settings.json`, and ignores its `allow` rules.
- A `SendMessage` of `/model ...` does not switch a running worker: it arrives as text. The operator types it in the session.

`start-workers.sh [--repo <repository>] [--count <n>] [--list] [codename ...]` starts one session for each worker that has none, in the
operator's terminal. `--list` starts nothing and shows who waits. About 30 sessions can work at one time.

## The relay, an option

The workers need no relay. Git is the channel: a worker pushes its branch, and `watch <codename>` or the `collab-loop` skill finds it.

The part `relay` of the kit adds one that wakes the coordinator the moment a worker reports, with no poll. The rest of this section holds
only with that part. Its stack is `relay_stack` of `repositories.toml` (JavaScript CDK in `infra/`). It runs one Lambda behind a WebSocket API and an HTTP API. The coordinator holds one connection; a worker posts over HTTPS.
Every request carries an SSH signature that the relay checks, and every message body is `age` ciphertext that only the recipient can
read. Git stays the store for large results. `deploy.yml` deploys the stack on a push to `main` that changes it.

- The coordinator's key is `~/.ssh/<relay_key>`, by that key of `repositories.toml`. Its public half is `worker/coordinator.pub`: the stack takes it
  at the deploy, and each worker gets it with the kit.
- A worker signs with `~/.ssh/aws-handoff`, whose public half it pushes to `.collab/<codename>.pub`.

**First use:** run `relay-key`, commit `worker/coordinator.pub` and push it, and wait for `deploy.yml`. The coordinator needs `age`, `jq` and
an SSO session of the profile in `repositories.toml` (`aws sso login --sso-session <aws_sso_session>`), because the script reads the relay's two
addresses from the stack's outputs.

**For each worker:** when it says `ready: <codename>`, run `relay-register <codename>`. Run it again after a restart, because a new session
makes a new key. Then listen as the `collab-loop` skill says.

## AWS credentials for a worker, with the part `aws`

1. Check that `.collab/<codename>.pub` is on the worker's `collab` branch.
2. Run `creds <codename>`. It dispatches `cloud-credentials.yml` of this repository on `main`, waits for the run, and pushes the artifact to
   `.collab/<codename>.aws.age`.
3. Say in the task message that the worker loads the credentials.

The workflow assumes the role `{{folder}}-cloud-worker` for one hour and uploads the ciphertext alone, so neither this machine nor the record of
the run holds the plaintext. The role reads the stacks and logs of this repository in its account, and writes nothing.

## After the start

1. Arm a Monitor (`collab-loop`, "Prime"): the relay's, or the cloud watcher's.
2. `post` the queue, then wake the worker with a short `SendMessage` that names the file. When a message does not reach it, the operator
   types the message in the session.
3. On a new tip, land it by the `collab-loop` skill. Land only a tip whose body has `Collab-Status: done`.
4. When the worker has no more tasks, run `release <codename>`.

## Rules

- Never delete a branch or a tag on a work repository, and never force-push one.
- Never push a work repository's branch to a product's `origin`. Results reach it through the local wave branch and its one push.
- Never change a git remote. Print the `!` command for the operator.
- Never turn on Actions in a work repository.
