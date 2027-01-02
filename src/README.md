<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# The command `agentic-lib` and the kit

The command lays a versioned set of files in a repository, records them, moves them to a new version and checks them. The set is the **kit**, which each repository gets, and the **parts** that the repository adds.

| Folder                | What it holds                                                     |
| --------------------- | ----------------------------------------------------------------- |
| `bin/agentic-lib.js`  | The dispatcher. The command `<name>` is `src/commands/<name>.mjs` |
| `src/`                | The command                                                       |
| `kit/`                | The files that `init` lays, and `kit.toml`                        |
| `kit/test/`           | The tests of the kit's files. `init` lays them at `test/`         |
| `parts/<name>/`       | One part: `part.toml`, `files/` and `test/`                       |
| `parts/README.md`     | The catalogue of the parts. `npm run catalogue` writes it         |
| `seeds/`, `missions/` | The masters of the part `engine`                                  |

## The commands

| Command                                                                  | What it does                                                                                                                                               |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `init`                                                                   | Lays the kit in a repository that has no pin                                                                                                               |
| `update`                                                                 | Moves the repository from the pinned version to the version that runs. It also lays a new value of a fact. To an older version it goes with `--back` alone |
| `update --here`                                                          | The same, and first corrects `folder`, `github` and `visibility` from `origin` and GitHub ("A copy of a template")                                         |
| `check`                                                                  | Compares the repository with its pin and with the package                                                                                                  |
| `list`                                                                   | Prints one line for each part: its name, "added" or "-", its summary and what it requires                                                                  |
| `add <part>...`                                                          | Lays each part, and each part that it requires. It needs a pin at the version that runs                                                                    |
| `remove <part>...`                                                       | Takes each part away. It stops, with the names, when a part that stays requires one of them                                                                |
| `remove-examples`                                                        | Takes away the example files of the parts here. It leaves each one that the repository changed, and names it                                               |
| `index`                                                                  | Writes `.agentic-lib/INDEX.md`. `--check` ends with 1 when it is there and behind, or when a thing has no description                                      |
| `add engine`                                                             | Lays the engine. In a repository with a pin it is a part. With no pin it lays the seeds as version 8 did, and writes no pin                                |
| `init --purge`, `reset`, `init --mission <name>`, `init --list-missions` | The engine's, as in version 8                                                                                                                              |

- `--target <dir>` names the repository. The default is the current folder.
- `--dry-run` prints each write and writes nothing (`init`, `update`, `add`, `remove`, `remove-examples`, `index`).
- `--adopt` (`init`, `reset`, `update`, `add`) replaces files and values that the command did not lay. It does not replace a kit file that the repository changed: `update` stops there with and without it. It prints a line `yours:` for each file and value that it replaces, and how to get the file back: the command of git when the last commit has that text, or else the path of a copy in `.git/agentic-lib/replaced/`.

**Exit codes.** 0: done. 1: the command refused, or the check failed. 2: wrong usage.

**No command replaces or deletes a file that a person wrote, but with `--adopt`.** A file is not theirs when it has the text that the command lays, when the pin shows it as laid and unchanged, or when it is an intent of `missions/` or `seeds/`. A file that git holds with no change is theirs: git shows that it can come back, and not who wrote it. Before the first write the command names each file and prints the one command that goes on. `tests/own-files.test.js` runs each command that writes.

- Where `package.json` has no `type`, its `"type": "module"` stops each `.js` file with `require()` or `module.exports`. So with such a file of the person, in no folder with a `package.json` of its own, the absent type is theirs, and the command names the file.
- `init --purge` and `reset` also change GitHub, so they stop there too: see the README.
- `init` and `add` also say which `once` file was there first, because the text of the kit is then not in it.
- `update --here` changes three values in `repositories.toml`, as its name asks, and keeps each other character.
- The engine with no pin cannot know whether an old workflow is its own. So `add engine` stops there, and `init.yml` gives `--adopt`, because its result is a draft pull request.
- `init --mission <name>` in a repository with a pin is `add engine --mission <name>`. The pin then records the mission.

**What a command needs.** Node.js at the version of `engines` in `package.json`. `init`, `add` and `update` also need git and the root of a git repository. Each of these stops with one line.

**A refusal writes nothing.** The command makes the whole plan first. It writes the pin last, and a second run completes one that was stopped part-way.

**After a refusal of `update`**, the person moves the change to a file of their own, deletes the changed file and runs `update` again. A missing file, key or line is laid again.

**The hooks of git.** When the kit or a part has files in `.githooks/`, `init` and `add` set `core.hooksPath` to that folder. git reads one folder, so a hook of the person in `.git/hooks`, and another value of `core.hooksPath`, would stop. `init` and `add` name them and stop, as for a file of the person, and `--adopt` goes on and prints the command that makes them run again. `update` and `remove` leave such a hook or value, and say that those of the kit do not run.

`init --purge` replaces `package.json` as a whole. In a repository with a pin, it then puts the merged values of the pin back.

## How to add a file to the kit

Put the file in `kit/` at the path that it has in the repository. Set its executable bit in git when it is a program. Nothing else is necessary, but for these cases:

| Case                                                | What to do in `kit.toml`                                                             |
| --------------------------------------------------- | ------------------------------------------------------------------------------------ |
| The file is about the kit, and must stay here       | Add it to `leave`. An entry that ends with `/` is a folder                           |
| The repository changes the file as its own          | Add it to `once`                                                                     |
| The file holds `{{word}}` that is not a fact        | Add it to `verbatim`                                                                 |
| The name is `.gitignore`, `.npmrc` or `.npmignore`  | npm leaves these names out. Store the file with no dot, and add a line to `[rename]` |
| The repository and the parts also write in the file | Add it to `[merge]` with `keys` (JSON) or `lines` (text)                             |

`leave` and the left side of `[rename]` are paths in `kit/`. Every other path is the path in the repository. A key that `kit.toml` does not know, and a path with no file, are errors. A path of `[merge]` needs no file: a part can give the first fragment.

The package leaves out `parts/<name>/test/`. `npm test` fails when another file of `kit/` or `parts/` does not reach it, or when git ignores it.

## Facts

`{{name}}` in a file is replaced by the value of `name` in the table `[supervisor]` of the repository's `repositories.toml`. A name has small letters, digits and `_`. A value is a string, a number or a boolean. `${{ name }}` of a GitHub workflow stays as it is, and a file with a zero byte is not read for facts.

`{{kit_version}}` is no fact of the repository: it is the version of the package that runs, from `package.json`. Each command of the kit that names the package has it, so that a release changes the version in one place. `tests/kit-names.test.js` fails on a version that is written by hand.

**Each `npx` command that names the package has one form:** `npx -y --min-release-age=0 @polycode-public/agentic-lib@<version>`. The `.npmrc` of the kit makes npm refuse a version until it has been public for 14 days, so that no install takes a new version unseen. This command names its version, which the repository chose, so it does not wait. `min-release-age-exclude` in `.npmrc` does not do this, because `npx` of npm 11.21 and 12.2 does not read it. An npm that does not know the flag ignores it.

The flag also lets in a new version of each dependency of the package. So `package.json` names each runtime dependency at one exact version, and `npm test` fails on a range.

A missing fact stops the command, with the name of the fact and of each file that has it.

A repository with no `repositories.toml` gets `kit/repositories.toml`, and the facts come from it. That template can use two values: `{{folder}}` is the name of the folder, and `{{github}}` is read from the remote `origin`. With no remote it is `local/<folder>`, and `init` says so.

**A copy of a template, or a repository with another name.** `update --here` writes three facts in `repositories.toml` and keeps each other character of it. The owner and the name are the last two steps of the address of `origin`, so a port or the proxy of a cloud session changes nothing. With no `origin` it stops. Then it asks GitHub (`gh api`), which also knows the new name of a repository whose remote has the old one.

- `visibility` is what GitHub says, and an internal repository is private. When GitHub does not answer, it stays as it was. In a repository with another name than before it is then `public`, which keeps the private documents out of git.
- `folder` is the start of names outside the repository, such as the stacks of AWS. A new one would leave them behind. So with a part that names things after it, `folder` stays, and the command names each such part. `update --here --folder` changes it, which is right in a new repository. `NAMED_BY_FOLDER` in `src/here.mjs` is the list, and `npm test` finds a part that is not in it. The folder of the worktrees has the name of the checkout, and not this fact.
- `github` is also the name that the deploy role of the part `aws` trusts. When it changes, the command says how the role follows: after a new name of the same repository, its tag and then `bin/aws-setup`. A copy of a template gets a role of its own.

To add a fact, use it in a file and give it a default in `kit/repositories.toml`. A repository that exists must add it before its next `update`.

## Once files

`init` lays them when they are absent. They are the repository's from then on: `check` does not read them, and `update` does not change them or lay a deleted one again.

A file that is laid once keeps the facts of that day. So it does not name `{{github}}`, which changes when the remote comes. `npm test` checks that.

## Merged files

A fragment is the kit's or a part's file at a path of `[merge]`. The fragments of all sets make the **claims**, and `check` passes when each claim holds. Everything else in the file is the repository's.

| Way     | A claim                                              | Where a new one goes                          |
| ------- | ---------------------------------------------------- | --------------------------------------------- |
| `keys`  | Each scalar value, with its key. Each item of a list | The end of the object or the list             |
| `lines` | Each line that is not blank, comments too            | After the kit's line before it, or at the top |

- An item that is an object must have the kit's keys and values exactly. A list inside it can hold more items. So the repository can add its own hook to the list of a matcher that the kit laid.
- A list has no order. Do not use `keys` for a list whose order matters.
- When the repository has another value for a claimed key, `init`, `update` and `add` stop and show both values. `--adopt` takes the kit's.
- Two fragments with two values for one key are a defect of the package, and stop each command.
- Claim few keys. A claimed key is one that the repository cannot change.
- A write formats the JSON file with its own indent.

**A package under `dependencies` or `devDependencies`** is the one claim that does not need the kit's text, because Dependabot raises it and `npm install --save-dev` writes an exact version. It holds in each of the two tables, when the lowest version that it allows is the kit's lowest version or a later one. `check` passes, and `update` keeps it, with `--adopt` too. A later major version holds: the tests of the part say whether it works.

| The repository has                                          | `check` and `update`                                                                                                                                                               | `remove` of the part |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| The kit's version or a later one                            | Holds, and stays                                                                                                                                                                   | Goes                 |
| No version: a tag, `*`, `file:`, an address, a `workspace:` | Holds, and stays: it is the choice of a person                                                                                                                                     | Stays                |
| The package in the other table                              | Holds, and stays there                                                                                                                                                             | Stays                |
| The package before the part came                            | Holds when it is not lower. `update` never replaces it without `--adopt`, also when a new kit asks for a later version. After `update --adopt` the kit moves it, as one of its own | Stays                |
| A lower version                                             | Named, and `update` stops                                                                                                                                                          | Stays                |
| A version that a new kit has a later lowest version than    | `update` takes the kit's, and prints the old one with the way back                                                                                                                 | Goes                 |
| A package that a new kit has in the other table             | `update` moves it there, with the version of the repository                                                                                                                        | Goes                 |

## Actions of the workflows

Dependabot also moves the commit of an action in a laid workflow. So the pin has the refs of each laid workflow, `uses`, and a workflow that differs in them alone is as it was laid: `check` passes, `remove` takes it, and `update` lays the new text with the ref of the repository. The ref of the package comes back when the package moved it to a later version. That is a commit in place of a commit, or a version in place of a version, such as `@v9`. An earlier version of an action holds too: it is the choice of a person, and `update` keeps it until the package itself moves to a later one. An action at two commits in one workflow keeps both, each in its job and its step, also when the package changes their order. Another action, a branch, or a tag in place of a commit is a change of the file.

A pin of 9.0.0 has no refs. There a workflow with a moved ref holds only when its new text has no other change. Else `update` stops: restore the file from the commit that laid it, run `update`, and let Dependabot raise it again.

## Parts

A part has the same mechanism. `part.toml` has the keys `once`, `verbatim`, `[rename]` and `[merge]` of `kit.toml`, and these:

| Key              | Required | What it is                                                                                                             |
| ---------------- | -------- | ---------------------------------------------------------------------------------------------------------------------- |
| `summary`        | yes      | What the part gives, in one sentence                                                                                   |
| `suits`          | yes      | A list of the signs in an intent that the part suits. Each one completes "an intent with ..."                          |
| `proof`          | yes      | How a person sees that the part works, in one sentence                                                                 |
| `requires`       | no       | A list of the parts that `add` lays with this one                                                                      |
| `examples`       | no       | A list of the files that `remove-examples` takes away. Each one is also in `once`                                      |
| `needs.cost`     | yes      | The cost for a month in words, with its unit, or `None.`                                                               |
| `needs.accounts` | no       | A list of the accounts that a person must have                                                                         |
| `needs.secrets`  | no       | A list of texts in the form `NAME: what it is for`. It never holds a value                                             |
| `needs.tools`    | no       | A list of the tools that must be on the machine. `add` prints an `npm install ...` in it, up to a comma or a semicolon |
| `needs.person`   | no       | A list of the steps that only a person can do                                                                          |
| `[from]`         | no       | `"path in the repository" = "path in this package"`, for a file or a folder whose master is not in `files/`            |

The skills of a part are not a key: the catalogue finds them in its `.claude/skills/`. An unknown key and a value of the wrong type stop the command. `npm test` names each part that has no value for a required key.

A key at the top level stands before the first table, or TOML puts it in that table. An example with every key:

```toml
summary = "Tests in a browser that follow a person through the pages, on the laptop and on the live site."
suits = ["a page that a person uses", "a form or a sign-in"]
proof = "The same journey passes against the laptop and against the live site."
requires = ["github-settings"]

once = ["behaviour/example.behaviour.js"]
examples = ["behaviour/example.behaviour.js"]
verbatim = []

[needs]
accounts = ["a GitHub account"]
secrets = ["TEST_USER_PASSWORD: the password of the user that the journeys sign in as"]
tools = ["the browsers of Playwright, about 500 MB"]
cost = "None. GitHub Actions is free for a public repository, for any number of minutes in a month."
person = ["make the test user"]

[rename]
"gitignore" = ".gitignore"

[merge]
"playwright.json" = "keys"

[from]
"docs/example.md" = "seeds/example.md"
```

A path that the kit merges is a fragment in each part with no entry in `part.toml`. Two sets cannot lay one other path, but for a `once` file, where the first set wins. The kit comes first, then the parts in the order in which they were added.

**Add and remove.** `init`, `update`, `add` and `remove` are one step, `change()` in `src/change.mjs`: from the pin to the list of parts that the repository must have. A part that leaves the list goes with its files, its claims, and its `once` files that nobody changed. What the repository had before the part came stays. So `add` and then `remove` give the same tree, and `npm test` proves it for each part.

- A part goes after the parts that it requires. `update` also adds a part that a new version requires.
- `remove` keeps a part that came only because another required it, and says so. The pin does not record who asked for a part.
- `remove engine` with no pin is refused, because nothing records what `add engine` laid there.

**The part `engine`.** The engine takes `npm test` as its proof, so the part claims the script `test`, which runs vitest on `tests/unit/`, and `type`. It does not claim `engines.node`, because the kit has it. So the kit must leave the script `test` alone: its own tests have the script `test:kit`. When the kit claims another `test`, each `add engine` stops, and `npm test` of this package fails. A repository that has its own script `test` moves it to another name, or gives `--adopt`. With no pin, `add engine` writes the scripts of `seeds/package.json`.

## The catalogue

The manifests are its one source. It has two forms, and nobody edits them:

| File                                       | For                                                     | What keeps it true                                                           |
| ------------------------------------------ | ------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `parts/README.md`                          | A reader of this package                                | `npm run catalogue` writes it, and `npm test` fails when it is behind        |
| `.agentic-lib/PARTS.md` in each repository | The first session, and each session that chooses a part | `init`, `update`, `add` and `remove` write it, and `check` fails on a change |

The second one has every part, under "Added here" or "On offer", and the command that adds one at the version of the pin.

## The index

`agentic-lib index` writes `.agentic-lib/INDEX.md`: the skills, agents, workflows, hooks, programs and npm scripts that the repository has. It is a command and not a file of the kit, so that one copy serves each repository and none holds the code.

- It reads git's files, also new ones that git does not ignore. A program is a script in `bin/`, `scripts/` or a folder of hooks, or a script with its executable bit. A test is not a program.
- It needs no special header. The text is the first comment of a program or a workflow, with no licence line, or the `description` of a skill, an agent or an action.
- A file that says nothing is under "With no description", and the command names it.
- A line ends with `(kit)` or `(part <name>)` when the command laid the file.
- **git does not hold it.** The kit ignores the file, and each checkout writes its own. It changes with each new program or skill, so two branches would add lines at one place and conflict. A stable order does not stop that, and GitHub and a cloud session have no merge driver of their own. A repository whose git still has it gets the command that takes it out.
- `check` does not read the index. A repository that wants the index to be complete runs `agentic-lib index --check` in its CI.

## The pin

`.agentic-lib/kit.json` is in the repository's git. Nobody edits it.

```json
{
  "version": "9.0.0",
  "parts": ["engine"],
  "files": {
    "bin/board": { "set": "kit", "sha256": "...", "executable": true },
    "NEXT.md": { "kind": "once", "set": "kit", "sha256": "..." },
    "package.json": {
      "kind": "merge",
      "by": "keys",
      "sets": ["kit", "engine"],
      "created": true,
      "claims": [],
      "found": []
    }
  }
}
```

`sha256` is of the file as laid, with the facts filled. A merged file has its claims instead, because the rest of it is the repository's. `created` says that the file came from the command. `found` is the claims that the repository had before the command came, and they stay when a part goes. `uses` is the refs of the actions of a laid workflow ("Actions of the workflows").

`check` gives one line for each cause: a laid file that changed, is missing or lost its executable bit; a claim that does not hold; a missing fact; a pin of another version; a part that another part requires and that is absent; a pin that differs from what the package lays. The last one also shows a fact with a new value.

## How to test

| Command            | What it runs                                                                                                                                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm test`         | `tests/kit.test.js`: the commands, on a fixture kit. `tests/parts.test.js`: the manifests, the catalogue, `list`, `add` and `remove`. `tests/inventory.test.js`: `index`. `tests/kit-package.test.js`: the kit and each part, from the packed tarball              |
| `npm run test:kit` | `node --test` on `kit/test/**/*.test.mjs`, `kit/.claude/hooks/*.test.mjs` and `parts/*/test/**/*.test.mjs`, then `tests/laid.mjs`: every part in one laid repository, whose own `test:kit` runs there. `LAID=each node --test tests/laid.mjs` lays each part alone |

To try the kit by hand, make an empty folder and run `node bin/agentic-lib.js init --target <folder>`, then `check`.

Prettier does not read `kit/` and `parts/`. ESLint gives them the rules that find errors and the security rules, and none about style.
