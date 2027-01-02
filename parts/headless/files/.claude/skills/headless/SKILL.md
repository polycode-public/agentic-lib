---
name: headless
description: Let a skill run in GitHub Actions with nobody there, and hold its cost by a cap for a run, a day and a month. Switch it on and off, start a run, read the ledger of the cost, say what the month has left, share one limit between several repositories, and say which skills can run so. Invoke for "/headless", "run this without me", "let the repository go on by itself", "what did the runs cost", "what has the month left" and "stop the headless runs".
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026-2027 Polycode Limited -->

# headless

The workflow `headless.yml` runs one skill with `claude -p`. It is off until a person has set three caps and switched it on.

| Command | What it does |
|---|---|
| `bin/headless look` | The switch, the caps, each run of this month with its cost, and what the day and the month have left |
| `bin/headless on --run <usd> --day <usd> --month <usd>` | Sets the caps and the switch. With no caps it keeps those that are set |
| `bin/headless off` | Turns it off, and stops the runs that are at work |
| `bin/headless daily <skill>`, `daily off` | What starts once a day. Nothing does until this is set |
| `bin/headless accept` | Accepts a change of the ledger that somebody made by hand |

For "what has the month left", run `look` and give its last lines.

## The first time

1. **The sign-in to a model**, one of the two:
   - A key. The person makes it in a workspace of its own at https://platform.claude.com, sets a limit of spend there, and runs `gh secret set ANTHROPIC_API_KEY -R {{github}}`, which asks for the key. That limit holds also when this part has a fault.
   - Amazon Bedrock, with the part `aws` after `bin/aws-setup`. Run `bin/headless-setup --dry-run`, give the person the output, and after the yes run `bin/headless-setup`. Its role can call the model of `headless/settings.mjs` and nothing else, and trusts `headless-run.yml` of `main` alone. The role has no limit of money: the person sets a budget with an alarm in AWS. From then on no key is used.
2. Set `can_approve_pull_request_reviews` to `true` in `.github/github-settings.jsonc` by the skill `github-settings`. Without it, a run leaves a branch and no pull request, and ends red.
3. Ask the person for the three caps. The caps 1, 5 and 50 US dollars are **provisional**: nobody has measured what a real task costs. Say so. After the yes: `bin/headless on --run 1 --day 5 --month 50`.
4. Start one by hand and read it: `gh workflow run headless.yml -R {{github}} -f skill=refine`, then `bin/headless look`.
5. Ask the person before `bin/headless daily <skill>`.

## Who starts a run, and what it reads

| Start | Who | What comes into the prompt |
|---|---|---|
| By hand, `gh workflow run` | An admin of the repository | The skill, and the words that this admin gives with `-f words="..."`, 1,000 characters at most |
| The label `headless:<skill>` on an issue | An admin | The skill alone. The title, the text and the comments of the issue stay out, also when the issue is the admin's own. The report comes on the issue |
| The schedule | The switch and `daily` | The skill alone. It does not start while a pull request of an earlier run is open |

GitHub lets people with fewer rights set a label or start a workflow. Such a run ends red and costs nothing. An issue, a comment and a pull request start nothing. What the run reads is `main` of this repository.

To give a task to a run, write it on the board or in a plan, or give words by hand. The part `engine` is the one that builds from the text of an issue.

## The money

- **A run takes its whole cap before it starts.** So no run starts that could pass the day or the month. At its end, what it cost takes the place of the cap.
- **claude is told to stop before the cap**, by `headroom` in `headless/settings.mjs`, because its last answer can pass the stop.
- **A cost that nobody knows counts as the whole cap**: a cancel, a run that broke off, an interrupt, a model with no price.
- The cost is the estimate of Claude Code. The bill can differ, so the limit at the provider is the last guard.
- A day and a month are of UTC.

**The ledger** is the branch `headless-ledger`, one file a month, one line a run: start, skill, model, who started it, cap, cost, result. Only the jobs with no model write it. Two that end at the same time both get their line, because GitHub refuses a write on an old version and the job tries again.

**When somebody edits it**, rewrites the branch or deletes it, the next run stops and names them. Look at the change with the person. Correct a wrong line by a commit on the branch. Then, after the yes, `bin/headless accept`. When the branch is gone, `bin/headless on` makes a new one, and the month starts at 0: tell the person what the lost one had.

**Several repositories that share one limit.** The owner sets one variable of the organisation, which each repository reads for itself:

```bash
gh variable set HEADLESS_SHARES --org <organisation> --visibility selected --repos app,site --body '{"limit": 50, "shares": {"app": 30, "site": 20}}'
```

A repository takes the lower of its own month and its share. It stops when it has no share, or when the shares are more than the limit. No repository reads another. A share that one does not use stays unused: the owner moves it by hand.

## What differs with nobody there

The model has the files of the repository and sub-agents. It has no command, no git, no GitHub and no network. The key is beside it, and a command could send it away. So a run can neither test, push nor merge. Another job with no model puts the change in one draft pull request. Read it as the work of a stranger. GitHub starts no check for it: close it and open it again to start them.

- **A question** is a row under `## Human-driven` of `NEXT.md` in that pull request, with the options and a recommendation. The run goes on with other work. Claude Code takes the tool for questions away (`--permission-prompts none`).
- **A sub-agent** works in the foreground. One in the background is stopped ten minutes after the last turn, and its work is lost.
- **No hook runs**, because a hook can load a file that the model changed. CI and the person check what a hook would.
- A change of `.github`, `.githooks`, `.claude`, `.agentic-lib`, `infra/iam`, `headless`, `CLAUDE.md`, `.mcp.json` or a link makes the whole change fall out.

**The skills that can run so today**, in `skills` of `headless/settings.mjs`:

| Skill | What it does in a run | What it leaves out |
|---|---|---|
| `refine` | Checks the rows of the board against the code, and writes them back | The state of GitHub, `git log`, its test, the push and `/board` |
| `write-plan` | Writes a plan from the words of the admin | Nothing |
| `plain-prose` | Corrects a document that the words name | Nothing |

**What the others lack:**

| Skills | What is not there |
|---|---|
| `iterate`, `do-next`, `wave-set` | Commands for worktrees and tests, a push, and a merge. They also wait for CI, and a run ends |
| `watch`, `auto-merge`, `auto-merge-dry-run`, `clean`, `unblock`, `board` | A sign-in to GitHub and git |
| `plan-review-loop`, `tech-debt-audit`, `capabilities`, `tool-versions` | `git`, `npm` or the network for the facts that they read |
| `build-intent`, `runbook` | A person: their work is the questions |
| `session-report`, `handover`, `compact-ready`, `cool-down`, `wake` | The session of a person, which they write about |

A skill of your own can go in `skills` when it does its work with files alone. Read it for commands first.

## Leave

`bin/headless off`, then `bin/headless-setup --remove` when there is a role. The branch of the ledger stays until the person deletes it.
