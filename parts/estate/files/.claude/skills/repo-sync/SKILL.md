---
name: repo-sync
description: Sync every git checkout of repositories.toml with its GitHub repository by a fetch and a fast-forward of clean branches, and report divergence. It also adds a repository to the estate. Invoke for "/repo-sync", "sync the repositories", "are the checkouts current" or "add a repository".
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# Repository sync

Sync each checkout of `repositories.toml` with its `origin`. Each checkout is a folder beside this repository, and
`<directory>` is its `folder`. Report a repository that has no checkout as missing, with the clone command:
`git -C .. clone git@github.com:<owner/name>.git <directory>`.

1. `git -C ../<directory> fetch origin --prune`
2. When the checked-out branch is strictly behind its origin counterpart and the working tree is clean, fast-forward with
   `git -C ../<directory> merge --ff-only`.
3. Never merge, rebase, force-push, or touch a repository with uncommitted changes or a branch that diverged. Report those instead.

When a fetch fails, report the local refs as of the last fetch (the time of `.git/FETCH_HEAD`).

Finish with a table: repository, branch, behind and ahead after the sync, uncommitted files, the state of the read (`fresh`, `stale`
with the time of the last fetch, or `missing`), and what was skipped and why. Name each local branch whose upstream is marked
`gone`. It is a candidate for cleanup, and this skill only reports it.

## Add a repository

These steps are for a repository that exists. `/spawn-repository` makes a new one, with its table and its skill.

1. Clone it beside this repository, when it has no checkout.
2. Add its table to `repositories.toml`. The head of that file describes the keys.
3. Make its skill `orient-<name>`:

   ```bash
   bin/orient <name> --about "<what the repository is, in one sentence>"
   ```

   The program writes `.claude/skills/orient-<name>/SKILL.md` from the table and from the documents that the checkout has. It
   replaces no file.
4. Read the repository, and complete the last section of the skill: what goes wrong for a session that comes from another
   repository. Delete a line of the order that no work needs. The skill is this repository's own from then on.
