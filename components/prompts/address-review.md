<!-- prompt: address-review (one-shot) -->

# Transformation: address review

A reviewer has left feedback on PR #{{work_item}}. The checkout is the head of that
pull request. Address **all** of the feedback in one transformation and stop.

1. Read **every source of feedback** in the work-item context below: the PR body, its
   comments, its reviews and the comments on lines of the diff. Act on the substance
   wherever it appears — do not no-op just because the feedback is a comment rather
   than a formal review. Read `AGENTS.md` and `INTENT.md`.
2. Make the changes that resolve the feedback. Update tests so the suite passes.
3. Leave your changes in the files. The workflow pushes them as **one commit** to the
   branch of the pull request. It opens no new one.
4. Say in your answer what you did for each comment, and which one you left and why.

One review round is one revision — never a per-comment chain. Do not change what the
feedback does not ask for.
