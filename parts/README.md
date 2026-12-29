<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# The parts

`npm run catalogue` writes this file from `parts/*/part.toml`. Do not change it by hand: `npm test` fails when it is behind. `src/README.md` describes the keys.

A part is one capability that a repository adds with `agentic-lib add <part>` and takes away with `agentic-lib remove <part>`.

## board-page

The board as a page on a private GitHub Pages site, renewed by each push to main.

- **Suits an intent with:** a team that reads the board; a board that a phone shows.
- **Skills:** `/board-page`.
- **Accounts:** GitHub Enterprise Cloud, because only its organisations can make a Pages site private.
- **Tools:** gh, signed in with write access to the repository.
- **Cost:** None for a month on its own. Each renewal uses about one minute of GitHub Actions.
- **Steps of a person:** say yes to GitHub Pages, and set the variable BOARD_PAGE; look at the site one time from a browser that is signed out.
- **Proof:** The site shows the board to a person who is signed in, and a browser that is signed out gets the sign-in page of GitHub.

## cloud-workers

Claude Code cloud sessions build the tasks of the board, each on a private copy of the repository.

- **Suits an intent with:** many tasks at the same time; work that goes on while the laptop sleeps; tests that are too heavy for one computer.
- **Skills:** `/collab-loop`, `/document-check`, `/new-cloud-session`.
- **Accounts:** claude.ai with Claude Code cloud sessions; a GitHub organisation or user that can hold private repositories.
- **Tools:** gh, git, jq and the claude CLI.
- **Cost:** None for a month on its own. The sessions count in the usage of the Claude plan.
- **Steps of a person:** make the cloud environment on claude.ai/code one time; give the Claude GitHub App access to each work repository; start each session in a terminal or from a link.
- **Proof:** A worker replies `ready: <codename>`, and its branch claude/<codename>-<task> lands.

## engine

Issues and INTENT.md become draft pull requests in GitHub Actions, by one `claude -p` run for each trigger.

- **Suits an intent with:** a library, a command or a small page in Node.js that one run can build from one issue; a wish that work goes on with no session open.
- **Accounts:** an Anthropic API account, or an AWS account with Amazon Bedrock and a role for GitHub OIDC.
- **Secrets:** `ANTHROPIC_API_KEY`: the key of the Anthropic API; `AWS_OIDC_ROLE`: the ARN of the role, in place of the key, with the variables CLAUDE_CODE_USE_BEDROCK and ANTHROPIC_MODEL.
- **Cost:** About 3 to 7 USD a month for the daily pass, and 0.10 to 0.24 USD for each delivery, with Claude Haiku 4.5.
- **Steps of a person:** make the secret in the settings of the repository; in the settings of GitHub Actions, let workflows create pull requests; review and merge each draft pull request.
- **Proof:** An issue with the label `ready` becomes a draft pull request whose text has `fixes #N`.

## estate

Keep the checkouts of several repositories current, and make a skill that says how to start work in each.

- **Suits an intent with:** one board for several repositories; more than one repository that work must keep current.
- **Skills:** `/repo-sync`.
- **Tools:** git, with access to each repository.
- **Cost:** None.
- **Steps of a person:** write the table of each repository in repositories.toml, and one sentence on what it is.
- **Proof:** `/repo-sync` gives a line for each table of repositories.toml.

## security

Read the security alerts, rank the findings of every source, and review the code by the kind of product.

- **Suits an intent with:** people who sign in; payments or personal data; an agent that holds credentials; a repository that becomes public.
- **Skills:** `/code-security-review`, `/security-alerts`, `/security-overview`.
- **Accounts:** for a private repository, the paid security features of GitHub when their alerts are wanted.
- **Tools:** gh with read access to the alerts; gitleaks, for the scan of the history.
- **Cost:** None for a month on its own.
- **Steps of a person:** decide on each finding that is accepted and not corrected.
- **Proof:** `/security-alerts` gives a count or "off" for each repository, and git ignores the folder of the findings.

## tick

One tick at a time takes a lock, does the commands of the board page and moves the lanes of a set in the cloud.

- **Suits an intent with:** work that goes on with nobody at the computer; a set that a person starts from a phone.
- **Skills:** `/tick`.
- **Accounts:** claude.ai with cloud scheduled tasks, for a tick in the cloud.
- **Tools:** gh and git.
- **Cost:** None for a month on its own. A tick in the cloud counts in the usage of the Claude plan.
- **Steps of a person:** put the GitHub logins that may send commands in .agentic-lib/allowed.json; make the two scheduled tasks on claude.ai, for the cloud.
- **Proof:** `bin/tick lock` and then `bin/tick unlock` each end with 0, and the branch `tick` is on GitHub.
