#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# Copyright (C) 2026 Polycode Limited
"""Compare the tools that these repositories call with their newest releases.

Usage: tool-versions.py [--json]

Reads only: it installs nothing and changes no file. A lookup that fails gives the state
"unknown" with the reason, a tool that is absent gives "not installed", and the other rows still run. Network reads go through curl, gh and
npm; they send package names and versions alone.
"""

import glob
import json
import os
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

HOME = os.path.expanduser("~")
HERE = os.path.abspath(os.path.join(os.path.dirname(__file__), "../../.."))


def checkouts():
    """This repository, and the folder of each repository of repositories.toml beside it."""
    with open(f"{HERE}/repositories.toml") as file:
        folders = re.findall(r'^folder = "([^"]*)"', file.read(), re.M)
    return dict.fromkeys([HERE, *(os.path.join(os.path.dirname(HERE), folder) for folder in folders)])


def run(*command, cwd=None, ok=(0,)):
    """The command's output; stderr is joined because some tools print their version there."""
    done = subprocess.run(command, cwd=cwd, capture_output=True, text=True, timeout=120)
    if done.returncode not in ok:
        raise RuntimeError(f"{command[0]}: {(done.stderr or done.stdout).strip()[:160]}")
    return done.stdout.strip() or done.stderr.strip()


def number(text):
    found = re.search(r"\d+(?:\.\d+)+", text)
    if not found:
        raise RuntimeError(f"no version in {text[:80]!r}")
    return found[0]


def key(version):
    return [int(part) for part in re.findall(r"\d+", version)]


def fetch(url):
    return run("curl", "-sSfL", "--max-time", "60", url)


def release(repository):
    return lambda _: number(run("gh", "api", f"repos/{repository}/releases/latest", "--jq", ".tag_name"))


def aws_newest(_):
    tags = run("gh", "api", "repos/aws/aws-cli/tags?per_page=100", "--jq", ".[].name").split()
    return max((tag for tag in tags if re.fullmatch(r"2\.\d+\.\d+", tag)), key=key)


def node_newest(installed):
    releases = json.loads(fetch("https://nodejs.org/dist/index.json"))
    same = [r for r in releases if key(r["version"])[0] == key(installed)[0]]
    newer = [r for r in same if key(r["version"]) > key(installed)]
    newest = max(same, key=lambda r: key(r["version"]))
    note = "security release" if any(r["security"] for r in newer) else ""
    return newest["version"].lstrip("v"), note


def java_version():
    """Corretto names its build with one part more than the JDK version, so that name is read first."""
    text = run("java", "--version")
    found = re.search(r"Corretto-(\d+(?:\.\d+)+)", text)
    return found[1] if found else number(text)


def java_newest(installed):
    major = key(installed)[0]
    tag = run("gh", "api", f"repos/corretto/corretto-{major}/releases/latest", "--jq", ".tag_name")
    return number(tag)


def git_newest(_):
    tags = run("gh", "api", "repos/git/git/tags?per_page=100", "--jq", ".[].name").split()
    return max((tag for tag in tags if re.fullmatch(r"v\d+\.\d+\.\d+", tag)), key=key).lstrip("v")


def npm_newest(package):
    return lambda _: run("npm", "view", package, "version")


def locked(package):
    """The lowest version of a package that a checkout's lock file holds."""

    def installed():
        found = []
        for folder in checkouts():
            path = f"{folder}/package-lock.json"
            if not os.path.exists(path):
                continue
            with open(path) as file:
                entry = json.load(file).get("packages", {}).get(f"node_modules/{package}")
            if entry:
                found.append(entry["version"])
        if not found:
            raise FileNotFoundError(f"no lock file holds {package}")
        return min(found, key=key)

    return installed


TOOLS = [
    # name, used by, installed version, newest version
    ("Node.js", "bin/, the checks of the Node repositories", lambda: number(run("node", "--version")), node_newest),
    ("npm", "the Node repositories", lambda: number(run("npm", "--version")), npm_newest("npm")),
    ("gh", "bin/, most skills", lambda: number(run("gh", "--version")), release("cli/cli")),
    ("git", "everything", lambda: number(run("git", "--version")), git_newest),
    ("jq", "bin/watch-ci", lambda: number(run("jq", "--version")), release("jqlang/jq")),
    ("age", "the credentials of cloud workers", lambda: number(run("age", "--version")), release("FiloSottile/age")),
    ("AWS CLI", "proofs of a deploy", lambda: number(run("aws", "--version")), aws_newest),
    ("cdk (pinned)", "the CDK stacks, through npx", locked("aws-cdk"), npm_newest("aws-cdk")),
    ("Java", "the Maven repositories", java_version, java_newest),
    ("uv", "the Python repositories", lambda: number(run("uv", "--version")), release("astral-sh/uv")),
    ("gitleaks", "the secret-scan hooks", lambda: number(run("gitleaks", "version")), release("gitleaks/gitleaks")),
    ("Playwright (pinned)", "behaviour tests, through npx", locked("@playwright/test"), npm_newest("@playwright/test")),
    ("Claude Code", "every skill", lambda: number(run("claude", "--version")), npm_newest("@anthropic-ai/claude-code")),
]


def row(name, used_by, installed="", newest="", state="unknown", note=""):
    return {"name": name, "used_by": used_by, "installed": installed, "newest": newest, "state": state, "note": note}


def tool(entry):
    name, used_by, installed_version, newest_version = entry
    installed = ""
    try:
        try:
            installed = installed_version()
        except FileNotFoundError as error:
            return row(name, used_by, state="not installed", note="" if error.errno else str(error))
        newest = newest_version(installed)
        newest, note = newest if isinstance(newest, tuple) else (newest, "")
        # A tool can report one part more than its release name (LibreOffice 26.8.3.1 is 26.8.3).
        behind = key(installed)[: len(key(newest))] < key(newest)
        return row(name, used_by, installed, newest, "behind" if behind else "current", note)
    except Exception as error:  # one row's failure must not stop the others
        return row(name, used_by, installed, note=str(error))


def node_paths():
    """The LaunchAgents that name one Node version: they break when that version is removed."""
    found = []
    for path in sorted(glob.glob(f"{HOME}/Library/LaunchAgents/*.plist")):
        with open(path, errors="replace") as file:
            for version in sorted(set(re.findall(r"versions/node/v([\d.]+)/", file.read()))):
                found.append({"file": path, "node": version})
    return found


def main():
    with ThreadPoolExecutor(8) as pool:
        rows = list(pool.map(tool, TOOLS))
    order = {"behind": 0, "unknown": 1, "current": 2, "not installed": 3}
    rows.sort(key=lambda r: order[r["state"]])
    agents = node_paths()
    if "--json" in sys.argv[1:]:
        print(json.dumps({"tools": rows, "launchAgentsWithANodeVersion": agents}, indent=1))
        return
    print("| Tool | State | Installed | Newest | Used by | Note |\n|---|---|---|---|---|---|")
    for r in rows:
        print(f"| {r['name']} | {r['state']} | {r['installed']} | {r['newest']} | {r['used_by']} | {r['note']} |")
    for agent in agents:
        print(f"\nLaunchAgent {agent['file']} names Node {agent['node']}.")


if __name__ == "__main__":
    main()
