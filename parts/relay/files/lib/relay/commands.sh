# shellcheck shell=bash
# SPDX-License-Identifier: MIT
# Copyright (C) 2026 Polycode Limited
#
# The commands relay-* of new-cloud-session.sh, which is a file of the part cloud-workers. That program sources this file for a
# command that starts with "relay-", and calls relay_command with the command and its arguments. This file uses these of the
# program: SKILL_DIR, SUPERVISOR_ROOT, COORDINATOR_PUB, TMP, DRY, die, usage, run, uri_encode, valid_codename, repo_of,
# worker_key and collab_commit. Bash 3.2 (macOS).

# The names of the relay and of the sign-in: lib/relay/names.mjs and repositories.toml.
relay_facts() {
  local facts key profile
  facts=$(node "$SUPERVISOR_ROOT/lib/relay/print-names.mjs") || exit 1
  # The profile and the session can be empty, and bash takes empty lines off the end of an answer.
  { read -r RELAY_STACK; read -r RELAY_NAMESPACE; read -r key; read -r RELAY_REGION; read -r profile || true; read -r RELAY_SSO_SESSION || true; } <<<"$facts"
  RELAY_PROFILE=${RELAY_AWS_PROFILE:-$profile}
  RELAY_SIGN_IN=()
  [ -z "$RELAY_PROFILE" ] || RELAY_SIGN_IN=(--profile "$RELAY_PROFILE")
  COORDINATOR_KEY=${COLLAB_COORDINATOR_KEY:-$HOME/.ssh/$key}
}

relay_signin() {
  if [ -z "$RELAY_PROFILE" ]; then echo "new keys in the environment"
  elif [ -n "$RELAY_SSO_SESSION" ]; then echo "aws sso login --sso-session $RELAY_SSO_SESSION"; else echo "aws login --profile $RELAY_PROFILE"; fi
}

need_tool() {
  command -v "$1" >/dev/null || die "$1 is not installed: $2"
}

# Stops unless the coordinator's private key exists and matches worker/coordinator.pub.
coordinator_key_ready() {
  need_tool ssh-keygen "it comes with OpenSSH"
  [ -f "$COORDINATOR_KEY" ] || die "no coordinator key at $COORDINATOR_KEY; run: bash $SKILL_DIR/new-cloud-session.sh relay-key"
  [ -f "$COORDINATOR_PUB" ] || die "no $COORDINATOR_PUB; run: bash $SKILL_DIR/new-cloud-session.sh relay-key"
  [ "$(ssh-keygen -y -f "$COORDINATOR_KEY" | awk '{ print $2 }')" = "$(awk 'NF { print $2; exit }' "$COORDINATOR_PUB")" ] ||
    die "$COORDINATOR_KEY does not match $COORDINATOR_PUB"
}

# The base64 body of an SSHSIG over standard input, made with the coordinator's key.
relay_sign() {
  ssh-keygen -Y sign -n "$RELAY_NAMESPACE" -f "$COORDINATOR_KEY" - 2>/dev/null | sed '1d;$d' | tr -d '\n'
}

# One output of the relay stack (a read of AWS with the sign-in of the environment, or the profile of repositories.toml).
relay_output() {
  local value
  value=$(aws ${RELAY_SIGN_IN[@]+"${RELAY_SIGN_IN[@]}"} --region "$RELAY_REGION" cloudformation describe-stacks --stack-name "$RELAY_STACK" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text 2>"$TMP/relay-output.err") ||
    die "cannot read $RELAY_STACK (deploy.yml deploys it; an expired sign-in needs $(relay_signin)): $(cat "$TMP/relay-output.err")"
  [ -n "$value" ] && [ "$value" != None ] || die "$RELAY_STACK has no output $1"
  printf '%s' "$value"
}

# POSTs the JSON on standard input to one relay route and prints the answer.
relay_post() {
  local url
  url=$(relay_output CollabRelayHttpUrl)
  curl -sS --fail-with-body -X POST -H 'content-type: application/json' --data-binary @- "$url$1"
  echo
}

epoch_ms() { perl -MTime::HiRes=time -e 'printf "%d", time * 1000'; }

# Makes the coordinator's key pair once and writes its public half to worker/coordinator.pub for a commit to main.
cmd_relay_key() {
  [ "${1:-}" != --dry-run ] || DRY=1
  need_tool ssh-keygen "it comes with OpenSSH"
  if [ -f "$COORDINATOR_KEY" ]; then
    echo "coordinator key: $COORDINATOR_KEY (kept)"
  else
    run ssh-keygen -q -t ed25519 -N '' -C "$(basename "$COORDINATOR_KEY")" -f "$COORDINATOR_KEY"
  fi
  if [ "$DRY" = 1 ]; then
    echo "dry-run: write the public key of $COORDINATOR_KEY to $COORDINATOR_PUB"
    return
  fi
  mkdir -p "$(dirname "$COORDINATOR_PUB")"
  printf '%s coordinator\n' "$(ssh-keygen -y -f "$COORDINATOR_KEY" | awk '{ print $1, $2 }')" >"$COORDINATOR_PUB"
  echo "wrote $COORDINATOR_PUB ($(ssh-keygen -l -f "$COORDINATOR_PUB"))"
  echo "commit it to main: deploy.yml then deploys $RELAY_STACK with the key. Then run kit for each worker that is leased."
}

# Prints the signed wss:// URL of the coordinator's connection, for a Monitor WebSocket source. It is valid for 5 minutes.
cmd_relay_url() {
  local ts sig ws
  coordinator_key_ready
  need_tool jq "it is built into macOS 15 and later"
  ts=$(date -u +%s)
  sig=$(printf 'connect|coordinator|%s' "$ts" | relay_sign)
  ws=$(relay_output CollabRelayWebSocketUrl)
  printf '%s?party=coordinator&ts=%s&sig=%s\n' "$ws" "$ts" "$(uri_encode "$sig")"
}

# Registers a worker's public key with the relay, and writes .collab/relay on its collab branch: the relay's send URL, then
# the namespace of the signatures.
cmd_relay_register() {
  local cn="" key ts sig url
  while [ $# -gt 0 ]; do
    case $1 in
      --dry-run) DRY=1; shift ;;
      -*) usage ;;
      *) [ -z "$cn" ] || usage; cn=$1; shift ;;
    esac
  done
  [ -n "$cn" ] || usage
  valid_codename "$cn"
  coordinator_key_ready
  need_tool jq "it is built into macOS 15 and later"
  key=$(worker_key "$cn")
  echo "worker key: $(printf '%s\n' "$key" | ssh-keygen -l -f -)"
  url=$(relay_output CollabRelayHttpUrl)
  printf '%s\n' "$url" "$RELAY_NAMESPACE" >"$TMP/relay"
  if [ "$DRY" = 1 ]; then
    echo "dry-run: POST $url/register for $cn, and write $url to .collab/relay on the collab branch of $(repo_of "$cn")"
    return
  fi
  ts=$(date -u +%s)
  sig=$(printf 'register|%s|%s|%s' "$cn" "$key" "$ts" | relay_sign)
  jq -n --arg party "$cn" --arg publicKey "$key" --argjson ts "$ts" --arg sig "$sig" \
    '{party: $party, publicKey: $publicKey, ts: $ts, sig: $sig}' | relay_post /register
  collab_commit "$cn" "Relay send URL for $cn" .collab/relay "$TMP/relay"
}

# Encrypts a file to one party (a worker, or the coordinator itself for a test), signs it and posts it to the relay.
cmd_relay_send() {
  local to="" file="" key seq ts
  while [ $# -gt 0 ]; do
    case $1 in
      -*) usage ;;
      *)
        if [ -z "$to" ]; then to=$1; elif [ -z "$file" ]; then file=$1; else usage; fi
        shift
        ;;
    esac
  done
  [ -n "$to" ] && [ -n "$file" ] || usage
  [ -f "$file" ] || die "no message file at $file"
  coordinator_key_ready
  need_tool age "get it from https://github.com/FiloSottile/age/releases/latest"
  need_tool jq "it is built into macOS 15 and later"
  if [ "$to" = coordinator ]; then
    key=$(awk 'NF { print; exit }' "$COORDINATOR_PUB")
  else
    valid_codename "$to"
    key=$(worker_key "$to")
  fi
  printf '%s\n' "$key" >"$TMP/recipient.pub"
  age -a -R "$TMP/recipient.pub" -o "$TMP/body.age" "$file"
  seq=$(epoch_ms)
  ts=$(date -u +%s)
  { printf 'send|coordinator|%s|%s|%s|' "$to" "$seq" "$ts"; cat "$TMP/body.age"; } | relay_sign >"$TMP/sig"
  jq -n --arg to "$to" --argjson seq "$seq" --argjson ts "$ts" --rawfile sig "$TMP/sig" --rawfile body "$TMP/body.age" \
    '{from: "coordinator", to: $to, seq: $seq, ts: $ts, sig: $sig, body: $body}' | relay_post /send
}

# Decrypts one relay frame (the text of a Monitor event) from a file or standard input, and prints its id and message.
cmd_relay_open() {
  local frame type
  coordinator_key_ready
  need_tool age "get it from https://github.com/FiloSottile/age/releases/latest"
  need_tool jq "it is built into macOS 15 and later"
  frame=$(cat "${1:-/dev/stdin}")
  type=$(jq -r .type <<<"$frame")
  if [ "$type" != message ]; then
    echo "$type frame; nothing to open"
    return
  fi
  jq -r '"id: \(.id)\nfrom: \(.from)\nseq: \(.seq)\nts: \(.ts)"' <<<"$frame"
  jq -j .body <<<"$frame" | age -d -i "$COORDINATOR_KEY"
  echo "acknowledge it with: bash $SKILL_DIR/new-cloud-session.sh relay-ack $(jq -r .id <<<"$frame")"
}

# Removes messages from the coordinator's inbox on the relay, so they are not sent again on the next connection.
cmd_relay_ack() {
  local ts sig ids id
  [ $# -gt 0 ] || usage
  for id in "$@"; do
    [[ $id =~ ^[0-9]{16}\.[a-z]+$ ]] || die "'$id' is not a relay message id"
  done
  coordinator_key_ready
  need_tool jq "it is built into macOS 15 and later"
  ts=$(date -u +%s)
  ids=$(IFS=,; printf '%s' "$*")
  sig=$(printf 'ack|coordinator|%s|%s' "$ts" "$ids" | relay_sign)
  printf '%s\n' "$@" | jq -R . | jq -s --argjson ts "$ts" --arg sig "$sig" \
    '{party: "coordinator", ts: $ts, ids: ., sig: $sig}' | relay_post /ack
}

relay_command() {
  local command=$1
  shift
  relay_facts
  case $command in
    relay-key) cmd_relay_key "$@" ;;
    relay-url) cmd_relay_url "$@" ;;
    relay-register) cmd_relay_register "$@" ;;
    relay-send) cmd_relay_send "$@" ;;
    relay-open) cmd_relay_open "$@" ;;
    relay-ack) cmd_relay_ack "$@" ;;
    *) usage ;;
  esac
}
