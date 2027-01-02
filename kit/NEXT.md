# NEXT: the open work

The board holds only what to do next. Completed work is in `git log`. A task gets a row here when it starts, or when it is a human step that a starting task waits on. Every other open task stays in its `PLAN_*.md`.

A row is one line of this form, with a label of capital letters and a number:

`- [ ] **WEB1. The title.** What to do, and what shows that it works. **Source**: PLAN_WEB.md WEB1. **Owner**: Claude Code. **Model**: Sonnet. **Size**: ~3 files. **Repository**: supervisor.`

**Owner** is `Operator` or `Claude Code`. **Model** is the lowest tier that fits: Fable, Opus, Sonnet, Haiku. **Repository** is a short name of `repositories.toml`. A row of a wave set also ends with **Wave set**.

The five sections say what carries a row to its end. **In flight**: a branch, a pull request or a run in motion. **Machine-only**: a session does it alone. **Machine-ask**: a session does it with a person present to sign in or say yes. **Human-driven**: a person does it. **Blocked**: it waits on something named.

## Roadmaps

A roadmap is a goal that several plans share. A plan names its roadmap on the line under its title, as in `**Roadmap**: intent.`, and a row with no plan can have the field **Roadmap**. `/board` shows the default roadmap and what has none, `/board <name>` another one, and `/board all` everything.

**Default roadmap**: intent.

- `intent`: what `INTENT.md` asks for.

## In flight

## Machine-only

## Machine-ask

## Human-driven

## Blocked

## Discipline

- A row leaves the board in the turn that closes it.
- A bug that is found on a row is part of that row until it is fixed.
