# shellcheck shell=bash
# SPDX-License-Identifier: MIT
# Copyright (C) 2026 Polycode Limited
#
# Where this repository, the repositories beside it and the pools of cloud workers are. bin/worktree-add and the scripts
# of the parts source this file, so they answer the same from any folder and from a worktree. The folders, the GitHub
# names and the names of the work repositories come from repositories.toml. Bash 3.2 (macOS).

SUPERVISOR_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
# The pool files, the lists of names and the id of the cloud environment. They belong to the part cloud-workers.
POOLS_DIR=$SUPERVISOR_ROOT/.claude/skills/new-cloud-session
SUPERVISOR_CHECKOUT=$(dirname "$(git -C "$SUPERVISOR_ROOT" rev-parse --path-format=absolute --git-common-dir)")
WORKSPACE=$(dirname "$SUPERVISOR_CHECKOUT")

# One value of repositories.toml: repository_value app folder. Fails when the file does not hold it.
repository_value() {
  awk -v table="[$1]" -v key="$2" '
    /^\[/ { inside = ($0 == table) }
    inside && $1 == key && $2 == "=" { gsub(/^[^"]*"|"[^"]*$/, ""); print; found = 1 }
    END { exit !found }' "$SUPERVISOR_ROOT/repositories.toml" && return 0
  echo "repositories.toml has no $2 for $1" >&2
  return 1
}

# The checkout of a repository: the main checkout of this one for `supervisor`, and a folder beside it for a product.
# PRODUCT_CHECKOUT names another folder for the one repository of a command, for a base branch that is in a worktree.
product_checkout() {
  local folder
  [ -z "${PRODUCT_CHECKOUT:-}" ] || { echo "$PRODUCT_CHECKOUT"; return; }
  [ "$1" != supervisor ] || { echo "$SUPERVISOR_CHECKOUT"; return; }
  folder=$(repository_value "$1" folder) || return 1
  echo "$WORKSPACE/$folder"
}

# The folder that holds the worktrees of a repository. The key `worktrees` of [supervisor] is a path from this repository.
worktrees_folder() {
  local own checkout
  checkout=$(product_checkout "$1") || return 1
  own=../worktrees-$(basename "$checkout")
  [ "$1" != supervisor ] || own=$(repository_value supervisor worktrees 2>/dev/null) || own=../worktrees-$(basename "$checkout")
  case $own in
    /*) echo "$own" ;;
    ../*) echo "$(dirname "$checkout")/${own#../}" ;;
    *) echo "$checkout/$own" ;;
  esac
}

# The short name of each repository that has workers, one a line.
pools() {
  awk '/^\[/ { name = substr($0, 2, length($0) - 2) } $1 == "workers" && $2 == "=" { print name }' "$SUPERVISOR_ROOT/repositories.toml"
}

# Stops with the list of the pools unless the argument is one of them.
need_pool() {
  pools | grep -qx -- "${1:-}" && return 0
  echo "--repo is needed, and is one of: $(pools | tr '\n' ' ')" >&2
  return 1
}

# The file that holds the code names of a pool, one a line.
pool_file() { echo "$POOLS_DIR/pool-$1.txt"; }

# The code names of a pool.
pool_names() { awk '!/^#/ && NF { print $1 }' "$(pool_file "$1")"; }

# The first words of a worker's session. The kit is on the collab branch, so no product holds a skill for it.
worker_prompt() {
  echo "You are the cloud worker $1. Run: git fetch origin collab:refs/remotes/origin/collab && git show origin/collab:.collab/worker/WORKER.md. Follow that file."
}

# The id of the claude.ai/code environment of the workers: the key cloud_environment of [supervisor], or with no key the file
# environment.txt, or nothing when neither is there.
environment_id() {
  local id from=repositories.toml
  if ! id=$(repository_value supervisor cloud_environment 2>/dev/null); then
    from=$POOLS_DIR/environment.txt
    [ -f "$from" ] || return 0
    id=$(awk 'NF && !/^#/ { print $1; exit }' "$from")
  fi
  case $id in
    env_*) echo "$id" ;;
    *) echo "$from does not hold an env_ environment id" >&2; return 1 ;;
  esac
}

# The name of a worker's session: session_name app anvil. Each repository that stands alone has the short name
# `supervisor`, so its folder is in the name of the session.
session_name() {
  local first=$1
  [ "$1" != supervisor ] || first=$(repository_value supervisor folder) || return 1
  echo "$first $2"
}

# Puts the command that starts a worker's session in the array WORKER_LAUNCH: worker_launch app anvil <model> <effort>.
# Without the environment's id the CLI takes the person's own default, which can be another project's.
worker_launch() {
  local id name
  id=$(environment_id) && name=$(session_name "$1" "$2") || return 1
  WORKER_LAUNCH=(claude --model "$3" --effort "$4" --permission-mode auto)
  [ -z "$id" ] || WORKER_LAUNCH+=(--settings "{\"remote\":{\"defaultEnvironmentId\":\"$id\"}}")
  WORKER_LAUNCH+=(--name "$name" --cloud "$(worker_prompt "$2")")
}

# Says what is wrong with the checkout that a pool is synced from, or nothing: product_problem app.
product_problem() {
  local checkout github origin
  checkout=$(product_checkout "$1") && github=$(repository_value "$1" github) || { echo "$1 is not in repositories.toml"; return; }
  if ! git -C "$checkout" rev-parse --git-dir >/dev/null 2>&1; then
    echo "no checkout of $github at $checkout; PRODUCT_CHECKOUT names another folder"
    return
  fi
  origin=$(git -C "$checkout" remote get-url origin 2>/dev/null) || { echo "$checkout has no origin remote"; return; }
  case $origin in
    *"$github"*) ;;
    *) echo "$checkout origin is $origin, not $github" ;;
  esac
}
