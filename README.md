# intentïon `agentic-lib`

**A versioned software factory for Claude Code.** One command lays it in a repository: skills, programs, hooks and a board, as files in git. A pin records each file. A second command moves the repository to a new version. A third one fails when a laid file has changed.

The one-shot delivery engine (one `claude -p` run for each trigger, in GitHub Actions) is one of its parts.

## The first ten minutes

You need Node.js 24 or later, git and Claude Code. The board and the pull requests also need `gh`, signed in.

`npx` reads the package from npm, where its provenance names the commit that it was built from.

1. Make a repository. When it has a GitHub remote `origin` before step 2, `init` reads its name from it.

   ```sh
   mkdir app && cd app && git init -b main
   ```

2. Lay the kit.

   ```sh
   npx -y --min-release-age=0 @polycode-public/agentic-lib@9.1.0 init
   ```

3. Read `repositories.toml`. Set `github` and `visibility`, then run `update`.

   ```sh
   npx -y --min-release-age=0 @polycode-public/agentic-lib@9.1.0 update
   ```

4. Commit.

   ```sh
   git add -A && git commit -m "Add the kit"
   ```

5. Start Claude Code.

   ```sh
   claude
   ```

6. Type `/build-intent`, then say what must exist, for whom. It shows the parts that suit, with their cost, asks you once, and builds.

A repository that has files of its own keeps them. When a file of the kit would replace one, `init` stops and names it.

## The commands

Each is `npx -y --min-release-age=0 @polycode-public/agentic-lib@9.1.0 <command>`.

| Command           | What it does                                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------------------------------- |
| `init`            | Lays the kit in a repository that has no pin                                                                     |
| `update`          | Moves the repository to the version that runs, and fills a changed fact                                          |
| `update --here`   | The same, and corrects the owner, the name and the visibility in a copy of a template                            |
| `check`           | Ends with 1 when a laid file or a merged value differs                                                           |
| `list`            | Lists the parts, and says which are added                                                                        |
| `add <part>`      | Lays a part, and each part that it requires                                                                      |
| `remove <part>`   | Takes a part away: its files and its merged values                                                               |
| `remove-examples` | Takes away the example files of the parts, but not one that the repository changed                               |
| `index`           | Writes `.agentic-lib/INDEX.md`: what the repository has. `index --check` ends with 1 when it is there and behind |
| `version`         | Shows the version                                                                                                |
| `--help`          | Shows each command                                                                                               |

`--target <dir>` names another repository. `--dry-run` prints each write and writes nothing. [`src/README.md`](src/README.md) has the rules of each command.

## The parts

The kit is what each repository gets. A part is one capability more. [`parts/README.md`](parts/README.md) gives the accounts, the cost and the steps of a person for each.

| Part              | What it gives                                                                                        |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| `accessibility`   | Pages to WCAG 2.2 AA, the checks that only a person can do, and a statement of both                  |
| `aws`             | Stacks on AWS in JavaScript CDK, deployed from main with no key, and proved to answer                |
| `behaviour`       | Tests in a browser that follow a person through the pages, on the laptop, in CI and on the live site |
| `board-page`      | The board as a page on a private GitHub Pages site                                                   |
| `cloud-workers`   | Claude Code cloud sessions build the tasks of the board                                              |
| `engine`          | Issues and `INTENT.md` become draft pull requests in GitHub Actions                                  |
| `estate`          | The checkouts of several repositories stay current                                                   |
| `github-settings` | The settings of the GitHub repository in one file, with a plan and an apply                          |
| `npm`             | A package on npm from a tag, with provenance and no token, proved before and after the publication   |
| `relay`           | A signed, encrypted channel that wakes the coordinator when a cloud worker reports                   |
| `secrets`         | Where a secret may be, a register of replacement dates, and a scan of each pull request              |
| `security`        | Read the security alerts, rank the findings, review the code                                         |
| `security-checks` | Checks in CI: workflows, lint rules, npm audit, licences, personal data, CodeQL                      |
| `tick`            | One tick at a time does the commands of the board page and moves a set in the cloud                  |

## The six levels

A repository works at the highest level whose sign holds. The skill `capabilities` says which, and the command that moves it up.

| Level | What it is                                                    | Move there with       |
| ----- | ------------------------------------------------------------- | --------------------- |
| 1     | One session, and a sub-agent for each task                    | `init`                |
| 2     | The cycle runs until the board is clear                       | `/iterate`            |
| 3     | Many tasks in one push and one deploy                         | `/wave-set`           |
| 4     | Cloud sessions build                                          | `add cloud-workers`   |
| 5     | A supervisor, with the repositories that it builds beside it  | `add estate`          |
| 6     | The supervisor runs in the cloud, steered from the board page | `add tick board-page` |

## The engine

One trigger (an issue, a review, a schedule, `INTENT.md`) starts one `claude -p` run in GitHub Actions. The result is one draft pull request, or nothing. The run keeps no state. The reusable workflow is `.github/workflows/transform.yml`, with the types `deliver-intent`, `address-review`, `fix-ci` and `tend`. Provider and model are environment variables: see [`MODELS.md`](MODELS.md).

| Command                   | What it does                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------ |
| `add engine`              | Lays the workflows, `AGENTS.md`, `agentic-lib.toml`, `.mcp.json`, `package.json` and `INTENT.md` |
| `init --mission <name>`   | Lays the engine with this mission as `INTENT.md`                                                 |
| `init --list-missions`    | Lists the mission library, `missions/`                                                           |
| `init --purge` or `reset` | Resets the repository to the engine's seeds                                                      |

**`init --purge` changes GitHub.** It closes the open issues and pull requests, deletes workflow runs, and deletes branches. It keeps `main`, `master`, `template`, `gh-pages`, the current branch and protected branches. It overwrites source and test files. Run it with `--dry-run` first.

**Repositories on version 8 go on as they are.** The workflows that they call are at the tag `v8`, and a release of version 9 does not move it. In version 9, plain `init` lays the kit; the engine that `init` laid before is `add engine`. The workflows that `add engine` lays call `transform.yml@v9`.

`benchmarks/` holds the delivery benchmark on the mission library. [`CONCEPT.md`](CONCEPT.md) says why the package has a kit and an engine.

## Licence

`(AGPL-3.0-only OR MIT)`: [`LICENSE`](LICENSE) and [`LICENSE-MIT`](LICENSE-MIT). The files of the kit have an MIT header. Two skills of the part `design` keep the licence that is beside them: `frontend-design` (Apache-2.0) and `ui-ux-pro-max` (MIT). [`NOTICE`](NOTICE) lists the files that came from other repositories.
