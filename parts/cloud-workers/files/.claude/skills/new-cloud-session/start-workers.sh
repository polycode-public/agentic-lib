#!/bin/bash
# SPDX-License-Identifier: MIT
# Copyright (C) 2026 Polycode Limited
#
# Start one cloud session for each worker of a pool that has none. The operator runs it in a terminal window,
# because `claude --cloud` needs a terminal and the operator's sign-in.
#
#   start-workers.sh [--repo <repository>] [--count <n>] [--list] [codename ...]
#
# With no --repo it takes every pool; --count starts at most n sessions; --list prints the state and starts nothing.
# A worker counts as started when its key is on its collab branch (.collab/<codename>.pub, which a worker pushes at
# its start) or when an earlier run of this script started it (target/workers-started.txt). A code name on the
# command line starts that worker again. The model, effort and mode are those of new-cloud-session.sh.
# When a session stays open in the terminal, leave it with /exit or Ctrl-C twice: it goes on in the cloud, and the
# script starts the next one. Bash 3.2 (macOS).
set -u

HERE=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=/dev/null
. "$HERE/../../../lib/pools.sh"
ORG=$(repository_value supervisor github); ORG=${ORG%%/*}
MODEL=${CLOUD_WORKER_MODEL:-claude-opus-5-6}
EFFORT=${CLOUD_WORKER_EFFORT:-medium}
STARTED="$SUPERVISOR_ROOT/target/workers-started.txt"
repos=$(pools); count=999; list=0; names=""
while [ $# -gt 0 ]; do
  case $1 in
    --repo) repos=${2:?--repo needs a repository}; shift 2 ;;
    --count) count=${2:?--count needs a number}; shift 2 ;;
    --list) list=1; shift ;;
    -*) echo "unknown option $1" >&2; exit 2 ;;
    *) names="$names $1"; shift ;;
  esac
done
if [ "$list" = 0 ] && ! { [ -t 0 ] && [ -t 1 ]; }; then
  echo "run this in a terminal window: claude --cloud needs one (--list works anywhere)" >&2
  exit 2
fi
mkdir -p "$(dirname "$STARTED")"; touch "$STARTED"

done_now=0; waiting=0
for repo in $repos; do
  need_pool "$repo" || exit 2
  workers=$(repository_value "$repo" workers)
  [ -f "$(pool_file "$repo")" ] || continue
  for cn in $(pool_names "$repo"); do
    if [ -n "$names" ]; then
      case " $names " in *" $cn "*) ;; *) continue ;; esac
    elif grep -qx "$repo $cn" "$STARTED" || gh api "repos/$ORG/$workers-$cn/contents/.collab/$cn.pub?ref=collab" >/dev/null 2>&1; then
      [ "$list" = 0 ] || echo "started  $repo $cn"
      continue
    fi
    dir="$WORKSPACE/cloud-sessions/$workers-$cn"
    if [ ! -d "$dir/.git" ]; then echo "no clone $dir: make the worker with new-cloud-session.sh first" >&2; exit 1; fi
    waiting=$((waiting + 1))
    if [ "$list" = 1 ]; then echo "waiting  $repo $cn"; continue; fi
    [ "$done_now" -lt "$count" ] || continue
    echo; echo "=== $repo $cn"
    worker_launch "$repo" "$cn" "$MODEL" "$EFFORT" || exit 1
    if (cd "$dir" && "${WORKER_LAUNCH[@]}"); then
      grep -qx "$repo $cn" "$STARTED" || echo "$repo $cn" >>"$STARTED"
      done_now=$((done_now + 1))
    else
      echo "$repo $cn did not start (exit $?). Run the script again to go on from here." >&2
      exit 1
    fi
  done
done
[ "$list" = 1 ] && echo "$waiting waiting" || echo "started $done_now; run again with --list to see what waits"
