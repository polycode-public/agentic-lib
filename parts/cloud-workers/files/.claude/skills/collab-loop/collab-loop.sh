#!/bin/bash
# SPDX-License-Identifier: MIT
# Copyright (C) 2026 Polycode Limited
#
# What a coordinator does for one cloud worker, and the laptop's load. `bin/state workers` prints the state of
# the workers. The skill is .claude/skills/collab-loop/SKILL.md.
#
#   collab-loop.sh --repo <repository> setup-needed <codename>   exit 0 and name the changed files when the worker needs a setup task
#   collab-loop.sh --repo <repository> sync <codename> [<base>]  push origin/main and the base to the work repository, fast-forward only
#   collab-loop.sh --repo <repository> fetch <codename> <row>    fetch claude/<codename>-<row> into refs/remotes/cloud-<codename>/
#   collab-loop.sh load                                          the laptop's load, thermal limit and free memory, one line
#   <repository> is a short name of repositories.toml that has `workers`. The checkout is this one for
#   `supervisor`, and one beside it for another.
#
# Bash 3.2 (macOS): no associative arrays. Reads only, except sync and fetch, which write no remote config.

set -uo pipefail

# shellcheck source=/dev/null
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/../../../lib/pools.sh" || exit 1

die() { echo "collab-loop: $*" >&2; exit 1; }

# --repo is taken out of the arguments wherever it stands; the rest go to the subcommand.
REPO_KIND=
ARGS=()
while [ $# -gt 0 ]; do
  case $1 in
    --repo) REPO_KIND=${2:?--repo needs a repository}; shift 2 ;;
    --repo=*) REPO_KIND=${1#--repo=}; shift ;;
    *) ARGS+=("$1"); shift ;;
  esac
done
set -- ${ARGS[@]+"${ARGS[@]}"}

# Per pool: the work repository prefix and the checkout that its main and the rows land in.
# SETUP_PATHS: a change to any of these in that checkout after a worker's last setup means the worker runs
# an older skill or VM setup.
if [ "${1:-}" != load ]; then
need_pool "$REPO_KIND" || exit 2
GITHUB=$(repository_value "$REPO_KIND" github) || exit 1
WORKERS=$(repository_value "$REPO_KIND" workers) || exit 1
SETUP_PATHS=$(repository_value "$REPO_KIND" worker_setup) || exit 1
SOURCE_ROOT=$(product_checkout "$REPO_KIND") || exit 1
fi
repo_of() { printf '%s/%s-%s' "${GITHUB%%/*}" "$WORKERS" "$1"; }
url_of() { printf 'git@github.com:%s.git' "$(repo_of "$1")"; }
source_ready() {
  local problem
  problem=$(product_problem "$REPO_KIND")
  [ -z "$problem" ] || die "$problem"
}

# The claude/<codename>-* branch names of a work repository, newest commit first is not needed: names only.
branches() {
  gh api --paginate "repos/$(repo_of "$1")/branches?per_page=100" --jq '.[].name' 2>/dev/null | grep "^claude/$1-" || true
}

# The main SHA the newest setup branch recorded (claude/<codename>-setup-<sha7>), or nothing.
last_setup_sha() { branches "$1" | sed -n "s|^claude/$1-setup-||p" | while read -r s; do
  t=$(git -C "$SOURCE_ROOT" log -1 --format=%ct "$s" 2>/dev/null) && echo "$t $s"; done | sort -n | tail -1 | awk '{print $2}'; }

cmd_setup_needed() {
  local cn=${1:?codename} s changed line
  s=$(last_setup_sha "$cn")
  if [ -z "$s" ]; then echo "$cn: no setup branch yet"; return 0; fi
  # shellcheck disable=SC2086
  changed=$(git -C "$SOURCE_ROOT" diff --name-only "$s" origin/main -- $SETUP_PATHS)
  if [ -n "$changed" ]; then echo "$cn: changed since setup at $s:"; while IFS= read -r line; do printf '  %s\n' "$line"; done <<<"$changed"; return 0; fi
  return 1
}

cmd_sync() {
  local cn=${1:?codename} base=${2:-} url
  source_ready
  url=$(url_of "$cn")
  git -C "$SOURCE_ROOT" fetch -q origin main || die "fetch of origin main failed"
  # --no-verify: the checkout's pre-push hook guards pushes to its own origin, not to a work repository.
  git -C "$SOURCE_ROOT" push -q --no-verify "$url" "refs/remotes/origin/main:refs/heads/main" || die "push of main to $cn refused (not a fast-forward?)"
  if [ -n "$base" ] && [ "$base" != main ]; then
    git -C "$SOURCE_ROOT" push -q --no-verify "$url" "refs/heads/$base:refs/heads/$base" || die "push of $base to $cn refused (not a fast-forward?)"
  fi
  echo "synced $cn: main $(git -C "$SOURCE_ROOT" rev-parse --short origin/main)${base:+, $base $(git -C "$SOURCE_ROOT" rev-parse --short "$base")}"
}

cmd_fetch() {
  local cn=${1:?codename} row=${2:?row} br
  source_ready
  br="claude/$cn-$(echo "$row" | tr '[:upper:]' '[:lower:]')"
  git -C "$SOURCE_ROOT" fetch -q "$(url_of "$cn")" "+refs/heads/$br:refs/remotes/cloud-$cn/$br" || die "no branch $br in $(repo_of "$cn")"
  echo "refs/remotes/cloud-$cn/$br $(git -C "$SOURCE_ROOT" rev-parse --short "refs/remotes/cloud-$cn/$br")"
}

cmd_load() {
  local la th mem
  la=$(uptime | sed 's/.*load averages*: *//')
  th=$(pmset -g therm 2>/dev/null | sed -n 's/.*CPU_Speed_Limit *= *//p' | head -1)
  mem=$(memory_pressure -Q 2>/dev/null | tail -1 | sed 's/.*: *//')
  echo "load ${la} ($(sysctl -n hw.ncpu 2>/dev/null || nproc) cores); CPU_Speed_Limit ${th:-100}; free memory ${mem:-?}"
}

case ${1:-} in
  setup-needed) shift; source_ready; git -C "$SOURCE_ROOT" fetch -q origin main 2>/dev/null; cmd_setup_needed "$@" ;;
  sync) shift; cmd_sync "$@" ;;
  fetch) shift; cmd_fetch "$@" ;;
  load) shift; cmd_load "$@" ;;
  *) sed -n '8,13p' "${BASH_SOURCE[0]}" | sed 's/^# *//' >&2; exit 2 ;;
esac
