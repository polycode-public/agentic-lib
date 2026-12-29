---
name: secret-scan
description: Look for secrets in the history, the branches and the files of this repository with gitleaks, judge each finding, and do the work in the right order when one is true. Invoke when the hook or the workflow secret-scan refuses a change, before a repository becomes public, after a value was shown by mistake, or when a person asks for a secret scan, a history scan or an exposure check.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# secret-scan

`docs/SECRETS.md` holds the rules. Never print a value, never open the file at the line of a finding to look at it, and never try a found value at its issuer.

## Scan

Run `git fetch --all` first. Each command prints the rule, the file, the line and the fingerprint, with the value redacted. Exit 1 means a finding.

| What | Command |
|---|---|
| Every commit of every branch | `gitleaks git --redact --verbose --no-banner .` |
| What is staged | `gitleaks git --staged --redact --verbose --no-banner .` |
| Every file, also those that git ignores | `gitleaks dir --redact --verbose --no-banner .` |

The last one also reads `.env`, where a secret is in its place when git ignores the file. `git check-ignore <file>` answers that.

When gitleaks is not installed, say that the scan did not run. That is not a clean result.

## Judge

Judge a finding by its rule, its path, its entropy and the lines around it that hold no value.

| It is | Signs | Do |
|---|---|---|
| Real | A rule with the prefix of one vendor, in a configuration, a script or a log | "When it is real" |
| Not known | A person must look | Name the file and the line. The person looks at it, and answers "real" or "false" with no value |
| False | A test's own fixture, a hash, an id, an example of a vendor's documentation | The three steps at the end of `docs/SECRETS.md`, "The scans" |

Treat a finding as real until something shows that it is not. A key of a test account is real.

A record of a real finding goes to `private/security/`, when git ignores that folder. It never goes in an issue, a pull request, a commit message or the board. There, name only the secret and the word "replace".

## When it is real

1. **Not in a commit yet** (the hook at the commit refused it): take it out of the file. It stays good only when nothing showed it: no chat, no log, no push.
2. **In a commit that no push took**: replace the secret when a chat or a log also has it. Then take it out of the commit. A rewrite of history is the person's: print the command and wait.
3. **In a commit that was pushed**, on any branch and in any repository: it is used up.
   1. Replace it now, with the skill `key-rotation`. Do nothing else before the old one is refused.
   2. Read the issuer's log of use from the date of the commit. A use that nobody knows goes to the person at once.
   3. Take the value out of the files, and give the program the place of `docs/SECRETS.md`.
   4. Put the fingerprint, which starts with the commit, in `.gitleaksignore`, with the date of the replacement as its reason.
   5. Leave the history, unless the person asks for a rewrite. A rewrite breaks each clone, and it takes nothing back.

## What a public repository has shown

The history is one of the places. Look at each of these before a repository becomes public, and after a value was shown:

| Place | How |
|---|---|
| Each branch, tag and pull request, also a closed one | `git fetch origin '+refs/pull/*/head:refs/remotes/pull/*'`, then the scan of every commit |
| Alerts of GitHub, which also reads issues | The command below |
| Logs and artifacts of Actions | `gh run download <id> --dir <folder>`, `gh run view <id> --log > <folder>/<id>.log`, then `gitleaks dir` on that folder |
| Packages | `npm pack <name>@<version>` in an empty folder, unpack it, then `gitleaks dir` |
| The live site, with its source maps | `curl` of each script to a folder, then `gitleaks dir` |

```bash
gh api "repos/<owner/name>/secret-scanning/alerts?state=open" --paginate --jq '.[] | [.number, .secret_type, .html_url] | @tsv'
```

Never print that answer without the `--jq`: its field `secret` is the value. An answer 404 means that the feature is off, and not that there is no alert.

Use a folder outside the repository for the logs and packages, and delete it after the scan.

A fork, a clone and an index of a search engine keep what they took. So a public value is replaced, also when its commit is gone.

## Report

Line one: the count of real findings, or "No real finding". Then a table: the rule, the place, the judgement, and what is done. Then what the scan did not cover, and why.
