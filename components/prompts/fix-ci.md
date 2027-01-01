<!-- prompt: fix-ci (one-shot) -->

# Transformation: fix CI

CI is red on PR #{{work_item}}. The checkout is the head of that pull request. Make it
green in one transformation and stop.

1. Read the work-item context below and `AGENTS.md`.
2. Reproduce the failure (run the suite), find the root cause, and fix it. Prefer the
   smallest change that makes the suite pass honestly — do not delete or skip tests to
   go green.
3. Leave your changes in the files. The workflow pushes them as **one commit** to the
   branch of the pull request.

Do not expand scope beyond making CI pass.
