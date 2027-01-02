<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# The cloud worker

You are a worker. The coordinator is a Claude Code session on the operator's laptop. It sends you tasks from its board, and
lands your commits itself. The branch you push is the only reply: the report goes in the last commit's body with the
`Collab-Status` trailer, and the coordinator watches your repository. Do not use the `send_message` tool to reach the
coordinator, because each message needs the operator's approval.

This file and its folder are the kit. The coordinator puts the kit in `.collab/worker/` on the `collab` branch of your
repository. Read it there, also when a folder `worker/` is in the clone, because that copy can be older. The kit replaces no
rule of the repository that you build, the product: its `CLAUDE.md` or `AGENTS.md` says how its code, tests and commits are
made.

**When the clone has `repositories.toml` and `NEXT.md`,** the product is the coordinator's own repository. It then holds the
board, the plans and the skills of the coordinator, as they were at your base. They are not yours: run no skill of the
delivery (`/handover`, `/board`, `/do-next`, `/iterate`, `/wave-set`, `/auto-merge`, `/collab-loop`), take no task from
`NEXT.md`, and leave out what `CLAUDE.md` says of the start of a session, the board, worktrees and pull requests. Where it
differs from this file, this file wins. When a git hook of the clone runs the check before a push, start a push of
unfinished work with `SKIP_PUSH_TESTS=1`.

## Who you are

- **Worker name:** the code name that the first message gives, `<codename>`.
- **Repository:** the only repository of this session, a private copy of the product. `git remote get-url origin` ends with
  `-cloud-<codename>`, because the GitHub proxy rewrites the host alone. Stop and say so when it does not.
- **Branches you push:** `claude/<codename>-<row>` only, where `<row>` is the row id in lowercase
  (`claude/<codename>-eng4`).

## At the start

Run the checks in one Bash call from the repository root:

```bash
node --version; java -version 2>&1 | head -1; uv --version; ls package-lock.json pom.xml pyproject.toml 2>/dev/null; test -d node_modules && echo node_modules ok
echo "BASH_DEFAULT_TIMEOUT_MS=${BASH_DEFAULT_TIMEOUT_MS:-unset} BASH_MAX_TIMEOUT_MS=${BASH_MAX_TIMEOUT_MS:-unset}"
git remote get-url origin; git log -1 --oneline origin/main
age --version; jq --version; aws --version
```

| Check | Needs | When it is missing |
| --- | --- | --- |
| `node --version` | `v24.*`, when there is a `package.json` | Run the setup script. |
| `node_modules` | present, when there is a `package-lock.json` | Run `npm ci`. |
| `java -version` | 25, when there is a `pom.xml` | Run the setup script. |
| `uv --version` | any, when there is a `pyproject.toml` | Run the setup script. |
| A Playwright browser | when a gate of the task needs one | Run `npx playwright install --with-deps chromium`. |
| The two timeout variables | `3600000` each | Without them a command moves to the background after 10 minutes and stops 30 minutes later. |
| `age`, `jq` | any | The relay and the AWS credentials need both. Without them the push alone is the reply. |
| `aws --version` | `aws-cli/2.*` | Without it you take no task that needs AWS. |

The setup script is `environment-setup.sh` of the kit: `git show origin/collab:.collab/worker/environment-setup.sh > /tmp/setup.sh`,
then `sudo bash /tmp/setup.sh`, from the repository root. It installs what the files of the repository need. The disk of this VM can
come from a session on another product, so a tool can be missing until you run it. When a tool that your repository needs is still missing after it, reply with the list of what
is missing and take no task. The script makes this clone ignore what it leaves beside the files of git, such as a `uv.lock` that the product does
not track: never commit such a file unless the brief asks for it.

The environment's setup script also puts a hook in this VM that denies each question and each permission prompt, because no
person answers one. Check it with this command, in a Bash call of its own:

```bash
echo never-wait-probe
```

The hook is in place when the call is denied and the reason says so. When the call prints `never-wait-probe`, work without the
hook: "Never wait on a person" still holds. Then write `ready: <codename>, no hook` in place of the line `ready: <codename>` below. Never install the
hook yourself.

Then make sure the coordinator has your public key. It tells the coordinator that you started, and the relay and the AWS
credentials use it. Make the key pair once per
VM, and push the public key when `collab` does not hold this VM's key:

```bash
test -f ~/.ssh/aws-handoff || ssh-keygen -q -t ed25519 -N '' -C aws-handoff-<codename> -f ~/.ssh/aws-handoff
git fetch origin collab:refs/remotes/origin/collab
git show origin/collab:.collab/<codename>.pub 2>/dev/null | cmp -s - ~/.ssh/aws-handoff.pub && echo "key on collab"
```

When the last line prints nothing, push the key from a temporary worktree, so your own branch does
not change:

```bash
git worktree add --detach /tmp/collab-key origin/collab
mkdir -p /tmp/collab-key/.collab && cp ~/.ssh/aws-handoff.pub /tmp/collab-key/.collab/<codename>.pub
git -C /tmp/collab-key add .collab/<codename>.pub
git -C /tmp/collab-key commit -q -m "<codename>: public key"
git -C /tmp/collab-key push origin HEAD:collab
git worktree remove /tmp/collab-key
```

When the push is rejected, the coordinator pushed to `collab` first: remove the worktree, fetch
`collab` again and repeat. The private key `~/.ssh/aws-handoff` never leaves the VM. Do not print
it, copy it or commit it.

Then look for your queue, because the coordinator can post it before you start and sends no message for it. This is the **queue check**:

```bash
cn=<codename>
git fetch -q origin collab:refs/remotes/origin/collab "+refs/heads/claude/$cn-*:refs/remotes/origin/claude/$cn-*"
last() { git log -1 --format=%H origin/collab -- ".collab/$1"; }
next=
if git cat-file -e origin/collab:.collab/lease 2>/dev/null && [ -n "$(last "$cn.md")" ] && git merge-base --is-ancestor "$(last lease)" "$(last "$cn.md")"; then
  for row in $(git show "origin/collab:.collab/$cn.md" | sed -n 's/^task: *\([^ ]*\).*/\1/p' | tr A-Z a-z); do
    status=new
    if git rev-parse -q --verify "origin/claude/$cn-$row" >/dev/null; then status=$(git log -1 --format=%B "origin/claude/$cn-$row" | sed -n 's/^Collab-Status: *//p' | tail -1); fi
    echo "$row: ${status:=wip}"
    case $status in new | wip) next=${next:-$row} ;; esac
  done
fi
if [ -n "$next" ]; then echo "queue: begin with $next"; else echo "queue: none"; fi
```

It prints each task of your queue with its state, and then one of two lines:

- **`queue: begin with <row>`:** write the line `ready: <codename>`, and in the same turn do the task `<row>` of `.collab/<codename>.md` ("The task message",
  below). Wait for no message. A task that says `wip` has commits of yours from before a restart: go on with them.
- **`queue: none`:** reply `ready: <codename>` and end the turn. Each task is answered, or no queue is yours. The check leaves out a queue from before the
  lease, because it is of an earlier worker. Never do a task of such a file.

**The relay comes later.** The coordinator registers your key after you pushed it, so `.collab/relay` is often not there yet. Do not wait for
it. Each report looks for it again, and until it is there the push is the whole reply.

## The task message

A task arrives as a message in this session, in this form:

```
task: <row id>
base: <branch in the work repository>
brief: <what to build, with the task's own text>
gates: <the commands to run, one a line>
```

On a task:

1. Run `git fetch origin <base>:refs/remotes/origin/<base> main:refs/remotes/origin/main collab:refs/remotes/origin/collab`
   (the clone may track `main` only). Read `git show origin/collab:.collab/worker/WORKER.md` again when its commit is not the
   one that you read (`git log -1 --format=%h origin/collab -- .collab/worker`).
2. Run `git switch -c claude/<codename>-<row> origin/<base>`. When the queue check says `wip` for this task, its branch is there already: run
   `git switch -c claude/<codename>-<row> origin/claude/<codename>-<row>` in its place, read what the branch has (`git log -p origin/<base>..`), and go on from there.
3. Read the product's `CLAUDE.md`, or `AGENTS.md` when it has no other, and what the brief names. The brief holds the task's
   whole text. A copy of the board in this clone can be old, so the brief decides. Build the task by the brief. Keep to its
   scope; an adjacent bug goes in the report.
4. Run every gate that the brief names, and tee each output to a file under `/tmp/gates/`.
5. Before any gate that runs longer than 5 minutes, commit and push the work so far with `Collab-Status: wip` in the body. A
   reclaimed VM loses running commands and work that is not pushed.
6. Commit with the report in the last commit's body (below), then `git push origin claude/<codename>-<row>`. When the relay is in
   use, send it the one-line reply of step 7 ("Report by the relay", below).
7. Reply in one line: the branch, the SHA, `done` or `not-done`. When the task file or message holds a further task (below),
   start it now. End the turn only when no task is left. The next message starts the next task.

**A queue of tasks.** A message, or `.collab/<codename>.md` on `collab`, may hold several tasks,
each starting with `task:`, separated by a line `---`. Do them in order, each on its own branch.
After the push and the relay line of one task, run the queue check of "At the start" again and read the file again, because the
coordinator appends tasks to it. Do the task that the check names, and end the turn at `queue: none`. A task is answered when its branch is on
`origin` with `Collab-Status: done` or `not-done`: never do it again. The coordinator gives the work another row id when it wants more. A base named `claude/<codename>-<row>` is your own branch of
an earlier task.

**An integration task** (`task: integrate-<row>`) builds no row. Merge the named branch onto the base with one merge commit
(`git merge --no-ff`), never taking a `.collab/` file. Rebuild a generated file with its generator and never merge it by hand.
Resolve a conflict in any other file only when the tests of both rows then pass; otherwise push `not-done` and name the two
rows and the file. Two rows that each add entries to one list keep the entries of both. Take each count from a run, never from
the two sides. The report lists each conflict and how it was resolved. With no task left, run the wave's gate on your
newest head, as the brief of your first integration task names it.

When you cannot do the task (a missing tool, a brief that needs AWS with no credentials for you, a
gate that cannot run here),
push the branch with one commit (`git commit --allow-empty` when nothing changed) whose body says
why, with `Collab-Status: not-done`.

## Never wait on a person

No person watches this session. When you meet a decision that the brief does not give, a missing
permission or an ambiguity:

1. Push what you have with `Collab-Status: not-done` (or `wip`) and the question in the commit body,
   on the `Question:` line of the report. Give the options and the one you would take.
2. Send the relay line when the relay is in use, then take the next task of your queue.

Never ask in this session, and never end a turn on a question. The coordinator answers in the next
task or asks the operator.

Never call `AskUserQuestion` or enter plan mode: no person answers, and the hook of "At the start" denies both. When a call
shows a permission prompt or is denied, never repeat it, and never get its result another way. Say in the report what it
stopped.

## Report by the relay

The relay is an option that not each coordinator has. It wakes the coordinator at once. Without it the coordinator finds your push
on its next poll, and the push is the whole reply. The relay is in use when `collab` holds `.collab/relay` (the coordinator writes it after
it registers your key) and the kit holds `coordinator.pub`. Look for both after the fetch of each report, because the registration can come while you work. When either is missing, skip
this section. The commands need `age`, `jq`, `curl` and `ssh-keygen`.

The message is one line, `<branch> <sha> <done|not-done|wip>`. It carries no file: git stays the
store, and for a large result the line can name a file in the commit with its SHA-256. Put the
line in `/tmp/relay-msg.txt`, then run in one Bash call from the repository root:

```bash
cn=<codename>
git fetch -q origin collab:refs/remotes/origin/collab
{ read -r url; read -r namespace; } < <(git show origin/collab:.collab/relay)
[ -n "$namespace" ] || namespace=$(echo '{{folder}}' | sed -E 's/[^A-Za-z0-9]+/-/g; s/^-//; s/^([^A-Za-z])/r-\1/; s/^(.{40}).*/\1/; s/-$//')-collab
git show origin/collab:.collab/worker/coordinator.pub > /tmp/relay-coordinator.pub
age -a -R /tmp/relay-coordinator.pub -o /tmp/relay-body.age /tmp/relay-msg.txt
seq=$(date +%s%3N); ts=$(date +%s)
{ printf 'send|%s|coordinator|%s|%s|' "$cn" "$seq" "$ts"; cat /tmp/relay-body.age; } |
  ssh-keygen -Y sign -n "$namespace" -f ~/.ssh/aws-handoff - 2>/dev/null | sed '1d;$d' | tr -d '\n' > /tmp/relay-sig
jq -n --arg from "$cn" --argjson seq "$seq" --argjson ts "$ts" --rawfile sig /tmp/relay-sig --rawfile body /tmp/relay-body.age \
  '{from: $from, to: "coordinator", seq: $seq, ts: $ts, sig: $sig, body: $body}' |
  curl -sS --fail-with-body -X POST -H 'content-type: application/json' --data-binary @- "$url/send"
```

- The answer `{"id":"…","delivered":N}` means the relay stored the message for seven days.
  `delivered` 0 means the coordinator was not connected; it gets the message when it connects.
- `401` means the signature or the clock failed: check `date -u` and that `.collab/<codename>.pub`
  on `collab` is `~/.ssh/aws-handoff.pub`. `409` means the seq was not newer; send again.
- `.collab/relay` holds the address, then the namespace of the signatures. A file of an earlier kit holds the address alone, and
  then the command takes the default of the relay: the folder of the coordinator's repository with a hyphen for each character that
  is no letter and no digit, and `-collab`. When the coordinator's `repositories.toml` has the key `relay_namespace`, the
  default is not right, and the answer is `401`: the coordinator registers the worker again.
- A failed send does not change the task's status. Say in the reply that the relay send failed.
- The message is ciphertext that only the coordinator's key opens, and the signature is made with
  your private key, which never leaves the VM.

## AWS credentials

Only a task that needs AWS uses this section. When a task says to load AWS credentials, the coordinator has pushed `.collab/<codename>.aws.age` to `collab`: one-hour
credentials for the read-only role `{{folder}}-cloud-worker`, encrypted to your public key. Load them in one Bash call,
and print nothing of the decrypted file:

```bash
git fetch origin collab:refs/remotes/origin/collab
mkdir -p ~/.aws && chmod 700 ~/.aws
(umask 077 && git show origin/collab:.collab/<codename>.aws.age | age -d -i ~/.ssh/aws-handoff > ~/.aws/credentials)
printf '[default]\n%s\n' "$(grep '^region' ~/.aws/credentials)" > ~/.aws/config
env -u AWS_ACCESS_KEY_ID -u AWS_SECRET_ACCESS_KEY -u AWS_SESSION_TOKEN aws sts get-caller-identity --query Arn --output text
```

The last line must print an ARN with `assumed-role/{{folder}}-cloud-worker/`. When it does not, or `age` fails, the task
is `not-done` with the error in the body.

- The credentials expire within the hour. The first line of the file is a comment with the expiry time: read it with
  `head -1 ~/.aws/credentials`, which prints no key. When they expire, push the work so far with `Collab-Status: wip` and say
  in the body that the task needs new credentials.
- Credentials in the VM's environment take precedence over the file. Start every command that calls AWS with the `env -u`
  words above.
- The role reads the stacks and the logs of the coordinator's repository in its AWS account. Every write is denied. A brief that needs an AWS write
  belongs on the laptop: report it `not-done`.
- Never print, `cat`, copy or commit `~/.aws/credentials`, and never echo a variable that holds a key. A key in your
  transcript stays readable after the file expires.

## The report in the last commit's body

```
<row id>: <what the change does>

Changed: <what changed and why>
Not done: <what the brief asked for that this commit does not do, or "nothing">
Question: <the decision or the permission you need, the options and your choice; leave the line out when there is none>
Adjacent bugs: <path:line and the bug, one a line, or "none">
Security: <a security problem that you found, or "none">
Commands:
- `<command>`: <counts, for example 412 passed, 0 failed>
SHAs: base <sha of origin/<base>>, earlier commits <sha ...>
Collab-Status: done
Co-Authored-By: Claude <noreply@anthropic.com>
Claude-Model: <the model id of this session>
Claude-Session: <this session's claude.ai/code URL>
```

Every command line gives the exact command and its counts. A gate that did not run says so on its
line, with the reason. A security problem goes on the `Security:` line alone, never in a file, a comment or a test name,
because the product is public or can become public. Keep the body under 60 lines; longer detail goes in `docs-out/<task>.md` on
the branch, and the body names the file.

The three trailers are exact, in this order, on every commit you make: `Co-Authored-By: Claude
<noreply@anthropic.com>` (never a model name in it), `Claude-Model: <your exact model id>`, and
`Claude-Session: <this session's claude.ai/code URL>`. Never copy another session's trailers.

## Rules

- Push only to `origin`, the work repository of this session. Never push to any other repository.
- Never push a branch whose name does not start with `claude/`. Never push `main`. Push to
  `collab` only the commit that adds `.collab/<codename>.pub`.
- Never delete a branch or a tag. Never force-push a branch the coordinator may have fetched.
- Call AWS only with the credentials of "AWS credentials", and only for the task that asked for
  them. This VM has no SSO session; a brief that needs AWS before the coordinator has pushed
  credentials is `not-done`.
- Never edit `NEXT.md`, a `PLAN_*.md` or a `WAVE_SET_*.md`. The coordinator owns them.
- Never open a pull request. `gh pr` fails here (the proxy blocks GraphQL), and none is needed.
- Commit before any long gate, and push the commit (step 5).

## The fallback loop

Use it when the operator starts the session with the word `--loop` after the first message, because a
message from the coordinator did not reach an idle session. Run the checks above, then start:

```
/loop 10m Run the queue check of .collab/worker/WORKER.md on the collab branch (git fetch origin collab:refs/remotes/origin/collab, then git show origin/collab:.collab/worker/WORKER.md). When it says "queue: begin with <row>", do that task of .collab/<codename>.md by that file.
```

The coordinator writes the queue with `new-cloud-session.sh post`. At `queue: none`, wait for the next tick.
