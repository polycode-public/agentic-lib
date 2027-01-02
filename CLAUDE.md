# agentic-lib

agentic-lib is a versioned software factory for Claude Code. `bin/agentic-lib.js` lays files in another repository, records them in a pin, updates them and checks them. The one-shot delivery engine is one part of it. `README.md` is for a user, `src/README.md` for the command, `CONCEPT.md` for the why.

Package `@polycode-public/agentic-lib`, on npm from version 9.1.0. Licence `(AGPL-3.0-only OR MIT)`; the files of `kit/` and `parts/` have an MIT header, but for the skills that `NOTICE` names with a licence of their own.

## Folders

| Folder                | What it holds                                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/`, `bin/`        | The command                                                                                                                                 |
| `kit/`                | The files that `init` lays in each repository, and `kit.toml`                                                                               |
| `parts/<name>/`       | One capability: `part.toml`, `files/`, `test/`                                                                                              |
| `seeds/`, `missions/` | The masters of the part `engine`                                                                                                            |
| `components/`         | The prompts that `transform.yml` reads, and the texts for `seeds/AGENTS.md`                                                                 |
| `.github/workflows/`  | `test.yml` and `release.yml` for this repository; `transform.yml`, `init.yml`, `summary-export.yml`, `screenshot-publish.yml` for consumers |
| `tests/`              | The tests of this package                                                                                                                   |

**`kit/` and `parts/` are text for other repositories.** `kit/CLAUDE.md` and `kit/.claude/` give no rule here. The master of each laid file is here: a fix goes here, because `check` fails on a change in a consumer repository.

## Session start and after a compaction

1. Read your inbox (`~/.claude/inboxes/<handle>.md`) and `.claude/messages.md`.
2. Read the plan of the task. The plans and the board are in the supervisor repository (`../repositoryminus1`): `PLAN_AGENTIC_*.md`.
3. Run `TaskList`.

This repository holds no plan. A new requirement of the user goes in a plan of the supervisor repository, with the user's own words first. A step that fails stops the work.

## Tests

| Command                                | What it runs                                                              |
| -------------------------------------- | ------------------------------------------------------------------------- |
| `npm test`                             | vitest: the command, the parts, the package, the engine                   |
| `npm run test:kit`                     | The tests of the kit and the parts, then all parts in one laid repository |
| `LAID=each node --test tests/laid.mjs` | Each part alone in a laid repository. It takes minutes                    |
| `npm run linting`                      | ESLint                                                                    |
| `npm run lint:workflows`               | The workflows of this repository                                          |
| `npm run security`                     | `npm audit`                                                               |

- During work, run one file: `npx vitest --run <file>` or `node --test <file>`.
- **Run one whole suite at a time on a machine.** With several sessions, each one puts the same lock first: `lockf -k <lock file> npm test`.
- A timeout on a loaded machine is not a finding. Read `uptime` and run again.

## Add a file to the kit or a part

1. Put it in `kit/`, or in `parts/<name>/files/`, at the path that it has in a repository.
2. `src/README.md` says when `kit.toml` or `part.toml` needs a line.
3. A value that differs between repositories is `{{name}}`, a fact of `repositories.toml`.
4. Run `npm run catalogue` after a change to a part.
5. Try it: `node bin/agentic-lib.js init --target <empty folder>`, then `check`.

**No name of one estate goes in `kit/` or `parts/`**: no name of a product or a repository, no account number, address, session id or path of a machine. `tests/kit-names.test.js` checks them. The one exception is the address of the published template in `parts/aws/files/lib/onboard/published.json`, by the operator on 2027-01-02. A file that comes from another repository gets a line in `NOTICE`.

A part claims few keys of a merged file. The kit leaves the script `test` to the part `engine`.

## Release

- A merge to `main` publishes nothing. `test.yml` runs.
- A tag `vN.N.N` starts `release.yml`. It uses the program of the part `npm`, `parts/npm/files/bin/npm-release`: `npm test` and `npm run test:kit`, `npm pack` and an install of the packed file, the publication by GitHub OIDC with provenance, then an install from npm and a check of the provenance. Last, it moves the tag `vN` of that version.
- The tag must equal the version in `package.json` and `package-lock.json`. A second run on a published version publishes nothing and is green.
- No npm token exists. npm trusts `release.yml` of this repository by its name, in the environment `npm` of GitHub: rename neither. The environment lets in the tags `v*` and no branch, and `parts/npm/files/bin/npm-release environment` reads that back. `parts/npm/files/bin/npm-release setup --workflow release.yml` prints the steps of a person.
- `tests/installed.mjs` is what the release runs on the installed package.
- A consumer of the kit names a version (`@polycode-public/agentic-lib@9.2.0`). A consumer of the engine names a major tag in its workflows. `seeds/workflows/` names `v9`.

## The engine

- One trigger, one `claude -p` run, one draft pull request or nothing. No plan and no state between runs.
- Provider and model are environment variables (`MODELS.md`). The code has no branch for a provider.

## Git

**You may** create branches, commit, push branches and open pull requests.

**You may not** merge a pull request, push to `main`, delete a branch, rewrite history or move a tag (`v8`, `v9`), unless the user gives permission immediately before.

A branch is `claude/<short-description>`. In a command for another folder, use `git -C <dir>`, never `cd <dir> && git`. Give this rule to each agent that you start.

## Code

- Node.js 24, ES modules, no TypeScript. A new runtime dependency needs a reason in the commit.
- Do not reformat lines that you do not change, and do not reorder imports.
- No alias for old names: change each caller.
- Run a formatter or a linter fix only when asked.

## Security

- No secret, API key or token in git. A workflow reads it from GitHub Actions secrets.
- A workflow asks for the least `permissions`.
- A trust policy for OIDC names its repositories.
