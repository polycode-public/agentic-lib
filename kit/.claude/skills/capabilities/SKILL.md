---
name: capabilities
description: Find what the repositories already have before you build anything new. Invoke before you add or write a script, workflow, check, test harness, report, alarm, page or skill, when a task says add, build, create, automate, check, sync, report, measure, publish, deploy or clean up, and when you need the command that does something.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# capabilities

The index and the catalogue below are generated. The code and the READMEs are the record.
Use or extend what you find. Add a new mechanism only when nothing fits.

## Read first

1. `.agentic-lib/INDEX.md`: what this repository has. When it is missing or older than your change, run `npx -y github:polycode-public/agentic-lib#v9.0.0 index`.
2. `.agentic-lib/PARTS.md`: the parts of the kit, those added here and those on offer. A part on offer can do the job before you build it.

## Find

Search in this order. Stop at the first place that does the job.

1. **This repository.** The tables in `README.md`, then `bin/`, `lib/`, `.claude/skills/` and `.claude/hooks/`.
2. **The repository that the task is in.** `<directory>` is its folder in `repositories.toml`.

   ```bash
   git -C ../<directory> ls-files scripts bin .github/workflows .github/actions .claude/skills
   grep -n -i '<word>' ../<directory>/README.md ../<directory>/CLAUDE.md ../<directory>/package.json
   git -C ../<directory> grep -n -i '<word>'
   ```

   The npm scripts are in `package.json`. A Python repository lists its commands in `pyproject.toml`.
3. **The other repositories**, by the same commands. Call a reusable workflow of another repository
   before you copy it.

Try the words of the task and their synonyms. Read the code before you rely on a name or a document.

## Decide

- A thing does the job: run it in its repository, with `bin/in <repository>` or with the `-C` or `-R` option.
- A thing does most of the job: extend it. Do not write a second tool beside it.
- Two things overlap with the task: extend the closest, and say which in the commit.
- Nothing fits: build it, and add its line to the README of its repository in the same commit.

Say in your report or PR body what you used, or that nothing fitted.
