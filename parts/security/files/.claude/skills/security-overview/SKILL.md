---
name: security-overview
description: Build one ranked security report across the repositories of repositories.toml from the GitHub alerts, a local secret scan, the state that clean gathers and a security review of open branches, then propose a task for each finding. Invoke for a security overview, the security state of the estate or an all-alerts read.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# security-overview

Findings stay in `private/security/`, which git ignores, because a repository is public or can become public. No
secret value reaches stdout, a log, a file or a report. The report is `private/security/SECURITY_OVERVIEW_<date>.md`.

The repositories are those of `repositories.toml`. The table `[supervisor]` is this one, and its folder is this checkout. In a command, `<owner/name>` is
the GitHub name, `<directory>` the folder and `<repository>` the short name.

## Steps

Run in this order. Collect each step's findings into the report as you go.

1. **Alerts.** For each repository and each kind, read the open alerts:

   ```bash
   gh api "repos/<owner/name>/dependabot/alerts?state=open&per_page=100" --paginate
   gh api "repos/<owner/name>/code-scanning/alerts?state=open&per_page=100" --paginate
   gh api "repos/<owner/name>/secret-scanning/alerts?state=open&per_page=100" --paginate
   ```

   A 403 or 404 means the feature is off for that repository. Record that as a coverage line, not
   as zero alerts. Keep the number, severity, advisory or rule, and path. Never read a secret
   alert's `secret` field into the report. Find the `NEXT.md` task that carries each alert
   (`grep -n` for the alert number or advisory); write the task id or "no task".
2. **Local secret scan.** Scan the whole history of each checkout:

   ```bash
   mkdir -p private/security
   gitleaks git ../<directory> --redact --no-banner --report-format json --report-path private/security/secrets-<repository>.json
   ```

   Exit 1 means findings. When `gitleaks` is not installed, record that the scan did not run. Read each one with its value redacted, and judge it a real key or a false positive.
3. **Estate state.** Run the `clean` skill's Part 1 gather only. Run no removal unless the operator
   agrees. Carry the unpushed work, the stale branches and worktrees, the failing workflows and the
   open security alerts it lists.
4. **Branch review.** For each repository, list the open branches with
   `gh api "repos/<owner/name>/pulls?state=open&per_page=100" --jq '.[] | "#\(.number) \(.head.ref) \(.title)"'` and
   `git -C ../<directory> branch -r --no-merged origin/main`. Run `/security-review` over each branch's diff
   against `main` (`git -C ../<directory> diff origin/main...<branch>`). Without that diff the review reads this
   repository. Carry the findings.

## Report

Write the report with these sections, in this order:

1. Ranking: every finding, most severe first. An open secret-scanning alert or a real key in the history
   is first, ahead of any severity. Each line gives severity, source step, repository, rule or
   advisory, and the board task or "no task".
2. Coverage: for each step and repository, what was read, and what could not be read and why.
3. Proposed tasks: one `NEXT.md` task for each finding with none. A task names the finding id and the
   severity, and gives no surface, key or location of a live key.
4. Per-step detail.

Add the proposed tasks to `NEXT.md` when the operator asks.
