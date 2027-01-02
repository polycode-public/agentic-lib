<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# The forms that /build-intent writes

`bin/intent` and `bin/state` read these forms. The example is one intent, from its paragraph to its first set. A test of the kit reads each block of this file.

## INTENT.md

A label is `C` and a number, and it never moves to another criterion. `## The result` comes at the end of the work.

```markdown
# Intent

A page for the repair café in our village hall. We open on the first Saturday of the month, 10:00 to 13:00. Visitors see when we open and where the hall is, and send us a message about the thing that they want repaired.

## Acceptance criteria

- [ ] C1. A visitor opens the address on a phone and reads the opening hours and the place.
- [ ] C2. A visitor sends a message with the form, and the page says that it arrived.
- [ ] C3. The organiser reads each message on the same day.

## Assumptions

What /build-intent assumed. Correct a line, and type /build-intent again.

- The site has the free address of its host. A name of your own comes later.
- A message is kept for 90 days and is then deleted.
```

**From a document.** The command gives its path, or the person attaches it. Read all of it, then:

- Copy each statement of its owner word for word, one paragraph or item for each: what must exist, for whom, each decision and each limit. Background and reasons stay in the document.
- Each measure of success in it is a criterion, with its words.
- Each phase becomes one or more tasks of the plan, in its order, with the name of the phase. A phase that serves no criterion shows that a criterion is missing: write it.
- Show two statements that conflict, and each one that you leave out, in step 3. Never choose in silence.
- The document goes in git only when the person says so. It can hold names or prices.

Each criterion that is proved has a tick and a line:

```markdown
## The result

- C1: 2026-12-29, the journey `opening-hours` passed on https://example.org/, and its picture is in the run.
```

## The plan

- The skill `write-plan` gives the name: `PLAN_<SUBJECT>.md` in a repository that stands alone, such as `PLAN_REPAIR_CAFE.md`, and `PLAN_<REPOSITORY>_<SUBJECT>.md` beside products.
- The line under the title names a roadmap of `NEXT.md`. Leave it out when `NEXT.md` has no section `## Roadmaps`.
- The first section quotes each paragraph of `INTENT.md` and the answers of the person, with the date. The assumptions are quoted under their own heading. `bin/intent` compares the quotes with `INTENT.md`, and so finds a later change.
- `Its words` is the criterion, letter for letter. Write a `|` in it as `\|`.
- `Checked by` is `a test`, and then the proof has the command in backticks, or `a person: <who>`, and then the proof says what they look at.
- A task is one line. `**Serves**` names each criterion that the task helps to prove. Mark a task `[x]` when its change is on `main`.
- A label of a task is two or more letters and a number, such as `WEB1`.

```markdown
# PLAN: the page of the repair café

**Roadmap**: intent.

## Operator assertions (verbatim)

> A page for the repair café in our village hall. We open on the first Saturday of the month, 10:00 to 13:00. Visitors see when we open and where the hall is, and send us a message about the thing that they want repaired. (INTENT.md, 2026-12-29)

> Parts: the whole table. Set size: 2 tasks. How far: to the last criterion. (the answers, 2026-12-29)

## Assumptions

> What /build-intent assumed. Correct a line, and type /build-intent again.

> The site has the free address of its host. A name of your own comes later.

> A message is kept for 90 days and is then deleted.

## Status

The first set is `avon`.

## The criteria

| Criterion | Its words | Proof | Checked by |
|---|---|---|---|
| C1 | A visitor opens the address on a phone and reads the opening hours and the place. | `bin/in supervisor env BASE_URL=<address> npm run test:behaviour -- opening-hours` | a test |
| C2 | A visitor sends a message with the form, and the page says that it arrived. | `bin/in supervisor env BASE_URL=<address> npm run test:behaviour -- message` | a test |
| C3 | The organiser reads each message on the same day. | The organiser finds the test message of the last run in their list | a person: the organiser |

## Tasks

- [ ] **WEB1. A message goes from the page to the organiser.** The page has the hours, the place and the form. The form sends to a function that keeps the message and tells the organiser. **Serves**: C1, C2, C3. **Proof**: the journey `message` passes on the live address. **Owner**: Claude Code. **Model**: Opus. **Size**: ~8 files. **Repository**: supervisor.
- [ ] **WEB2. The page is right on a phone.** Small screens, a keyboard and a screen reader, and a clear answer when a message fails. **Serves**: C1, C2. **Proof**: the journey `opening-hours` passes at both widths. **Follows**: WEB1. **Owner**: Claude Code. **Model**: Sonnet. **Size**: ~4 files. **Repository**: supervisor.
```

## WAVE_SET_<NAME>.md

The `wave-set` skill describes each section. The rows of `bin/intent size` give the lanes, the tasks in a wave and the number of waves.

- Two tasks that change one file are in one lane, in order.
- `## Push` names the proof of each criterion that the set completes.

```markdown
# WAVE SET: avon

## Operator assertions (verbatim)

> Set size: 2 tasks. How far: to the last criterion. (the answers, 2026-12-29)

## Status

defined 2026-12-29

## Goal

The first real message goes from the live page to the organiser. One push, one pull request, one deploy.

## The set

**supervisor**, from `PLAN_REPAIR_CAFE.md`: WEB1, WEB2. Nothing is left out.

## Waves

### supervisor

**W1. The skeleton**

| Lane | Tasks in order | Model | Files |
|---|---|---|---|
| site | WEB1, WEB2 | Opus, then Sonnet | site/, behaviour/, infra/ |

State: pending

## Gates

The wave branch and the set branch run the `check` of `repositories.toml` and the behaviour tests, one after the other.

## Push

One push of `claude/avon-set`, one pull request, `/watch`, `/auto-merge`. After the deploy, the proofs of C1 and C2 on the live address.

## After the deploy

C3 waits for the organiser.

## When the set branch fails

WEB1 alone is the prefix to push.
```

## The row of a step that only a person can do

It goes in `NEXT.md` under `## Human-driven`, or under `## Machine-ask` when the session does it with the person beside it. Say what waits for it.

```markdown
- [ ] **ACC1. Sign in to the cloud account.** Run `/aws-account` with the person. The first deploy waits for it. **Source**: PLAN_REPAIR_CAFE.md. **Owner**: Operator. **Repository**: supervisor.
```
