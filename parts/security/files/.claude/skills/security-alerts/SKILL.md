---
name: security-alerts
description: Count the open GitHub security alerts (Dependabot, code scanning, secret scanning) of the repositories of repositories.toml and check the local secret-scan hooks. Invoke for "/security-alerts", "any security alerts" or "security state". For a full ranked report use security-overview.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# security-alerts

## Steps

1. Check `gh auth status`. If it fails, ask once for `! gh auth login`. Without it, report the alerts as not read.
2. For each repository of `repositories.toml`, read the open alerts:
   - `gh api "repos/<owner/name>/dependabot/alerts?state=open&per_page=100" --paginate`
   - `gh api "repos/<owner/name>/code-scanning/alerts?state=open&per_page=100" --paginate`
   - `gh api "repos/<owner/name>/secret-scanning/alerts?state=open&per_page=100" --paginate`
   A 403 or 404 answer means the feature is off for that repository: report "off", not zero.
   Another failure is not zero alerts either: report "not read", with the cause.
3. For each checkout that has a `.githooks/` folder, check that `git -C ../<directory> config core.hooksPath` is `.githooks`, and that `gitleaks` is installed.

## Rules

- Never print a secret value, even from a secret-scanning alert: give the alert number, the secret type and the file.
- A finding goes to `private/security/`, which git ignores, and never into an issue, a pull request or a commit message. This holds in a private repository too, because a repository can become public.
- The skill changes nothing on GitHub or on a board. Each finding that needs work names the repository that takes the task.

## Report

Line one: the number of open critical and high alerts, or "No open critical or high alerts". Then: a table by repository (Dependabot critical/high/medium/low, code scanning, secret scanning, hooks), each critical or high alert with its package or rule and the fixed version, and the tasks to add. Name each repository that was not read and why.
