---
name: tech-debt-audit
description: Audit the technical debt of the repositories of repositories.toml with six published methods (Fowler quadrant, SQALE cost, Tornhill hotspots, ISO/IEC 25010, DORA, supply-chain debt) and write one ranked report with a trend and proposed TD tasks. Invoke for a tech-debt audit, a repository hygiene report, or "how much tech debt do we have".
---
<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# tech-debt-audit

One read-only pass over the repositories. It writes one file:
`private/security/REPORT_TECH_DEBT_AUDIT_<YYYY-MM-DD>.md`. Git ignores `private/`, and the report can name
weaknesses of public repositories. The newest audit in that folder is the model for the shape and the
baseline for the trend. The first audit has neither.

In this skill `<repository>` is a short name of `repositories.toml` for `bin/in`, and `<owner/name>` its GitHub name.
`<checkout>` is `.` for this repository (`supervisor`), and `../<folder>` for one beside it, with its `folder` in that file.

The pass changes no file in any repository except the report. It writes nothing to GitHub,
AWS or any service. All GitHub and AWS calls are reads.

## 0. Before the pass

1. `git -C <checkout> fetch -q origin && git -C <checkout> pull -q --ff-only origin main` in each repository. Record each `main` head in the report.
2. Read the previous audit, the newest `REPORT_TECH_DEBT_AUDIT_*.md`. Copy its **Decisions** table. A task that the operator declined is not proposed again. Its finding stays in the figures, marked "declined".
3. Read `NEXT.md` for the open TD tasks. Take the next free TD number from `NEXT.md` and from its history: `git log -S'**TD' -- NEXT.md # this repository`. Use rank order as the label order, and one numbering only.
4. Read each repository's `CLAUDE.md`. Judge each repository against its own rules.

## 1. Scope

Each repository of `repositories.toml`: code, tests, workflows and docs. This repository also has the board, the
plans, skills and hooks. The files that `.agentic-lib/kit.json` names are the kit's: a finding in one is for the kit. An archived repository (`archived = "yes"`) takes no fix:
read only the live references to it from the others, and what of it still runs.

Read tracked files only (`git -C <checkout> ls-files`). Never read `node_modules/`, `target/`,
`cdk.out/`, `build/` or `.claude/worktrees/`. A count over the file system counts every worktree again.

## 2. How to run it

Dispatch one Sonnet sub-agent for the measurement, from a fresh `origin/main` in each repository.
Its brief is sections 1, 3, 4 and 5 of this skill, plus the brief constants (no `Agent` tool, no
edits, every figure with its command). The sub-agent returns the whole report as Markdown in its
final message, and the coordinator writes the file.

When the session has no free agent budget, run the same commands in the main context.

## 3. Methods

Name each method and its source in the report.

| # | Method | Source | What to produce |
|---|---|---|---|
| 1 | Technical-debt quadrant | Martin Fowler, "TechnicalDebtQuadrant" (martinfowler.com, 2009) | Each finding as reckless or prudent, deliberate or inadvertent. The basis is the repository's own rules and whether a tool exists that would have caught it |
| 2 | SQALE remediation cost | Jean-Louis Letouzey, "The SQALE Method" (2010) | Hours for one engineer per finding, summed by characteristic. Say that the hours are estimates |
| 3 | Hotspots | Adam Tornhill, "Your Code as a Crime Scene" (2015) | Top files per repository: commits in 12 months × lines, with the maximum indent as the nesting proxy and the longest function |
| 4 | Quality characteristics | ISO/IEC 25010:2011 | Maintainability, reliability, security, performance efficiency and portability as the frame for every finding |
| 5 | Delivery view | Forsgren, Humble, Kim, "Accelerate" (2018); dora.dev | Deploy frequency, change failure rate, p50 and maximum duration per key workflow |
| 6 | Dependency and supply-chain debt | OWASP Top 10 2021 A06; OpenSSF Scorecard "Pinned-Dependencies", "Dependency-Update-Tool" | Open Dependabot alerts by severity and scope, packages a major version behind, SHA-pinned actions, Node, Java, Python and CDK versions |

## 4. Commands

Every figure comes from a command. Give each command an appendix reference (A-n) and cite it
next to the figure. Never estimate a count that a command can measure. `<src>` is the extensions of the
repository's code: `js|mjs|java|py|yml|css|html`.

| Ref | Measure | Command |
|---|---|---|
| A-1 | Tracked files | `git -C <checkout> ls-files \| wc -l` |
| A-3 | Hotspots | `git -C <checkout> log --format= --name-only --since=12.months \| grep -E '\.(js\|mjs\|java\|py\|yml\|css\|html)$' \| grep -v -E 'node_modules\|bundle\|package-lock' \| sort \| uniq -c \| sort -rn \| head -40`, then `wc -l` and the deepest leading-space count per file with `awk` |
| A-4 | Largest code files | `git -C <checkout> ls-files \| grep -E '\.(js\|mjs\|java\|py)$' \| (cd <checkout> && xargs wc -l) \| sort -rn \| head` |
| A-5 | Longest function | `grep -n -E '^(export )?(async )?function \|^ *def ' <file>` and the gap to the next match |
| A-6 | Delivery | `gh run list -R <owner/name> --created ">=$(date -u -v-30d +%F)" --limit 1000 --json conclusion,workflowName,createdAt,updatedAt`, grouped by `workflowName`; duration = `updatedAt − createdAt` |
| A-7 | Dependabot alerts | `gh api "repos/<owner/name>/dependabot/alerts?state=open&per_page=100" --paginate --jq '.[] \| "\(.security_advisory.severity) \(.dependency.scope)"'` |
| A-8 | Outdated packages | `bin/in <repository> npm outdated --json` where `node_modules` exists; major = the first version segment differs. In a Python repository, `bin/in <repository> uv tree --outdated` |
| A-9 | Pinned actions | `git -C <checkout> grep -h -E '^\s*-?\s*uses:\s+[^./ "'"'"']' -- .github`, then count the lines with `@[0-9a-f]{40}` |
| A-10 | Lint state | `git -C <checkout> grep -c 'eslint-disable' -- '*.js' '*.mjs'`; `git -C <checkout> grep -I -n -E '\b(TODO\|FIXME\|HACK\|XXX)\b'` |
| A-11 | Skipped tests | `git -C <checkout> grep -E '\b(it\|test\|describe)\.(skip\|fixme\|todo)\b' -- '*.js' '*.mjs'`; `@Disabled`; `pytest.mark.skip` |
| A-12 | Test shape | `git -C <checkout> ls-files <dir> \| grep -E '\.(test\|spec)\.(js\|mjs)$\|Test\.java$\|test_.*\.py$'` and the line count per test directory |
| A-13 | Test time | `bin/in <repository> <check>`, the `check` of `repositories.toml`, and its duration line |
| A-15 | Dead code | `bin/in <repository> npx --yes knip@6 --no-progress --reporter json` (it exits 1 when it finds anything). Count unused exports, dependencies and files. Where no tool fits, the finding goes under "Not measured" |
| A-16 | Duplicate files | `git -C <checkout> ls-files -s` per repository, joined on blob hash, without lock files, images and `.md` |
| A-18 | Rotting docs | every backtick path in each repository's `CLAUDE.md`, `README.md`, `NEXT.md` and `PLAN_*.md`, checked against `git -C <checkout> ls-files` by path, then by basename. With the part `cloud-workers`, `bin/documents dead` covers the repositories that have workers |
| A-19 | Size of live docs | `wc -l NEXT.md PLAN_*.md CLAUDE.md <checkout>/CLAUDE.md`; `git -C <checkout> log --since=12.months --oneline -- <file> \| wc -l` |
| A-20 | Branches and worktrees | `git -C <checkout> branch -r \| wc -l`; `git -C <checkout> branch \| wc -l`; `git -C <checkout> worktree list` |
| A-21 | Workflows | `git -C <checkout> ls-files .github/workflows \| (cd <checkout> && xargs wc -l) \| sort -rn`; `git -C <checkout> grep -c "node-version" -- .github/workflows` |
| A-22 | npm scripts | `node -p 'Object.keys(require("<checkout>/package.json").scripts).length'` |
| A-23 | Repository weight | `du -sh <checkout>/.git` |
| A-24 | References to an archived repository of the organisation | `git -C <checkout> grep -I -l -E '<archived folder>\|<archived folder>'` |

Traps:

- A run list with a `--limit` can cover only hours of a busy repository. Use the date window in A-6, so that each repository reads the same 30 days. When the limit is reached, read each day with `gh api --paginate "repos/<owner/name>/actions/runs?created=<day>&per_page=100"`.
- A skip pattern with `xit(` matches `exit(`. Use the word-bounded pattern in A-11.
- The `uses:` count takes in quoted local-action lines. Exclude `./` and quoted paths, as A-9 does.
- A test time on a loaded machine is high. Check `uptime` first. When the load average is above the core count, report the time as an upper bound.
- Lead time, time to restore and flaky tests need a join that the run list does not give. Put them under "Not measured" with that reason, or join the run list to the commit log and to the next green run.

## 5. Report shape

Simplified Technical English, tables over prose, no stance words. Never write that a fix is
permanently impossible; name the horizon.

1. **Header**: scope, the `main` head of each repository, and one result line (the count of findings, the total hours, the largest characteristic and its share, the three cheapest fixes of high value).
2. **Not measured**: each measure with the reason.
3. **Decisions**: the operator's decisions from the previous audits, copied.
4. **Trend**: one line per figure that the previous audit measured, with the old value, the new value and the change. A TD task closed since the last audit shows as its figure going to its target.
5. **Ranked summary**: the top 15 by value against cost. Columns: rank, repo, finding, quadrant, characteristic, hours, value (H when it affects security, delivery time or every session; M when it affects one workflow or one repository), proposed fix.
6. **One section per method** (section 3), with its evidence table.
7. **Other checks**: one table, check, result and command reference.
8. **One scorecard per repository**: area, grade (A no action, B minor, C planned work, D work before the next feature), basis.
9. **Proposed board tasks**: one per ranked fix in the style of `NEXT.md`. Each has a TD label, a title, the fix with its paths, the proof command, the owning repository, **Source**, **Owner**, **Model** (the lowest of Haiku, Sonnet or Opus that fits) and **Size** (~n files). A task over about 25 files is a two-agent chain. Then one table of the smaller tasks.
10. **Appendix**: the commands by reference, and a caveat per figure that has one.

## 6. Summarise and hand over

The chat reply opens with the result line, then:

1. The top five findings, one line each, with the hours.
2. The trend lines that moved most.
3. The measures that were not measured.
4. One question with the proposed TD tasks as options (`AskUserQuestion`, multi-select): which go onto the board, and which the operator declines.

A task goes onto `NEXT.md` only after the operator's answer, and then through `/refine`, which checks
each reference and brief. A task for a public repository names no weakness that a stranger could use.
Write each declined task and its reason into the report's **Decisions** table, so the next audit does not
propose it again.
