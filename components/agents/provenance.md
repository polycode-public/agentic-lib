<!-- component: agents/provenance -->

## Provenance contract

Every change proposal must carry a **machine-readable closure reference**, so that
GitHub closes the issue when the pull request is merged.

- The pull request body, or a commit trailer, **must** contain a closure trailer
  for the work item it resolves: `fixes #N` (or `Fixes #N`), which is GitHub's own
  form.
- Use conventional-commit prefixes (`feat:`, `fix:`, `test:`, `docs:`, `chore:`)
  on commit subjects.
- All work runs under **one bot identity**, `github-actions[bot]`, so that a person
  sees which commits the engine made.

The shared `transform.yml` workflow writes the trailer itself, in the commit and in the
pull request of an issue. A run for `INTENT.md` or for the schedule has no issue, so it
has no trailer. Write the trailer yourself in a change that you make outside that workflow.
