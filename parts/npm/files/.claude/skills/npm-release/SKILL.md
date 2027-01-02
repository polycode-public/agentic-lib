---
name: npm-release
description: Publish the package of this repository on npm from a tag, with provenance and no token - the one-time setup of a new package, each release, and a release that failed. Invoke when a person says "publish on npm", "release the package", "make a release" or "set up npm", or when the workflow npm-release is red. Also for GitHub Packages, a container, the MCP registry and Homebrew.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026-2027 Polycode Limited -->

# npm-release

`bin/npm-release` describes its commands. The workflow `npm-release` runs them at a tag `vN.N.N`.

A published version stays. npm lets nobody publish the same number again, also after an unpublish. So a fault in a release is corrected by the next version.

## A new package, one time

1. In `package.json` set `name`, `version`, `repository.url` with the address on GitHub, and `files`. Read `npm pack --dry-run`: each file in the list is for a user.
2. Put the first thing that a user does in `test/npm/installed.mjs`. As laid, it runs each program with `--help` and imports the package.
3. Merge that to main. The workflow must be there before npm trusts it.
4. Run `bin/npm-release setup`. It prints the steps of a person, with the values of this repository, and writes the placeholder that they publish. Give them one at a time. The person types each command in a terminal window of their own, because npm asks for their second factor.

The workflow file alone is no proof of a review, because a branch can hold another copy of it. So the job `publish` runs in the environment `npm` of GitHub, whose one rule lets in the tags `v*` and no branch, and npm trusts the workflow in that environment alone. `bin/npm-release environment` reads the rule back, for the person and in each release.

npm sets a trusted publisher only on a package that exists. The placeholder is version 0.0.0 and holds no code, so each version with code comes from the workflow. Never make an access token for this, and never ask for one.

## A release

1. Choose the number. A change that breaks a user is a major version, and what a user can newly do is a minor one.
2. Run `npm version <N.N.N> --no-git-tag-version`, and merge the change to main.
3. Wait for the checks of main. Then ask the person for a yes to the tag, with the number: the tag publishes.
4. `git fetch origin main`, `git tag vN.N.N <commit on main>`, then `git push origin vN.N.N`.
5. Watch the run. Its last job names the repository, the tag and the commit of the provenance.

## When it is red

| Job | What it means | What to do |
|---|---|---|
| `test` | Nothing is published | Correct it on main, and use the next number. Do not move a tag that other people can have |
| `test`, at the environment | GitHub has no environment `npm`, or it lets in more than the tags `v*` | Do the steps of the environment in `bin/npm-release setup`, and run the job again |
| `publish`, "not allowed to deploy" | The run is not of a tag `v*` | Release from a tag |
| `publish`, with 404 or ENEEDAUTH | npm does not trust this run | Compare the trusted publisher with the output of `bin/npm-release setup`, capital letters too. It ends 2 days after it was made when no release used it. Then run the job again |
| `publish`, another cause | npm may have the version or not | Run the job again: it looks first, and publishes one time |
| `prove`, "does not show" | npm is slow | Run the job again |
| `prove`, a fault of the provenance | The version on npm is not from this tag | Stop. Tell the person, and look at who can publish the package |

## Other places

`options.md` beside this file has GitHub Packages, a container, the MCP registry and Homebrew. Each is off. Add one only when the person asks for it.
