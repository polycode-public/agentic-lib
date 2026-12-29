<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# The parts

`npm run catalogue` writes this file from `parts/*/part.toml`. Do not change it by hand: `npm test` fails when it is behind. `src/README.md` describes the keys.

A part is one capability that a repository adds with `agentic-lib add <part>` and takes away with `agentic-lib remove <part>`.

## engine

Issues and INTENT.md become draft pull requests in GitHub Actions, by one `claude -p` run for each trigger.

- **Suits an intent with:** a library, a command or a small page in Node.js that one run can build from one issue; a wish that work goes on with no session open.
- **Accounts:** an Anthropic API account, or an AWS account with Amazon Bedrock and a role for GitHub OIDC.
- **Secrets:** `ANTHROPIC_API_KEY`: the key of the Anthropic API; `AWS_OIDC_ROLE`: the ARN of the role, in place of the key, with the variables CLAUDE_CODE_USE_BEDROCK and ANTHROPIC_MODEL.
- **Cost:** About 3 to 7 USD a month for the daily pass, and 0.10 to 0.24 USD for each delivery, with Claude Haiku 4.5.
- **Steps of a person:** make the secret in the settings of the repository; in the settings of GitHub Actions, let workflows create pull requests; review and merge each draft pull request.
- **Proof:** An issue with the label `ready` becomes a draft pull request whose text has `fixes #N`.
