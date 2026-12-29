---
name: tool-versions
description: Check the tools that this repository, and each one that it supervises, calls (Node.js, npm, gh, git, jq, age, AWS CLI, cdk, Java, uv, gitleaks, Playwright) against their newest releases, and install the upgrades that the operator approves. Invoke for "/tool-versions", "are there new versions of the tools" or "check the tool versions".
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# tool-versions

The check changes nothing. An upgrade needs the operator's yes for the tools it names.

## Check

1. Run `"${CLAUDE_SKILL_DIR}/tool-versions.py"` (`--json` gives the same facts for a program).
2. For each tool that is `behind`, read its release notes for a security fix and for a change to a command that a skill or a workflow calls.
3. For each npm package, read its advisories at `https://osv.dev/list?q=<package>`, and check whether the tool calls the code that they name.
4. A row that is `unknown` has more routes, in this order: the vendor's release page through web-fetch, then the newest value in an earlier report. Write down why each route before it failed.
5. A row that is `not installed`: name it only when a repository here uses the tool.
6. Report, then ask which upgrades to install. Put security releases first.

## Upgrade

Upgrade a tool by the installer that put it there: the path from `whence -p <tool>` shows which. A command that needs `sudo` is the operator's: print it for a Terminal window.

| Tool | Upgrade |
|---|---|
| Node.js (nvm) | Source `~/.nvm/nvm.sh`, then run `nvm install <new> --reinstall-packages-from=<old>` and `nvm alias default <new>`. Keep the old version while a LaunchAgent that the check lists names it. Open sessions keep the old version until they restart. |
| npm | It comes with Node.js |
| gh, gitleaks, jq, age | The package manager that installed it. For a vendor's build, the one for this machine's chip (`uname -m`), checked against the release's checksum file, then a copy to the folder of the old one |
| git | It comes with the system's developer tools, or with the package manager |
| uv | `uv self update` |
| AWS CLI | The vendor's installer, into the folder that `readlink -f "$(whence -p aws)"` shows |
| cdk, Playwright | No install on the machine: `npx` runs the version that each repository pins. Change the pin in its `package.json` (or `pom.xml`), as a change of that repository |
| Java | The vendor's installer of the same major version. A new major version is a change of each repository that uses it |

After each upgrade, run the step that uses the tool. A change of Node.js or Java is proven by the `check` of each repository that uses it.

## Report

- Line one: the number of tools behind, and the ones that matter most with the reason.
- The tools that are behind: installed, newest, what uses each.
- The current tools, in one line.
- How good each newest version is: `fresh` (read in this run), `stale` (from an earlier report, with its date) or `missing` (no route gave it). Give the `stale` and `missing` ones with the reason, and the command that would make each fresh.
- For an upgrade: what was installed and the check that proved it.
- The steps that need the operator, numbered, each with its command.
