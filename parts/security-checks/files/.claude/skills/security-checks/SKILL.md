---
name: security-checks
description: Run the security checks of this repository, read their findings, correct them or allow one with a reason. Invoke when `bin/security-checks` or the workflow security-checks or codeql fails, before a pull request that changes a workflow or a dependency, before the repository becomes public, or when a person asks for the security checks.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# security-checks

| Command | What it does |
|---|---|
| `bin/security-checks` | All five checks. One line for each, then each place |
| `bin/security-checks workflows personal` | The checks that you name |
| `bin/security-checks tools` | Gets ESLint and its security rules into `target/security-tools` of the main checkout, which each worktree uses. Once on each machine, and in CI |

The workflow `security-checks.yml` runs them on each pull request. `codeql.yml` is apart. The settings are in `security-checks.json`.

## What each check stops

| Check | Stops | Correct it |
|---|---|---|
| `workflows` | An action with a tag, which its owner can move to other code | Write the commit of the tag, then the version in a comment |
| | A workflow with no `permissions`, or `write-all` | Name what each job needs. Start with `contents: read` |
| | A title, a branch or a comment of a stranger in a script, which then runs as code | Give the value in `env:`, and use `"$VARIABLE"` in the script |
| | `pull_request_target` or `workflow_run` that gets the code of a pull request, which then has the secrets | Use `pull_request`. Keep the privileged workflow to what reads no code of the pull request |
| `code` | `eval`, a command or a `require` from a variable, a comparison of a secret that leaks by time, hidden direction marks | Change the code, or allow it when no outside input reaches it |
| `audit` | A package with a known fault at `audit_level` or above | Update the package. The audit fix of npm does the simple cases |
| `licences` | A package that runs in the product with a licence that is not on the list | Choose another package, or add the licence when its terms suit the product |
| `personal` | An email address, a phone number or a path of a person's machine in a change | Use an address at `example.com`, a path from the root of the repository, or remove the value |

Secrets are the work of the part `secrets`.

## Read a finding

A line is `file:line: what`. The check `personal` prints two characters of a value and never the rest. Open the file at the line to see it. A finding with a commit is in the history of the branch, also when the file is correct now: a new branch without that commit removes it, and in a public repository a pushed value stays public.

Treat a finding as true until you can say why it is not.

## Allow a finding

Add one entry to `allow` in `security-checks.json`. Each entry has a `check`, a `reason`, and `what`, `where` or both. A change of this file is a change to review.

```json
{ "check": "code", "what": "security/detect-child-process", "where": "scripts/release.js", "reason": "the command is a fixed list" }
```

| Check | `what` |
|---|---|
| `workflows` | The action, the expression, or `permissions` |
| `code` | The rule |
| `audit`, `licences` | The name of the package |
| `personal` | The value itself. When the value must not be in the file, give `where` alone |

`where` is one file, or the start of a path with `*` at its end. No comment in a source file turns a rule off.

`tag_allowed` names each `owner/repository` whose actions and reusable workflows may use a tag. Keep it to your own.

## When a check is slow

- `code` is the slow one in a large repository. Build output in `target/`, `dist/`, `build/`, `coverage/` and `vendor/` is already left out. Allow nothing to make it fast: move generated code to one of those folders, or out of git.
- `audit` waits for the registry of npm. When it does not answer, the check fails with the reason. Run it again.
- `personal` reads each commit of the branch. A long branch takes longer.
- To get an answer soon on the machine, name the check that matters.

## CodeQL

Its alerts are in the Security tab. In a private repository it needs the paid code scanning of GitHub, and then the variable `CODEQL` with the value `on`. Turn off the default setup of code scanning in the settings, because GitHub does not take both.

## Not built here

- An SBOM is worth it when a customer or a rule asks which packages are in a release.
- Signed commits are worth it when more than a few people can push, or a release must show who wrote it.
- A ZAP scan is worth it when a site takes input from people and there is a test deployment that it may attack.

The versions of the tools of the check are in `lib/security-checks/code.mjs`, and no robot raises them: a new version comes with a new version of the kit.
