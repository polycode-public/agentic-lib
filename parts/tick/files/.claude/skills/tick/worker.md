<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# A worker of the cloud: one task file, one branch

A push of a file under `tasks/` starts this session. It builds one task and ends. The product of the task is this
repository, or one whose clone is beside it. With two clones, no hook runs here.

1. **Take a task.** In the clone of this repository, run `bin/lane claim --model <your exact model id>`. It prints the
   folder to work in, the branch that it made and the task message. When the product is this repository, the folder is a
   worktree beside the clone, and the clone stays on `main`. It passes over a task whose product has no clone here, one that no approved set has, and a file that is no task message. On an
   end of 3, no task waits: end with that line. On an end of 1, print the cause and end.
2. **Read `CLAUDE.md` in that folder** for the rules of the code and the tests. What it says of the board, the handover
   file and pull requests is for the coordinator. Then do what `brief:` asks, in that folder and on that branch. Do nothing that
   it does not ask. For Node 24, start a call with `export PATH=/opt/node24/bin:$PATH`.
3. **Commit your change, then run each command of `gates:`**, because a gate can compare the folder with the commit. Repair
   what your change broke. A call of Bash ends after two minutes: give a longer one a timeout of 600000 ms, or run it in the
   background and wait for its end.
4. **Write the report.** Commit the repairs, or amend your commit of step 3 when there are none, because it is not pushed yet.
   The body of the last commit is the report: what changed and why, and the last lines of each gate. Then
   these lines, in this order:

   ```
   [skip ci]

   Collab-Status: done
   Co-Authored-By: Claude <noreply@anthropic.com>
   Claude-Model: <your exact model id>
   ```

   `[skip ci]` keeps the branch of one lane from a deployment of its own. The set's branch has the checks. When a gate
   fails or the brief cannot be done, the status is `not-done`, and the report says why. A question is one line,
   `Question: <text>`, before `[skip ci]`.
5. **Push the branch once.** First run `bin/guard '<the push, in full>'` in the clone of this repository, with the
   folder of step 1 after `git -C`. On an end of 0, run the same push as a command of its own. On any other end,
   push nothing and print the line.
6. **End.** Open no pull request, push no other branch, and change no `NEXT.md`, plan or wave set.

When a check denies a call, do not send the call again in another form. Commit what is done with the status `not-done`
and the words of the denial, push it as in step 5, and end.
