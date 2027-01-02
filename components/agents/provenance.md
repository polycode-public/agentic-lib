<!-- component: agents/provenance -->

## Provenance contract

Every change proposal must carry a **machine-parseable closure reference** so loop
closure is a mechanical fact, not prose, in the supervisor graph.

- The pull request body, or a commit trailer, **must** contain a closure trailer
  for the work item it resolves: `fixes #N` (or `Fixes #N`). GitHub's native
  closure grammar is what the connector mappers parse into typed `mg:fixes`
  provenance.
- Use conventional-commit prefixes (`feat:`, `fix:`, `test:`, `docs:`, `chore:`)
  on commit subjects.
- All work runs under **one stable bot identity** so the connector's bot-actor
  filter can drop the agent's own event echoes.

The shared `transform.yml` workflow writes the trailer itself, in the commit and in the
pull request of an issue. A run for `INTENT.md` or for the schedule has no issue, so it
has no trailer. Write the trailer yourself in a change that you make outside that workflow.
