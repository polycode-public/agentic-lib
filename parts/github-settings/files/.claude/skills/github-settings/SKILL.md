---
name: github-settings
description: Compare the settings of a GitHub repository with .github/github-settings.jsonc and write the difference. Invoke after a repository is made, after a new required check, when a rule of GitHub stops a merge or a push, and when the operator asks for the branch rules, the environments, secret scanning or Dependabot settings.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# github-settings

```bash
bin/github-settings plan                    # reads GitHub, writes nothing
bin/github-settings apply                   # asks for a yes on the terminal
bin/github-settings plan --repo <name>      # a table of repositories.toml
```

`apply` changes a repository on GitHub. Show the operator the plan and wait for a yes. Add `--yes` only after it.
The sign-in of `gh` needs the admin role. The token of a workflow does not have it.

## The order for a new repository

1. Push the first commit to `main`. Wait until the checks pass.
2. `bin/github-settings plan`, then `apply`. A required check with no run that passed waits, and the plan says so.
3. Run `apply` a second time. It changes nothing when the repository is in line.

A ruleset that requires a check with no run stops each merge. That is why the name waits.

## How to read the plan

| Heading | Meaning | What to decide |
|---|---|---|
| to change | `now -> wanted`, written by `apply` | Is GitHub wrong, or is the file wrong? Correct the file first |
| Waits | A required check that has not passed on `main` | Fix or run the check, then apply again. A wrong name waits each time |
| Can cost money | GitHub can bill the entry for a private repository, for each person who commits | Tell the person the price from GitHub's page. Only their yes puts `pay_in_a_private_repository` to true |
| Not offered | The plan, the visibility or the organisation does not give it | Leave it, or delete the entry from the file |
| On GitHub and not in the file | Nothing changes it | Add it to the file, or remove it in the web page |
| Secrets and variables | A workflow reads a name that GitHub does not have | A person sets the value. Never ask for it in the chat |
| Warnings | An action that the settings would stop | Add its line to `patterns_allowed`, or pin it by commit, before `apply` |

- The ruleset stops a workflow that pushes to `main`, such as a release that commits a version. Add its app to the
  bypass list of the ruleset in the web page first. `apply` keeps it.
- A job that `if:` skips counts as passed for a required check. Do not require a job that can skip the proof.
- A name of a matrix job has its value: `test (1)`.
- When a rule stops a merge, read the names of the runs of the pull request, and compare them with `required_checks`.
- To lower a rule or to delete an entry that GitHub has, use the web page. `apply` only adds rules.

## What a person does in the web page or a terminal

- The value of a secret or a variable: `gh secret set <NAME>` asks for it, `gh variable set <NAME>` too.
- The install of a GitHub App, and the repositories that it can read.
- A paid feature, or a change of the plan of the account.
- A setting that the organisation holds for all its repositories: change it in the settings of the organisation.

## The file

`.github/github-settings.jsonc` belongs to the repository. With `--repo`, the file of that repository is read when it
has one, and this repository's file when it has none. Repositories that share their settings have no file of their own.

## Dependabot

`.github/dependabot.yml` is the file that the kit laid once. It names GitHub Actions and npm. Do not add a second file.

- Add one `updates` entry for each other manifest: `pip` or `uv`, `maven`, `gradle`, `docker`, `cargo`, `gomod`.
- For actions of your own in `.github/actions/`, use `directories: ["/", "/.github/actions/*"]`.
- For a package in a folder, add the folder to `directories`.

## The keepalive

`.github/workflows/keepalive.yml` keeps the schedules on. A part with a scheduled workflow needs no other action.
`gh workflow run keepalive` runs it now.
