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
| `seeds/`, `missions/` | The masters of the part `engine`                                  |

## The commands

| Command                                                                  | What it does                                                                                                                |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `init`                                                                   | Lays the kit in a repository that has no pin                                                                                |
| `update`                                                                 | Moves the repository from the pinned version to the version that runs. It also lays a new value of a fact                   |
| `check`                                                                  | Compares the repository with its pin and with the package                                                                   |
| `add engine`                                                             | Lays the engine. In a repository with a pin it is a part. With no pin it lays the seeds as version 8 did, and writes no pin |
| `init --purge`, `reset`, `init --mission <name>`, `init --list-missions` | The engine's, as in version 8                                                                                               |

- `--target <dir>` names the repository. The default is the current folder.
- `--dry-run` prints each write and writes nothing.
- `--adopt` (`init`, `update`, `add`) replaces files and values that the command did not lay. It does not replace a kit file that the repository changed: `update` stops there with and without it.

**Exit codes.** 0: done. 1: the command refused, or the check failed. 2: wrong usage.

**A refusal writes nothing.** The command makes the whole plan first. It writes the pin last, and a second run completes one that was stopped part-way.

**After a refusal of `update`**, the person moves the change to a file of their own, deletes the changed file and runs `update` again. A missing file, key or line is laid again.

**The hooks of git.** When the kit or a part has files in `.githooks/`, `init`, `update` and `add` set `core.hooksPath` to that folder. A repository that already has another value keeps it, and the command prints the value.

`init --purge` replaces `package.json` as a whole. In a repository with a pin, run `update` after it.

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

`npm test` fails when a file of `kit/` or `parts/` does not reach the npm package, or when git ignores it.

## Facts

`{{name}}` in a file is replaced by the value of `name` in the table `[supervisor]` of the repository's `repositories.toml`. A name has small letters, digits and `_`. A value is a string, a number or a boolean. `${{ name }}` of a GitHub workflow stays as it is, and a file with a zero byte is not read for facts.

A missing fact stops the command, with the name of the fact and of each file that has it.

A repository with no `repositories.toml` gets `kit/repositories.toml`, and the facts come from it. That template can use two values: `{{folder}}` is the name of the folder, and `{{github}}` is read from the remote `origin`. With no remote it is `local/<folder>`, and `init` says so.

To add a fact, use it in a file and give it a default in `kit/repositories.toml`. A repository that exists must add it before its next `update`.

## Once files

`init` lays them when they are absent. They are the repository's from then on: `check` does not read them, and `update` does not change them or lay a deleted one again.

## Merged files

A fragment is the kit's or a part's file at a path of `[merge]`. The fragments of all sets make the **claims**, and `check` passes when each claim holds. Everything else in the file is the repository's.

| Way     | A claim                                              | Where a new one goes                          |
| ------- | ---------------------------------------------------- | --------------------------------------------- |
| `keys`  | Each scalar value, with its key. Each item of a list | The end of the object or the list             |
| `lines` | Each line that is not blank, comments too            | After the kit's line before it, or at the top |

- An item that is an object must have the kit's keys and values exactly. A list inside it can hold more items. So the repository can add its own hook to the list of a matcher that the kit laid.
- A list has no order. Do not use `keys` for a list whose order matters.
- When the repository has another value for a claimed key, `init`, `update` and `add` stop and show both values. `--adopt` takes the kit's.
- Two fragments with two values for one key are a defect of the package, and stop each command. The part `engine` claims `engines.node`, `type` and the script `test`, so the kit must have the same values or not claim them.
- Claim few keys. A claimed key is one that the repository cannot change.
- A write formats the JSON file with its own indent.

## Parts

A part has the same mechanism. `part.toml` has the keys `once`, `verbatim`, `[rename]` and `[merge]` of `kit.toml`, and two more:

| Key       | What it is                                                                                                  |
| --------- | ----------------------------------------------------------------------------------------------------------- |
| `summary` | One sentence for the catalogue                                                                              |
| `[from]`  | `"path in the repository" = "path in this package"`, for a file or a folder whose master is not in `files/` |

A path that the kit merges is a fragment in each part with no entry in `part.toml`. Two sets cannot lay one other path, but for a `once` file, where the first set wins. The kit comes first, then the parts in the order in which they were added.

**What the next lane builds.** `src/commands/add.mjs` adds any part by name, one at a time. `remove`, what a part requires, and the catalogue are open:

- `change()` in `src/change.mjs` is the one step of `init`, `update`, `add` and `remove`. Give it the target, the pin and the list of parts that the repository must have. A part that is in the pin and not in the list goes: its files, its claims, and its `once` files that nobody changed. What the repository had before the part came stays.
- `readPart(name)`, `partNames()` and `readKit()` in `src/sets.mjs` read the declarations. A new key of `part.toml` goes in `PART_KEYS`, and in what `readSet` returns.
- A new command is a file in `src/commands/` with `run(args)` and `help`. The dispatcher finds it.
- `remove engine` in a repository with no pin has no record to work from. Refuse it with the reason.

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

`sha256` is of the file as laid, with the facts filled. A merged file has its claims instead, because the rest of it is the repository's. `created` says that the file came from the command. `found` is the claims that the repository had before the command came, and they stay when a part goes.

`check` gives one line for each cause: a laid file that changed, is missing or lost its executable bit; a claim that does not hold; a missing fact; a pin of another version; a pin that differs from what the package lays. The last one also shows a fact with a new value.

## How to test

| Command            | What it runs                                                                                                                     |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`         | `tests/kit.test.js`: the commands, on a fixture kit. `tests/kit-package.test.js`: the kit and each part, from the packed tarball |
| `npm run test:kit` | `node --test` on `kit/test/**/*.test.mjs`, `kit/.claude/hooks/*.test.mjs` and `parts/*/test/**/*.test.mjs`                       |

To try the kit by hand, make an empty folder and run `node bin/agentic-lib.js init --target <folder>`, then `check`.

Prettier does not read `kit/` and `parts/`. ESLint gives them the rules that find errors and the security rules, and none about style.
