<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# /build-intent in a cloud session, and where nobody answers

Read this once, at the start. The steps are those of `SKILL.md`, with these differences.

## In a cloud session

`CLAUDE_CODE_REMOTE` is `true`. The session is on a machine of its own, and `bin/intent size` reads its limits there.

| In the steps | Here |
|---|---|
| `gh pr`, `gh issue` and `gh api graphql` | GitHub answers 403, because they use GraphQL. Use the GitHub tools of the session, or `gh api repos/<owner/name>/...` |
| Open a pull request | `gh api repos/<owner/name>/pulls -f title=<title> -f head=<branch> -f base=main -f body=<body>` |
| `/auto-merge` | Its gates hold. Read them by REST: `pulls/<n>`, `commits/<sha>/check-runs` and `pulls/<n>/comments`. REST does not say whether a thread is resolved, so a comment with no answer blocks. Then `gh api -X PUT repos/<owner/name>/pulls/<n>/merge -f merge_method=merge -f sha=<head>` |
| The command `agentic-lib` | It comes from another repository, and the session can get a 403 for that. Then take the package `@polycode-public/agentic-lib` at the same version from npm. When neither answers, `add` is a step of the person on their own computer. Print it, and go on with the plan |
| `bin/state` | `bin/state board` answers. The parts that read GitHub say UNKNOWN |
| A cloud account or a package registry | There is no sign-in. GitHub Actions deploys from `main`. The setup of the account is a step of the person, on their own computer or in their browser |
| `/loop` and a wait | The machine pauses after a few minutes with no activity. Wait for a run in a command that polls, with a limit of ten minutes, and start it again |
| `/collab-loop` | It starts sessions from a computer with a terminal. Here use `/iterate` |

A session with two or more repositories loads no hook. Then nothing checks a push to `main`: read "Git" in `CLAUDE.md` before each one.

## Where nobody answers

This is a run of `claude -p`, or a session with no `AskUserQuestion` tool, or one where that call is refused. Do not wait and do not ask in the text.

1. With no intent in the command or in `INTENT.md`, stop. Say that `INTENT.md` needs one paragraph.
2. Take the recommended answer of each question. Leave out each part whose step needs a person, an account or money, and name it in the report. The repository keeps its visibility.
3. Write each of these answers in `INTENT.md` under `## Assumptions`, with the words "nobody was there to answer".
4. Plan everything. Build the first set, up to its open pull request.
5. **Start nothing that needs a yes:** no merge, no deploy, no write to a cloud account or a registry, no change of the settings of GitHub, no cloud session. Each one is a row in `NEXT.md` with its command.
6. When a push to `main` is refused, put the documents on the branch of the pull request.
7. End with the report: the address of the pull request, the assumptions, and the first step of the person.

The next session with a person starts at `bin/intent`, shows the assumptions and asks step 3 one time.
