<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# /build-intent in a copy of a template, in a cloud session, and where nobody answers

Read the section that fits once, at the start. The steps are those of `SKILL.md`, with these differences.

## A copy of a template

GitHub copies a template whole, so `repositories.toml` has the facts of the template. Correct them before step 1, and ask nothing:

```bash
bin/worktree-add supervisor factory
npx -y --min-release-age=0 @polycode-public/agentic-lib@{{kit_version}} update --here --target <worktree>
```

It reads the owner and the name from `origin` and the visibility from GitHub, and fills the files again. When it says that the folder stays because of a part, run it again with `--folder`: in a new repository nothing has the old name yet. When the repository is not new, and only got another name, leave the folder.

Commit in the worktree and push its branch. Until it is merged, the facts of the main checkout are those of the template. So run each program that reads them, `bin/merge`, `bin/state` and `bin/intent size`, in the worktree, and read `repositories.toml` there. `bin/watch-ci` asks for the repository of `origin`, so it is right in both. In the main checkout `bin/merge open` and `bin/merge merge` stop, and say so. Step 4 goes on in the same worktree, without its first line, and merges it, also with no part to add and with the answer "only the plan". When the branch `claude/factory` is there from an earlier session, go on with it.

## In a cloud session

`CLAUDE_CODE_REMOTE` is `true`. The session is on a machine of its own, and `bin/intent size` reads its limits there.

| In the steps | Here |
|---|---|
| Node | A machine of claude.ai has Node 22 first on `PATH`, and Node 24 in `/opt/node24/bin`. The hook of the session start puts Node 24 first. When `node --version` still says 22, as in a session with two repositories, start each call of Bash with `export PATH=/opt/node24/bin:$PATH`. It is there, so nobody installs it |
| A command of GitHub | REST works: `bin/merge`, `bin/state`, `bin/watch-ci`, `gh run` and `gh api repos/<owner/name>/...`, for the repositories of the session alone. GraphQL gets a 403, so `gh pr`, `gh issue` and `gh api graphql` work on the laptop alone |
| Open a pull request | `bin/merge open --head <branch> --title <title> --body-file <file>` |
| `/auto-merge` and `/watch` | They work as on the laptop. `bin/merge gates <n>` reads an open review thread here too. A `question` is never a pass: put it on the board |
| The command `agentic-lib` | It comes from another repository, and the session can get a 403 for that. Then take the package `@polycode-public/agentic-lib` at the same version from npm. When neither answers, `add` is a step of the person on their own computer. Print it, and go on with the plan |
| `bin/state` | It answers for the repositories of the session. The cloud workers, and a repository that the session does not have, say `UNKNOWN` with the cause |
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
