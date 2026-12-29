<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# A worker of the cloud: one task file, one branch

A push of a file under `tasks/` starts this session. It builds one task and ends. The clones are side by side: this
repository, and the product of the task. No hook runs here.

1. **Take a task.** In the clone of this repository, run `bin/lane claim --model <your exact model id>`. It prints the
   folder of the product, the branch that it made and the task message. On an end of 3, no task waits: end with that
   line. On an end of 1, print the cause and end.
2. **Read `CLAUDE.md` of the product**, then do what `brief:` asks, in that folder and on that branch. Do nothing that
   it does not ask. For Node 24, start a call with `export PATH=/opt/node24/bin:$PATH`.
3. **Run each command of `gates:`**. Repair what your change broke.
4. **Commit.** The body of the last commit is the report: what changed and why, and the last lines of each gate. Then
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
   folder of the product after `git -C`. On an end of 0, run the same push as a command of its own. On any other end,
   push nothing and print the line.
6. **End.** Open no pull request, push no other branch, and write nothing to this repository.

When a check denies a call, do not send the call again in another form. Commit what is done with the status `not-done`
and the words of the denial, push it as in step 5, and end.
