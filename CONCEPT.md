# intentïon: the model

## The fixed point

`INTENT.md` says what must exist. Each part of the system works toward it. The product is the code that is the thing that you want. All the rest builds and keeps the product.

## The host is the interface

The work shows on GitHub: branches for parallel work, pull requests as gates, merges to land, Actions for compute. An orchestrator and a coding agent share no process state. They share issues, pull requests, review threads and checks, so a new process can take up the work.

## Two loops

|                 | The engine                                              | The loop of the kit                                     |
| --------------- | ------------------------------------------------------- | ------------------------------------------------------- |
| Who starts it   | One trigger on GitHub                                   | A person or a schedule starts a session                 |
| Where it runs   | One `claude -p` run in GitHub Actions                   | A Claude Code session, with sub-agents or cloud workers |
| State           | The checkout                                            | Git: the board, the plans, the branches                 |
| Result          | One draft pull request, or nothing                      | Tasks landed, merged and proved                         |
| Plan and memory | Outside the run, in a supervisor graph or with a person | In `INTENT.md`, `PLAN_*.md` and `NEXT.md`               |

## Why version 9 takes a loop back

Version 8 stopped owning the loop. GitHub Agentic Workflows, the Copilot coding agent and `anthropics/claude-code-action` run an autonomous delivery loop, so version 8 kept the one-shot run, the mission library and the link to a supervisor graph.

Version 9 adds a loop beside the engine. It is not a loop inside a run. It is the operating method of a repository:

- A person or a schedule starts a session.
- The state of the loop is in git, so a restart or a compaction loses nothing.
- Agents work elsewhere, in worktrees or in cloud sessions. The session lands their work with a proof of its content.
- The words of the person and each decision stay in the plans.
- One supervisor repository can hold the board of several repositories.

The engine stays as it was, and a repository takes it as the part `engine`.

## The kit

The loop is text and small programs, so it can be laid in a repository and versioned. The files are committed there, because a cloud session loads the skills of its repository. The master of each file is in this package. A fix goes here, and `update` carries it to each repository.

## The engine

- One trigger, one run, one draft pull request or nothing. A new trigger is the next step.
- A run is done when a draft pull request exists. The agent does not merge and does not set the scope.
- A pull request for an issue carries `fixes #N` in its commit.
- A supervisor graph (marginalia) can hold the intent, split it into issues and remember what closed each one.
- The mission library (`missions/`) and the benchmark (`benchmarks/`) measure what one run can deliver.
