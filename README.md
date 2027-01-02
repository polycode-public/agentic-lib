# intentïon `agentic-lib`

**A versioned software factory for Claude Code.** You say what must exist, and Claude Code builds it in your repository with a method that is in git. One command lays that method: skills, programs, hooks and a board of tasks. You add parts for what you build, such as a page, a stack on AWS or a package on npm. Each file is recorded, so one command moves the repository to a new version, and another one fails when a laid file has changed.

## The first use

You need Node.js 24 or later, git with your name and email (`git config --global user.name` and `user.email`), and Claude Code. The board and the pull requests also need `gh`, signed in.

1. Make a repository.

   ```sh
   mkdir app && cd app && git init -b main
   ```

2. Lay the kit.

   ```sh
   npx -y --min-release-age=0 @polycode-public/agentic-lib@9.2.0 init
   ```

3. Start Claude Code.

   ```sh
   claude
   ```

Then type `/build-intent` and say what must exist, and for whom. It shows the parts that suit, with their cost, asks you once, and builds.

Before the first push to GitHub, set `github` and `visibility` in `repositories.toml`, run `update`, and commit. When the repository has a remote `origin` before step 2, `init` reads `github` from it.

A repository that has files of its own keeps them. No command replaces a file that you wrote, unless you give `--adopt`. When a file of the package has the place of yours, `init`, `update` and `add` stop before the first write, name each such file, and print the one command that goes on. `init --mission`, `add engine --mission` and `reset` do the same, also for your `INTENT.md` and for a file that git could give back.

## The commands

Each is `npx -y --min-release-age=0 @polycode-public/agentic-lib@9.2.0 <command>`. `--min-release-age=0` is there because the `.npmrc` of the kit makes npm wait 14 days for a new version.

| Command                  | What it does                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `init`                   | Lays the kit in a repository that has no pin                                                                       |
| `update`                 | Moves the repository to the version that runs, and fills a changed fact                                            |
| `update --here`          | The same, and corrects the owner, the name and the visibility in a copy of a template                              |
| `update --here --folder` | The same, and the name of the folder, which parts such as `aws` name things after. It is right in a new repository |
| `update --back`          | Goes back to an older version, when that is the version that runs                                                  |
| `check`                  | Ends with 1 when a laid file or a merged value differs, or when there is no pin                                    |
| `list`                   | Lists the parts, and says which are added                                                                          |
| `add <part>`             | Lays a part, and each part that it requires, and prints the npm packages that they need                            |
| `remove <part>`          | Takes a part away: its files and its merged values                                                                 |
| `remove-examples`        | Takes away the example files of the parts, but not one that the repository changed                                 |
| `index`                  | Writes `.agentic-lib/INDEX.md`: what the repository has. `index --check` ends with 1 when it is there and behind   |
| `version`                | Shows the version                                                                                                  |
| `--help`                 | Shows each command                                                                                                 |

`--target <dir>` names another repository. `--dry-run` prints each write and writes nothing. [`src/README.md`](src/README.md) has the rules of each command.

## The parts

The kit is what each repository gets. A part is one capability more. [`parts/README.md`](parts/README.md) gives the accounts, the cost and the steps of a person for each.

| Part              | What it gives                                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `accessibility`   | Pages to WCAG 2.2 AA, the checks that only a person can do, and a statement of both                                      |
| `aws`             | Stacks on AWS in JavaScript CDK, deployed from main with no key. `/onboard` gives the first access from a browser alone  |
| `behaviour`       | Tests in a browser that follow a person through the pages, on the laptop, in CI and on the live site                     |
| `board-page`      | The board as a page on a private GitHub Pages site                                                                       |
| `cloud-workers`   | Claude Code cloud sessions build the tasks of the board                                                                  |
| `deploy`          | A journey on the live address decides whether a deploy is good. When it fails, the last good version serves again        |
| `design`          | A page gets a direction first, then its components, a review of its screenshots, and accessibility last                  |
| `engine`          | Issues and `INTENT.md` become draft pull requests in GitHub Actions                                                      |
| `estate`          | `/spawn-repository` gives a repository its supervisor, or a supervisor its next repository. The checkouts stay current   |
| `film`            | A film of a journey from its behaviour test, or a film cut from a recording of a screen                                  |
| `github-settings` | The settings of the GitHub repository in one file, with a plan and an apply                                              |
| `headless`        | A skill runs with nobody there, and a cap for a run, a day and a month holds its cost                                    |
| `npm`             | A package on npm from a tag, with provenance and no token, installed and run before and after the publication            |
| `operation`       | One issue for one cause, which closes when the cause ends, and the measures of delivery                                  |
| `relay`           | A signed, encrypted channel that wakes the coordinator when a cloud worker reports                                       |
| `secrets`         | Where a secret may be, a register of replacement dates, and a scan of each pull request                                  |
| `security`        | Read the security alerts, rank the findings, review the code                                                             |
| `security-checks` | Checks in CI: workflows, lint rules, npm audit, licences, personal data, CodeQL                                          |
| `site`            | A site on CloudFront with a private bucket, an API, strict headers, a firewall and a cost alarm, for about 0 USD a month |
| `tick`            | One tick at a time does the commands of the board page and moves a set in the cloud. `/cloud-supervisor` sets it up      |
| `youtube`         | The films of YouTube as files. A film is unlisted until a person publishes it                                            |

**Before a compaction**, a hook asks a session on the laptop once for `/compact-ready`, so that the handover file is fresh. `compact_ready_remaining` in `repositories.toml` says when, or `off`.

## The six levels

A repository works at the highest level whose sign holds. The skill `capabilities` says which, and the command that moves it up.

| Level | What it is                                                    | Move there with       |
| ----- | ------------------------------------------------------------- | --------------------- |
| 1     | One session, and a sub-agent for each task                    | `init`                |
| 2     | The cycle runs until the board is clear                       | `/iterate`            |
| 3     | Many tasks in one push and one deploy                         | `/wave-set`           |
| 4     | Cloud sessions build                                          | `add cloud-workers`   |
| 5     | A supervisor, with the repositories that it builds beside it  | `/spawn-repository`   |
| 6     | The supervisor runs in the cloud, steered from the board page | `add tick board-page` |

Level 5 starts with `add estate`. Then `/spawn-repository` makes the supervisor from the template after one yes, moves the board, the plans and the wave sets to it, and makes this repository its first build repository. In a supervisor, the same skill makes the next build repository. The template of the kit is [`polycode-public/repository0`](https://github.com/polycode-public/repository0). When GitHub does not know which template a repository was made from, `/spawn-repository` asks for it: give `--template polycode-public/repository0`, or a template of your own that `init` was run in.

## The engine

The part `engine` is a way to build with no session open. One trigger (an issue, a review, a schedule, `INTENT.md`) starts one `claude -p` run in GitHub Actions. The result is one draft pull request, or nothing. The run keeps no state. The reusable workflow is `.github/workflows/transform.yml`, with the types `deliver-intent`, `address-review`, `fix-ci` and `tend`. Provider and model are environment variables: see [`MODELS.md`](MODELS.md).

| Command                   | What it does                                                                            |
| ------------------------- | --------------------------------------------------------------------------------------- |
| `add engine`              | Lays the workflows, `AGENTS.md`, `agentic-lib.toml`, `package.json` and `INTENT.md`     |
| `init --mission <name>`   | Lays the engine with this mission as `INTENT.md`. It stops when that is a file of yours |
| `init --list-missions`    | Lists the mission library, `missions/`                                                  |
| `init --purge` or `reset` | Resets the repository to the engine's seeds. Your files go with `--adopt` alone         |

**`init --purge` changes GitHub.** It closes the open issues and pull requests, deletes workflow runs, and deletes branches. It keeps the default branch, `main`, `master`, `template`, `gh-pages`, the current branch and protected branches. Run it with no `--adopt` first: it changes nothing, and says how many issues, pull requests and runs it would close or delete in which repository, with the name of each branch. A branch with commits that would be lost is named as such. With 100 open pull requests or more the branches stay, so run it again for them. With `--adopt` it does that, and overwrites source and test files too.

**Repositories on version 8 go on as they are.** The workflows that they call are at the tag `v8`, and a release of version 9 does not move it. In version 9, plain `init` lays the kit, and `add engine` lays what `init` laid in version 8. The workflows of `add engine` call this package at the tag `v9`.

[`benchmarks/`](https://github.com/polycode-public/agentic-lib/tree/main/benchmarks) holds the delivery benchmark on the mission library. [`CONCEPT.md`](https://github.com/polycode-public/agentic-lib/blob/main/CONCEPT.md) says why the package has a kit and an engine.

## Licence

`(AGPL-3.0-only OR MIT)`: [`LICENSE`](LICENSE) and [`LICENSE-MIT`](LICENSE-MIT). The files of the kit have an MIT header. Two skills of the part `design` keep the licence that is beside them: `frontend-design` (Apache-2.0) and `ui-ux-pro-max` (MIT). [`NOTICE`](NOTICE) lists the files that came from other repositories.
