---
name: build-intent
description: Turn INTENT.md into a factory made for it and then into the thing itself. Write the intent with the person, show which parts of the kit suit it and what they cost, ask once, add them, plan each criterion with a task and a proof, and build the wave sets until each criterion is proved. Safe to run again at any time. Invoke as /build-intent [one paragraph], in a new repository, when INTENT.md changed, or when the person says "build this", "set up the factory" or "what can this repository do for me".
argument-hint: "[what must exist, for whom | the path of a document]"
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# build-intent

`INTENT.md` holds what a person wants. In a supervisor its line **The intent is in** names the file of the product, and that file is then the one that each step here means. This skill builds it, and asks one time. The person may see this kit for the first time today: use plain words, and explain a name of the kit in the sentence that first uses it.

## Where it is

The state is in the files, so run this first on each start, after a compaction and at each wake:

```bash
bin/intent
```

| It says | Go to |
|---|---|
| Only the text of the template | step 1 |
| Written, and not in a plan | step 1 when it has no criteria or a criterion has no label, else step 2 |
| `INTENT.md` and the plans differ | "When the intent changes" |
| A hole in the map | step 5 |
| Tasks are open | step 7 |
| Each criterion has its proof | say so in one line, and stop |
| The intent and its plans are in two repositories | tell the person to open the session in the supervisor that the line names, and stop |

In a cloud session (`CLAUDE_CODE_REMOTE` is `true`), and in a run where nobody can answer, read `.claude/skills/build-intent/places.md` now. When `github` in `repositories.toml` is not the owner and the name of the remote `origin`, which the start of the session also says, do its section "A copy of a template" before step 1.

## 1. The intent

Take the paragraph from the command or from `INTENT.md`. With neither, ask in one plain sentence: "In a few sentences: what must exist, who is it for, and what do they do with it?" Then write `INTENT.md` in the form of `.claude/skills/build-intent/forms.md`.

- Keep the person's words as they are. Never improve them. For a document in place of a paragraph, `forms.md` says what to copy.
- Write 3 to 7 criteria, and more when a document has more, `C1`, `C2` and so on. Each one is a single thing that a person can look at and answer with yes or no. A criterion that the person wrote keeps its words and gets a label.
- **Add no wish.** Write what you had to assume under `## Assumptions`: where it is served, what happens to data that a visitor types, what is left out.
- **Never make up a fact that only the person has,** such as opening hours, a price or an address. Name each one that is missing in step 3. When it does not come, it is a row for the person, and the work goes on with a text that says that the fact is to come.

Commit it to `main` (`git push origin main # this repository`). Do not ask whether it is right: the question of step 3 shows it.

## 2. The parts, the tasks and the machine

A part is a capability that the kit can add, such as tests in a browser. Read `.agentic-lib/PARTS.md` whole, then `.agentic-lib/INDEX.md` for what is here already (`npx -y --min-release-age=0 @polycode-public/agentic-lib@{{kit_version}} index` writes it). Then choose:

- **A part suits** when one of its signs ("Suits an intent with") is in the person's words, or in something that the intent cannot exist without. A form means that data arrives: something must receive it, keep it and guard it. Name that sign as the reason. No sign means no part. When two parts have the same sign, take the one that works by itself and offer the other. The factory itself works by pull requests, so a part for them always suits.
- **Six parts change how the work is done,** and not what is built: `engine`, `cloud-workers`, `relay`, `tick`, `board-page`, `estate`. Show them as on offer. Recommend one only when the person's words ask for it. `engine` also builds from `INTENT.md` by itself, so with this skill two builders would do one job.
- **What the intent needs and no part gives** is a task of the plan. Say it in one line under the table.

Sketch the tasks, and count the groups that share no file. Then read what the machine takes, with the facts and the reasons:

```bash
bin/intent size --tasks <n> --groups <n>
```

Read who can see the repository: `gh api repos/<owner/name> --jq .visibility`.

## 3. Show it, and ask once

Say in one line who can read the repository now, and that the person can change it at any time. Print these four things, then call `AskUserQuestion` one time with all the questions.

1. The criteria, the assumptions, and each fact that you need from the person.
2. **What I would add**, a table: `What it gives you (part) | Why you need it | Cost in a month | What only you can do`. Give the cost for this repository, public or private, and not the general sentence. List a person's step only when you cannot do it. You can install packages.
3. **On offer, and not needed now**, the same table with `When you would want it` in place of the second column.
4. The table and the reasons of `bin/intent size`, after this sentence: "A set is the work that goes live together. A lane is one helper that does its tasks in order; lanes work side by side." Then the level: the `capabilities` skill says at which of six levels the repository works. Name it, and do not ask for a higher one.

| Header | Question | Options, the recommended one first |
|---|---|---|
| Parts | Which parts do I add? | the whole first table; the same without the parts that need an account or money; only the ones that guard the repository |
| Set size | How much goes live at a time? | the rows of `bin/intent size`: the tasks, the time and the cost. Leave the question out when there is one row |
| How far | How far do I go without you? | to the last criterion, and I stop only for a step that is yours; to the end of the first set; only the plan |

- Give each option in the words of this intent, with what it leaves out. The person can always type another answer, such as a number of hours: run `bin/intent size --hours <n>` for it.
- When the work is billed by use, say so in the size question, and ask for the most that it can cost. Then run `size` with `--budget <usd>`.
- **The answer is the authorisation** for all that follows. Do not ask again between waves or sets.
- **Each write to a cloud account or a package registry still waits for a yes of its own,** at that moment, with the command in full.

Write the answers in the plan, in the person's words.

## 4. Add the parts

```bash
bin/worktree-add supervisor factory
npx -y --min-release-age=0 @polycode-public/agentic-lib@{{kit_version}} add <part> <part> --target <worktree>
```

`add` lays the parts that a part requires before it. In a repository with files of its own it can stop, name them and print a command with `--adopt`, which replaces them. **Do not run that command without the person's yes for those files.** First lay the other parts. Then show the person each file with what the part has there, or, where nobody answers, make it a row under `## Human-driven`, and go on.

In that worktree:

1. Fix the names in `[supervisor]` of `repositories.toml`, before the first sub-agent starts: `product`, `organisation`, `licence`, `workflows`, `tests`, and each key that a part names. Take them from the person's words and choose the rest. The comments there say what each one is. Then run the same command with `update --target <worktree>`. The prompt of each sub-agent says: "The names are in `repositories.toml`. Use them letter for letter, and make no other."
2. Do each step of a part that you can do. Install the packages of `package.json` and those that a part names under "Tools", with `npm --prefix <worktree> install`, and commit the lock file.
3. Run `check --target <worktree>`, commit, push the branch, open the pull request and run `/auto-merge`.

**This push also makes it live, and empty, when the intent is served to the public.** The first creation of a site takes minutes, and they pass while the work runs. So put in it the smallest thing that answers: the example of the part that deploys, and an empty first page when the intent has a page. The skill of that part says how. When no part on offer deploys it, the first task of step 5 builds the smallest way to serve it.

When the deploy waits for the person, such as for an account, print that step now with the skill or the command that does it. Go on with step 5, and start the deploy as soon as the step is done.

A change of who can see the repository is a step of the person: `https://github.com/<owner/name>/settings`, **Change visibility**. Before a repository becomes public, scan its whole history for secrets.

**When the repository has become public, take its settings along.** GitHub offers some of them to a public repository alone, such as the private report form that `SECURITY.md` names. So do this as soon as `gh api repos/<owner/name> --jq .visibility` says `public` for the first time, also when that is days later:

1. Set `visibility` to `public` in `repositories.toml`, and run `update`.
2. With the part `github-settings`, run `bin/github-settings plan`. It shows `security.private_vulnerability_reporting: false -> true` while the form is off. Show the person the plan, and after their yes run `bin/github-settings apply --yes`.
3. Without that part, and with a `SECURITY.md` that names the form, show the person this command, and run it after their yes: `gh api --method PUT repos/<owner/name>/private-vulnerability-reporting`.
4. Prove it: `gh api repos/<owner/name>/private-vulnerability-reporting --jq .enabled` says `true`.

## 5. Plan it

Write three documents on `main`, in the forms of `.claude/skills/build-intent/forms.md`:

1. The plan, with the name and the form of the skill `write-plan`: its roadmap, the person's words verbatim, the assumptions, the map of the criteria, and the tasks. Each task has the criterion that it serves and its own proof. A criterion that no test can prove says which person checks it, and what they look at. With the parts `film` and `deploy`, the proof of a criterion about a page can be a film: write `film <name> on the live address`. Then give the film its line in `shows` of `films/settings.js`. Each deploy that changes the page makes the film again, and its link in the comment of the pull request goes in `## The result`.
2. `WAVE_SET_<NAME>.md` for the first set. The code name comes from `/do-next`. Do not run `/wave-set` for it, because that skill asks questions that are answered here.
3. `NEXT.md`: a row for each step that only the person can do, under `## Human-driven` or `## Machine-ask`. `/iterate` writes the row of a task when the task starts.

Then these must pass:

```bash
bin/intent check
bin/state board
node --test test/kit/next-shape.test.mjs test/kit/plans.test.mjs
```

`bin/intent check` ends with 1 when a criterion has no task or no proof. Commit, and push `main`.

## 6. The first set is a walking skeleton

Its first task is the smallest use of the intent from one end to the other, with plain looks: the person does the thing once, and the result arrives. Its test is the journey that proves it. The next tasks make it right and complete, in the order of what teaches most. In the same task, set `check` in `repositories.toml` to a command that also runs the tests of the product, and write what the product is in `README.md` and at the start of `CLAUDE.md`.

When the first page, journey or stack of the intent works, take the examples of the parts away, in the same task or the next:

```bash
npx -y --min-release-age=0 @polycode-public/agentic-lib@{{kit_version}} remove-examples --target <worktree>
```

It names each example that you changed, and leaves it. A stack that is deployed stays in the account: the skill `aws-stack` says how to remove it.

When a part or a deploy waits for the person, order the tasks so that the ones that do not need it come first.

## 7. Build it

Write `approved <date>` in the status of the set, unless the answer was "only the plan". Then run `/iterate`. With cloud workers that have a session, and when `bin/intent size` gave them the work, run `/collab-loop <set>`. Where that skill starts `/loop`, give it the prompt `/build-intent`, so that each wake starts at "Where it is".

- **A step that only the person can do** stops that task alone. Print the step once, with its address or command in full, put its row on the board, and go on with all work that does not need it.
- **When a set is live,** run the proof of each criterion that it completes, on the live thing. Then define the next set as in step 5, and go on. Ask nothing.
- **The next size comes from this set.** After the merge, and the deploy when there is one, `bin/measure set <NAME>` writes its time in `measures/wave-sets.jsonl`, and `bin/intent size` reads it there. The start is the first task post to a cloud worker. For a set by sub-agents it is the commit that wrote `approved` or `building` in the status of the set, so push that commit before the first lane starts. To use other times, give `--task-minutes`, `--gate-minutes` and `--end-minutes`. `--task-cost` gives the cost.

## 8. Prove it, and rest

1. Read who can see the repository. When it became public and its settings did not follow, take the step of section 4. Then run every proof one more time on what is live. A proof that fails is a task, and step 7 goes on.
2. Read the person's words against what is live. Write at most five gaps. A gap that their words cover, and no criterion, gets a criterion and a task. An idea of your own is no gap: name it in the report.
3. In `INTENT.md`, tick each criterion that is proved, and write its line under `## The result`: the date, the proof and where to see it. A criterion that a person checks is ticked by their answer alone.
4. When a pass adds nothing, move the finished plans to `plans/archive/` and stop the loop. Report: what is live and where, each criterion with its proof, what waits for a person, the hours that it took, and what it costs in a month.

Then rest. Do not look for more work.

## When the intent changes

`bin/intent` names each difference. Plan those and nothing else, in the open plan, or in a new one when the old one is in the archive.

| Difference | What to do |
|---|---|
| A criterion with no label, or in no plan | give it the next free label, a row in the map and a task |
| A criterion with other words | take away its tick and its result, write its new words in the map, add a task |
| Words that no plan quotes | quote them, then correct the criteria that they change |
| A criterion that is gone | take its row out, and add a task that removes what only it needed |

Ask step 3 again only when the change needs a part that is not here. Then ask about that part alone.
