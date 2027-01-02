---
name: spawn-repository
description: Make another repository of this factory from the template, and make one estate of the two - a supervisor above a repository that stands alone, which takes its board and its plans, or a build repository under a supervisor. Invoke for "/spawn-repository", "give this repository a supervisor", "move to level 5", "add a build repository" or "start a second product".
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2027 Polycode Limited -->

# spawn-repository

`bin/spawn-repository` does all the writing. This skill asks one time, shows the plan, and finishes what a program cannot write. The person may see this kit for the first time today: use plain words, and explain a name of the kit in the sentence that first uses it, with these words:

| Name | In plain words |
|---|---|
| Supervisor | A repository that plans the work on other repositories and has no product. Sessions start there |
| Build repository | A repository with a product, which a supervisor plans for. Its own code, tests and deploys stay in it |
| Board, plan, wave set | The list of open work (`NEXT.md`), one goal with its tasks (`PLAN_*.md`), and the tasks that go out together (`WAVE_SET_*.md`) |
| Template | The repository on GitHub that a new one starts as a copy of |

| This repository | The direction | What moves |
|---|---|---|
| Stands alone: `repositories.toml` has `[supervisor]` and no other table | `supervisor`: the new repository supervises, and this one is its first build repository | `NEXT.md`, each `PLAN_*.md` and `WAVE_SET_*.md`, `plans/`, and `sessions/HANDOVER.md` when git has it |
| Is a supervisor: it has other tables | `build`: the new repository is built from here | Nothing |
| Has a line **The board is in** in `NEXT.md` | None. Its supervisor has the board: run this skill there | |

## 1. Get ready

1. Work in the main checkout, on `main`, with everything committed and pushed.
2. In the direction `supervisor`, run `/handover` first. In a public repository the handover file is in `private/`, which git ignores, and no program copies it.
3. Write the sentence that says what the build repository is. In the direction `supervisor` that is this one: take it from `INTENT.md` or `README.md`. In the direction `build`, take it from what the person said.
4. Choose what you will recommend. The name of a supervisor is the name of this repository with `-factory`, and a product has the name that the person uses. The owner is the owner of this repository. A supervisor is private: it holds the plans, and it can supervise a public product.
5. Run the plan with these values. It writes nothing:

   ```bash
   bin/spawn-repository plan supervisor <owner>/<name> --private --about "<sentence>"
   ```

   `build` takes the place of `supervisor` in the other direction. When the plan refuses, each line names the reason and what to do. Do what is a session's work, tell the person the rest, and stop.

6. **The template** is the one that GitHub says this repository was made from. When GitHub names none, the plan stops and asks for `--template <owner>/<name>`. Tell the person where to look, and give the command the value that stands there: the README of agentic-lib, https://www.npmjs.com/package/@polycode-public/agentic-lib, names the template of the kit under "The six levels". A person who has a template of their own gives that one. Never guess a name.

## 2. Ask, one time

Print the whole plan in your message: what is made on GitHub, each write in each repository, what stays, each reference that will not work, and each line that says what everybody can read. Say first, in two sentences, what changes for the person: where the next session starts, and that nothing of the product moves.

**Say the cost too.** The repository itself costs nothing. The runs of its checks use the minutes of GitHub Actions: they are free in a public repository, and in a private one they count against the free minutes of the account. Going back is work by hand, because the board then moves again.

Then ask with one call of `AskUserQuestion`:

| Header | Question | Options, the recommended one first |
|---|---|---|
| Direction | Do I do what the plan above says? | yes, in this direction; no, stop here |
| Name | What is the name of the new repository? | the name of the plan; one other name |
| Who sees it | Who can see it? | private; public. A private repository gets no public supervisor, so then leave the question out |
| Owner | Who owns it on GitHub? | the owner of this repository; the account of the person, from `gh api user --jq .login`. With one owner, leave the question out, and name the owner in the first one |

- **The answer is the yes** for the repository on GitHub, for the commits on `main` of both, and for the settings of the new one. Ask nothing again.
- With another name, owner or visibility, run `plan` again with it, and print what changed. Stop only when it refuses.
- Where nobody can answer, print the plan and stop. This skill makes no repository without a yes.

## 3. Do it

Run the command of the plan with `apply` in its place and `--yes` at its end. It takes a minute or two.

- The new repository has everything on its `main` before one line leaves this one. **After a stop, run the same command again**: it goes on from there, and makes nothing twice. While both have the board, the first lines of the one in the supervisor say that the other one counts.
- Another session can work in this repository at the same time. When it pushed, the program stops, and the next run takes its rows along. What it did not push, a line `left:` names.
- When GitHub refuses to make the repository, as in a cloud session that has no right to it, the program prints an address. The person makes it there from the template, with the same name. Then run the command again with `--made`.
- A line `left:` is a step that is not done. In the direction `build`, the table of `repositories.toml` is on a branch when `direct_to_main` is `docs`. Open the pull request with the command of that line, and run `/auto-merge`.

## 4. Finish

1. Read the build repository, and complete the last section of `.claude/skills/orient-<short name>/SKILL.md` in the supervisor: what goes wrong for a session that comes from another repository.
2. Replace the `README.md` of the template in the new repository with a few lines on what it is.
3. Run `bin/in supervisor npm run test:kit` and `bin/in <short name> <its check>` in the folder of the supervisor. Correct each reference of the list "do not work from the supervisor" that an open task needs: `bin/paths <file>` places a path in code.
4. In the direction `supervisor`, tell the person, in this order:
   1. Open the next session in the folder of the new repository. The board, the plans and `/do-next` are there.
   2. `private/` stays. Copy by hand what the supervisor needs of it, such as the runbook.
   3. The parts that the plan names under "Yours afterwards", with their commands from `.agentic-lib/PARTS.md` of the supervisor. The file of a pool of cloud workers goes from `pool-supervisor.txt` here to `pool-<short name>.txt` there.
5. In the direction `build`, a goal for the new repository goes in a plan here: `/write-plan`.
