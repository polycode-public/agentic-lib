---
name: session-report
description: Write the session's report in private/sessions/ from the measures, git and the transcripts - what landed, what worked, what was lost and ranked improvements. Invoke when the operator asks for a session report, an account of the session or "how did this session do".
---
<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# session-report

One file for each session: `private/sessions/REPORT_SESSION_<id>_<YYYY-MM-DD>.md`. Git ignores `private/`. The report leads with the result and its mechanisms, then each loss with a suggested improvement and its value. Every figure is measured, never recalled.

## The file name

`<id>` is the first six characters of the base64 SHA-256 of the session id (the last part of the session URL):

```bash
printf '%s' "$SESSION_ID" | shasum -a 256 | cut -d' ' -f1 | xxd -r -p | base64 | tr '/+' '_-' | cut -c1-6
```

`<date>` is today's UTC date. A second run in the session overwrites the file.

## Read the measures first

1. Read the newest report in `private/sessions/`. List each measure that it names, with its value. Say so when there is none.
2. Write the missing rows:

   ```bash
   bin/measure backfill --from <session start day>
   bin/measure set <NAME>        # each wave set that reached main in the session
   ```

3. For each ended day since the last report with no value, count the operator's messages, read them and class each:

   ```bash
   bin/measure typed --date <day> --list
   bin/measure field --date <day> operatorQuestionsAndCorrections '{"typed":<n>,"questions":<n>,"corrections":<n>,"pastes":<n>}'
   ```

   A question asks for a fact or state. A correction changes what the session does. A paste is a command that the session could not run.
4. For each measure of step 1, find the old and the new value.
5. Commit the new rows of `measures/` and push them to `main` of this repository. When the push guard refuses them, send them by a pull request.

`bin/measure --help` defines each measure. For an `unknown` measure, write `unknown` and the row's cause, then:

| Measure | Write in its place |
|---|---|
| `operatorQuestionsAndCorrections` | For the day in progress, the count of `bin/measure typed --date <today>` with the classes |
| `tokensPerTask` | The sum of `subagent_tokens` of the completion notices |
| `tasksInSeriesForASharedFile` | No figure when there is no wave set |

## Gather what no measure gives

Tee each command to a scratchpad file before you filter it. A figure counts every repository of `repositories.toml` unless the text names one.

```bash
awk -F'"' '/^\[/{own=($0=="[supervisor]")} /^folder = /{checkout=own ? "." : "../"$2} /^github = /{print checkout, $2}' repositories.toml | while read -r checkout github; do
  echo "## $github"
  git -C "$checkout" log --since="<session start ISO>" --format='%h' --grep="<session id>" --no-merges | wc -l
  gh api -X GET search/issues -f q="repo:$github is:pr is:merged <session id>" -F per_page=100 --jq '.items[] | [.number, .closed_at, .title] | @tsv' || echo "UNKNOWN: the pull requests were not read"
done
git -C <checkout> diff --shortstat <main at session start>..<main now>
```

`<checkout>` is `.` for this repository and `../<folder>` for one beside it, as the first line of the block makes it.

- **Output:** commits, pull requests and hand-written lines. Count report documents and generated files apart. Board tasks closed are the removed rows in `git log -p --since=<start> -- NEXT.md # this repository`.
- **Elapsed:** from the first agent dispatch to the live deploy or the last merge. A wave set has `hoursToProd`.
- **LLM spend:** sum `subagent_tokens` for each agent with its model. Estimate the main session from turns and context size, and say that it is an estimate.
- **Cost of runs:** the rows give `jobMinutes`, `prodDeploys`, `testRuns` and `failedThenPassed`. A public repository bills no minutes. Give the private-rate figure beside it. A repository with `visibility = "private"` is billed.
- **Causes:** read the runs and the transcript for the cause of each loss and each correction of the operator. List the new requirements.

## The report's shape

1. **Result line:** pull requests merged, tasks closed, commits, hand-written lines, generated files, what is live, and the board's state.
2. **Method, in prose.** First person, the operator's voice, four to six sentences, ready to send. It states what the operator does, what the sessions do, what the operator decides, what landed, and the next area to develop. The shape:

   > I use Claude Code as a coordinator. I write the plan and the rules into the repository, it dispatches agents on separate branches, merges what passes the tests, and I make the decisions it cannot.

3. **What worked:** one table, a row for each efficiency (elapsed time, LLM cost, CI minutes, operator input, quality), with the figure and the named mechanism that a later session can repeat.
4. **Room for improvement:** first the measures of the last report (measure, old value and date, new value and date). Then one row for each loss: measure, value, cause and improvement. Name a measure by its field and the date or set of its row (`repositories.app.testRuns`, `measures.hoursToProd`). A loss with no field says `no measure`, with its figure and source.
5. **Placement:** where the session sits against published anchors, with the anchors cited and constructed scales labelled.
6. **Suggested improvements:** one line each, ranked by value: what to change, the measured loss that it removes, the field that will show it, and the board task that covers it.

## Anchors

`anchors/` beside this file holds one file for each source of the kit. `measures/anchors/` holds this repository's own, and a file there replaces the kit's file of the same name. Each has `source`, `url`, `retrieved`, `query`, `efficiencies` and `read` (`page` or `search-summary`). The body lists facts, one a line, as the source states them.

**Maximum age: 30 days.** When an efficiency has no anchor inside that age, search for one published in the last three months, and write that source's file in `measures/anchors/`. Never change a file of `anchors/`: the check of the kit fails on it. Leave a source with nothing current, and name it as stale. Prefer to read the page. Commit new anchors.

## The suggested improvements

The report suggests and opens no board task. Every loss gets one suggestion. Rank by value, and say why where units differ. A loss whose remedy the operator keeps for themselves (spend, delete, a credential) gets a way to handle the block, never a pre-authorisation. The operator picks which become rows.

## Write-back

Keep the licence header on the report. Do not commit it. Commit new anchors to `main` of this repository and push. In the reply, give the file path and the result line, and end with the ranked suggestions and their values.

The report is not a transcript or a self-assessment. Mark an estimated figure "estimated" and say how.
