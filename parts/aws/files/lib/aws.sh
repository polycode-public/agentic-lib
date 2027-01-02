# shellcheck shell=bash
# SPDX-License-Identifier: MIT
# Copyright (C) 2026 Polycode Limited
#
# What the programs bin/aws-setup, bin/aws-remove and bin/cdk share: the account of repositories.toml, the check of the
# sign-in, and reads and writes that fail loudly. A program sources this file and then calls aws_facts. Bash 3.2 (macOS).

AWS_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
CDK_CLI=$AWS_ROOT/node_modules/.bin/cdk
DRY=0

die() { echo "$(basename "$0"): $*" >&2; exit 1; }

# Sets PROJECT, REPOSITORY, ACCOUNT, REGION, SSO_SESSION, SIGN_IN and, for a sign-in by a profile, AWS_PROFILE.
aws_facts() {
  local facts
  facts=$(node "$AWS_ROOT/infra/bin/names.mjs" project repository account region profile session) || exit 1
  # The profile and the session can be empty, and bash takes empty lines off the end of an answer.
  { read -r PROJECT; read -r REPOSITORY; read -r ACCOUNT; read -r REGION; read -r AWS_PROFILE_FACT || true; read -r SSO_SESSION || true; } <<<"$facts"
  # With no profile the environment has a sign-in of its own, and an empty name would be an error for the AWS CLI.
  if [ -n "$AWS_PROFILE_FACT" ]; then export AWS_PROFILE=$AWS_PROFILE_FACT; else unset AWS_PROFILE; fi
  unset AWS_DEFAULT_PROFILE
  SIGN_IN="the sign-in of the environment"
  [ -z "${AWS_PROFILE:-}" ] || SIGN_IN="the profile $AWS_PROFILE"
  [[ $ACCOUNT =~ ^[0-9]{12}$ ]] || die "aws_account in repositories.toml is '$ACCOUNT', and an account has 12 digits"
}

# The repository variable that holds the deploy role of the stage of DEPLOY_STAGE. The deploy workflows read the same names.
deploy_variable() {
  local stage
  stage=$(node "$AWS_ROOT/infra/bin/names.mjs" stage) || exit 1
  case $stage in
    prod) echo AWS_DEPLOY_ROLE_ARN ;;
    b-*) echo AWS_DEPLOY_ROLE_ARN_BRANCHES ;;
    *) echo "AWS_DEPLOY_ROLE_ARN_$(echo "$stage" | tr 'a-z-' 'A-Z_')" ;;
  esac
}

# The command that signs in: by IAM Identity Center when repositories.toml names its session, else by the console.
signin_command() {
  if [ -z "${AWS_PROFILE:-}" ]; then echo "the command that gave the environment its keys, or write aws_profile in repositories.toml and use a shell with no keys"
  elif [ -n "$SSO_SESSION" ]; then echo "aws sso login --sso-session $SSO_SESSION"; else echo "aws login --profile $AWS_PROFILE"; fi
}

# Stops unless it is signed in to the account of repositories.toml.
aws_ready() {
  local caller
  caller=$(aws sts get-caller-identity --query Account --output text 2>/dev/null) ||
    die "$SIGN_IN is not signed in. Run: $(signin_command)"
  [ "$caller" = "$ACCOUNT" ] || die "$SIGN_IN is account $caller, and repositories.toml names $ACCOUNT"
}

need_cdk() { [ -x "$CDK_CLI" ] || die "the CDK is not installed here. Run: npm install"; }

# One write. It is always printed first, in a form that a shell reads: a dry run prints "dry-run:" and runs nothing. The
# text of a policy file is printed with it.
run() {
  local word file
  if [ "$DRY" = 1 ]; then printf 'dry-run:'; else printf 'write:'; fi
  for word in "$@"; do
    if [[ $word =~ ^[A-Za-z0-9_@%+=:,./-]+$ ]]; then printf ' %s' "$word"; else printf " '%s'" "${word//\'/\'\\\'\'}"; fi
  done
  printf '\n'
  for word in "$@"; do
    case $word in
      file://*) file=${word#file://}; echo "  $(basename "$file"): $(jq -c . "$file")" ;;
    esac
  done
  [ "$DRY" = 1 ] || "$@" >/dev/null
}

# One read of something that can be absent. It keeps the answer in FOUND and says whether it is there. Every other
# failure stops the program, so that a sign-in that ended is never read as "absent".
FOUND=
present() {
  local problem
  if FOUND=$("$@" 2>"$WORK/present.err"); then return 0; fi
  problem=$(cat "$WORK/present.err")
  case $problem in
    *NoSuchEntity* | *"does not exist"* | *"HTTP 404"*) FOUND=; return 1 ;;
  esac
  die "cannot read ($*): $problem"
}

# Whether a role is there. It stops when the role belongs to another repository: two folders can give the same name.
# A role with no tag `repository` is this repository's when it trusts this repository's subject.
own_role() { # role name, subject
  local owner
  present aws iam get-role --role-name "$1" --output json || return 1
  owner=$(jq -r '[.Role.Tags[]? | select(.Key == "repository") | .Value][0] // ""' <<<"$FOUND")
  if [ -z "$owner" ] && jq -e --arg subject "$2" '[.Role.AssumeRolePolicyDocument | .. | strings] | index($subject) != null' <<<"$FOUND" >/dev/null; then
    owner=$REPOSITORY
  fi
  [ "$owner" = "$REPOSITORY" ] || die "the role $1 is in the account and belongs to '${owner:-a repository that it does not name}', not to $REPOSITORY. Nothing of it was changed"
}

# The subject of a job on main, in GitHub's own words, because it can hold the ids of the owner and the repository.
github_subject() {
  local prefix
  # A repository can have a subject of its own form. The role trusts GitHub's own form, and would refuse each job.
  prefix=$(gh api "repos/$REPOSITORY/actions/oidc/customization/sub" --jq 'if .use_default == false and .include_claim_keys != ["repo", "context"] then "own form (" + ((.include_claim_keys // []) | join(", ")) + ")" else .sub_claim_prefix end') || die "cannot read the OIDC subject of $REPOSITORY from GitHub"
  [[ $prefix != own\ form* ]] || die "GitHub signs the jobs of $REPOSITORY with a subject of its ${prefix}, which the role does not trust. When no other system needs it, set GitHub's own: gh api -X PUT repos/$REPOSITORY/actions/oidc/customization/sub -F use_default=true"
  [[ $prefix == repo:* ]] || die "GitHub gave no subject for $REPOSITORY: '$prefix'"
  echo "$prefix:ref:refs/heads/main"
}

# GitHub's number of this repository. The subject can hold names alone, and a name can go to another owner. So the trust also asks
# for the number, which infra/iam/trust-main.json holds as __REPOSITORY_ID__.
github_number() {
  local number
  number=$(gh api "repos/$REPOSITORY" --jq .id) || die "cannot read the number of $REPOSITORY from GitHub"
  [[ $number =~ ^[0-9]+$ ]] || die "GitHub gave no number for $REPOSITORY: '$number'"
  echo "$number"
}

# The repository as GitHub writes it. IAM compares each letter, and repositories.toml can have another case. The deploy role trusts
# the workflows of this name alone, which infra/iam/trust-deploy.json holds as __REPOSITORY__.
github_name() {
  local name
  name=$(gh api "repos/$REPOSITORY" --jq .full_name) || die "cannot read the name of $REPOSITORY from GitHub"
  [[ $name =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "GitHub gave no name for $REPOSITORY: '$name'"
  echo "$name"
}

# Stops when the bootstrap of a region lets only the deploy role of another repository in. The access stack of the skill onboard
# makes such a one, and it goes away with that stack. Without this the setup would pass, and each deploy would be refused.
need_open_bootstrap() { # region
  local only
  present aws iam get-role --role-name "cdk-hnb659fds-deploy-role-$ACCOUNT-$1" --output json || return 0
  only=$(jq -r '[.Role.AssumeRolePolicyDocument | .. | objects | .ArnEquals? // empty | .["aws:PrincipalArn"] // empty] | flatten | unique | join(" ")' <<<"$FOUND")
  case " $only " in
    "  " | *" arn:aws:iam::$ACCOUNT:role/$PROJECT-deploy "*) ;;
    *) die "the CDK bootstrap of $1 is for $only alone. The access stack of another repository made it. Use another region or another account" ;;
  esac
}
