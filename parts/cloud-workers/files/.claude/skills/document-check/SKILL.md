---
name: document-check
description: Write one document again from the code, on free cloud workers, so that the documents stay true. The document furthest behind the files that it names is taken; one worker writes it from the code alone, a second compares the old and the new text against the code, a third answers ten questions from the new text alone, and the change lands on main as a Markdown commit. Invoke when the operator says "check a document", "documents stay true" or "/document-check", or when a worker is free and no wave set waits for one.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# document-check

One document at a time. It runs only when a cloud worker is free and no wave set waits for a worker.
It takes the next document only when this one has landed or is recorded as checked.

## Which documents

`bin/documents next` prints the next document: its repository, the files that changed, and the gone
references. It reads the repositories that have workers (`repositories.toml`). The order is the count
of named files that changed after the newer of the document's last change and its last checked commit,
then the count of gone references.

An archived repository takes no commit. When `next` names one, record the check at its `origin/main` and run
`next` again.

These are never written again, because the code does not give their text:

- a `CLAUDE.md`, a skill, a rule, an agent and a prompt
- a file of the kit
- a plan and a decision record
- a legal text
- a runbook, because a person approved its steps
- marketing text of a person, and test data

Their dead references alone are checked: `bin/documents dead`. Correct each one in its document.

## The loop

`<repo>` is a short name of `repositories.toml`, `<doc>` the path of the document, `<name>` the worker's code
name. The worker's repository is `<organisation>/<workers>-<name>`. `<workers>` is that key of the repository, and
`<organisation>` is the part of its `github` before the slash.
`<checkout>` is `.` for this repository (`supervisor`), and `../<folder>` for one beside it. The task id of each
step is in the first line of its message, and the branch of the worker is `claude/<name>-<task>`.
`<slug>` is the start of that task id.

Keep the messages under `target/documents/`. Send each one as the `new-cloud-session` skill says
("After the start"). `post` replaces the worker's queue file, so post only to a worker with no queue:

```bash
bash .claude/skills/new-cloud-session/new-cloud-session.sh post <name> target/documents/<slug>-<step>.md --repo <repo>
```

Each of the three steps goes to a different worker.

### 1. Write

```bash
mkdir -p target/documents
bin/documents brief write <repo> <doc> > target/documents/<slug>-write.md
```

When the worker reports `Collab-Status: done`, fetch its branch and keep the commit:

```bash
git -C <checkout> fetch git@github.com:<organisation>/<workers>-<name>.git claude/<name>-<slug>-write
git -C <checkout> rev-parse FETCH_HEAD
```

### 2. Compare

```bash
bin/documents brief compare <repo> <doc> --from <write commit> > target/documents/<slug>-compare.md
```

Fetch the branch `claude/<name>-<slug>-compare` the same way. The first line of its report body is
`Differs: yes` or `Differs: no`. Read `docs-out/<slug>-compare.md` on that branch.

With `Differs: no`, the document on main stays. Go to "Record the check" with the commit of main that
the report names as its base.

### 3. Answer

```bash
bin/documents brief answer <repo> <doc> --from <compare commit> > target/documents/<slug>-answer.md
```

The message holds the new text and the questions, and no answer. Fetch the branch
`claude/<name>-<slug>-answer`. Mark its `docs-out/<slug>-answers.md` against
`docs-out/<slug>-questions.md` of the compare commit.

A wrong answer, or "not in the text", sends the text back to a compare worker:

```bash
bin/documents brief compare <repo> <doc> --from <compare commit> --wrong 3,7 > target/documents/<slug>-compare.md
```

Then answer again from the new compare commit.

## Land

Markdown alone goes to the main of a repository with no pull request, when its `direct_to_main` says `docs` or `all`. The product's checkout is on `main`
with no change to `<doc>`; when it is not, wait.

```bash
git -C <checkout> pull --ff-only origin main
git -C <checkout> show <compare commit>:docs-out/<doc> > <checkout>/<doc>
git -C <checkout> diff --stat
git -C <checkout> commit <doc> -m "<doc> is written again from the code" -m "<the trailers of the session>"
```

The push is a command of its own:

```bash
git -C <checkout> push origin main
```

## Record the check

The commit is the one that holds the checked text: the commit that landed it, or the base commit of the
compare when nothing differed.

```bash
bin/documents checked <repo> <doc> <commit>
git add measures/documents-checked.tsv # this repository
git commit -m "documents: <doc> of <repo> is checked" # this repository
```

Push this repository's `main`, then release each worker that has no other task.
