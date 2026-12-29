#!/bin/bash
# SPDX-License-Identifier: MIT
# Copyright (C) 2026 Polycode Limited

# Prints the live work of every repository of repositories.toml, this one included: uncommitted files, commits not on origin,
# worktrees, open pull requests, workflow runs that have not ended, and the state of the handover
# file, which is in git only when this repository is private. A quiet repository gets one line.
# A read that fails prints UNKNOWN, never quiet. Read-only.
#
#   .claude/skills/compact-ready/gather.sh
#
# Bash 3.2 (macOS): no associative arrays, no mapfile.

set -u

here=$(cd "$(dirname "$0")/../../.." && pwd)
workspace=$(dirname "$here")
visibility=$(awk -F'"' '/^\[/{name=$0} name=="[supervisor]" && /^visibility = /{print $2}' "$here/repositories.toml")
if [ "$visibility" = private ]; then handover="$here/sessions/HANDOVER.md"; else handover="$here/private/sessions/HANDOVER.md"; fi
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT

repositories() { # one line for each repository: short name, folder, GitHub name
  awk -F'"' '/^\[/{gsub(/[][]/, ""); name=$0} /^folder = /{folder=$2} /^github = /{print name, folder, $2}' "$here/repositories.toml"
}

bounded() { perl -e 'alarm shift; exec @ARGV' "$@"; }

worktrees() { # repository folder -> one line for each worktree with its branch, tip and what is not safe
  git -C "$1" worktree list --porcelain | awk '/^worktree /{print substr($0, 10)}' | while read -r tree; do
    branch=$(git -C "$tree" rev-parse --abbrev-ref HEAD 2>/dev/null) || continue
    dirty=$(git -C "$tree" status --short | wc -l | tr -d ' ')
    ahead=""
    if [ "$branch" != HEAD ]; then
      if git -C "$tree" show-ref --verify -q "refs/remotes/origin/$branch"; then
        count=$(git -C "$tree" rev-list --count "origin/$branch..HEAD")
        [ "$count" = 0 ] || ahead=", $count commits not on origin"
      else
        ahead=", branch not on origin"
      fi
    fi
    if [ "$dirty" = 0 ] && [ -z "$ahead" ]; then
      [ "$branch" = main ] && continue
      [ "$branch" = HEAD ] && git -C "$tree" merge-base --is-ancestor HEAD origin/main && continue
    fi
    echo "- worktree $tree: $branch at $(git -C "$tree" rev-parse --short=9 HEAD), $dirty uncommitted$ahead"
    [ "$dirty" = 0 ] || git -C "$tree" status --short | head -10 | sed 's/^/    /'
  done
}

read_repo() { # folder, GitHub name
  dir="$workspace/$1"
  slug="$2"
  [ -d "$dir" ] || { echo "- UNKNOWN: no checkout at $dir"; return; }
  worktrees "$dir"
  bounded 20 gh pr list -R "$slug" --state open --json number,headRefName,mergeStateStatus \
    --jq '.[]|"- pull request #\(.number) \(.headRefName): \(.mergeStateStatus)"' 2>/dev/null || echo "- UNKNOWN: the pull requests were not read"
  bounded 20 gh run list -R "$slug" --limit 30 --json workflowName,status,headBranch,databaseId,createdAt \
    --jq '.[]|select(.status!="completed")|"- run \(.databaseId) \(.workflowName) on \(.headBranch): \(.status) since \(.createdAt)"' 2>/dev/null || echo "- UNKNOWN: the runs were not read"
}

while read -r repo folder github; do read_repo "$folder" "$github" >"$out/$repo" 2>&1 & done < <(repositories)
wait

quiet=""
while read -r repo _; do
  if [ -s "$out/$repo" ]; then echo "## $repo"; cat "$out/$repo"; else quiet="$quiet $repo"; fi
done < <(repositories)
[ -z "$quiet" ] || echo "Quiet:$quiet"

echo "## Handover file"
if [ ! -f "$handover" ]; then
  echo "- none at $handover"
else
  minutes=$((($(date +%s) - $(stat -f %m "$handover" 2>/dev/null || stat -c %Y "$handover")) / 60))
  if [ "$visibility" != private ]; then
    state="not in git"
    git -C "$here" check-ignore -q -- "$handover" || state="NOT IGNORED BY GIT: add /private/ to .gitignore, and do not commit the file"
  elif [ -n "$(git -C "$here" status --short -- "$handover")" ]; then state="NOT COMMITTED"
  elif [ -n "$(git -C "$here" log --oneline origin/main..HEAD -- "$handover")" ]; then state="NOT PUSHED"
  else state="committed and pushed"; fi
  echo "- $handover: changed $minutes minutes ago, $state"
fi
