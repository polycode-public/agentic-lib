# The missions

[`missions/`](missions/) has graded texts for `INTENT.md`. Each one describes a small product that the engine can build, and `benchmarks/` measures the engine with them. `init --list-missions` lists them with their summaries, which are in [`missions/index.toml`](missions/index.toml).

`init --mission <name>` lays the engine with that mission as `INTENT.md`. `init --purge --mission <name>` also resets the repository: read `README.md` before you use it.

## The name of a mission

`<difficulty>-<verb>-<title>.md`

- **The difficulty** is a grade of [Codewars](https://docs.codewars.com/concepts/kata/): 8-kyu is the easiest, then down to 1-kyu, then 1-dan and up.
- **The verb** is a level of [Bloom's taxonomy](https://en.wikipedia.org/wiki/Bloom%27s_taxonomy): remember, understand, apply, analyze, evaluate, create.

## What a mission says

A mission says what the module must do. The agent designs the API. The list under `## Acceptance Criteria` is the contract. The missions of 8-kyu and 7-kyu also name their functions, under `## Core Functions`.

The agent gives no sign that a mission is complete. A person or a supervisor judges that from the pull requests. A large mission is split into issues first, and each run builds one of them.
