# The engine: what it provides

`README.md` says what the package is, and lists its parts. This file is about one part, `engine`.

| What                                                                                                                                   | Where                                      |
| -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| The run: it reads the work item, makes a prompt, starts `claude -p` one time, commits, and opens a draft pull request or pushes to one | `.github/workflows/transform.yml`          |
| A prompt for each type of run: `deliver-intent`, `address-review`, `fix-ci`, `tend`                                                    | `components/prompts/`                      |
| The choice of the provider and the model, by environment variables                                                                     | [`MODELS.md`](MODELS.md)                   |
| The workflows and the files of a repository with the engine                                                                            | `seeds/`                                   |
| The lay or the reset of those files from GitHub Actions                                                                                | `.github/workflows/init.yml`               |
| The missions, graded by difficulty                                                                                                     | [`MISSIONS.md`](MISSIONS.md)               |
| The benchmark on the missions, and its reports                                                                                         | `benchmarks/`                              |
| The summary of a repository's graph, for a page that shows it. It does nothing until the repository has a graph                        | `.github/workflows/summary-export.yml`     |
| A screenshot of the repository's page                                                                                                  | `.github/workflows/screenshot-publish.yml` |

## The contract with a supervisor

A supervisor is a program or a person that makes the issues and merges the pull requests. The comments of `transform.yml` use these numbers.

| Number | What the supervisor can count on                                                                           |
| ------ | ---------------------------------------------------------------------------------------------------------- |
| C1     | A `workflow_dispatch` starts each run                                                                      |
| C2     | A work item becomes a draft pull request, or nothing                                                       |
| C3     | The commit and the pull request for an issue carry `fixes #N`                                              |
| C4     | `address-review` answers a review with one commit on the branch of the pull request                        |
| C5     | `fix-ci` does the same for tests that fail                                                                 |
| C6     | Each commit has one author, `intention-agentic-lib[bot]`                                                   |
| C7     | A run keeps no state but the checkout                                                                      |
| C8     | One run of each type at a time works on a work item, and a delivery has the item in the name of its branch |
