<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# Secrets

Read this before you add a secret. Take the first place in this order that serves the need.

| Order | Place | When |
|---|---|---|
| 1 | No secret | The other side can check who asks |
| 2 | A secret of a GitHub environment | A workflow needs it, and the other side knows only tokens |
| 3 | AWS Secrets Manager or Parameter Store | A program needs it at run time |

## 1. No secret

- **A workflow that uses AWS** takes a role by OIDC: `permissions: id-token: write` and `aws-actions/configure-aws-credentials` with `role-to-assume`. The role trusts one repository and one environment or branch. The ARN of a role is not a secret: keep it in a variable.
- **A workflow that publishes to npm** uses trusted publishing, which is OIDC too.
- **A workflow that writes to its own repository** uses `github.token`, with the least `permissions`.
- **A function in AWS** uses its own role.
- **A person on a laptop** uses their own sign-in of `aws` or `gh`.
- **A program that only checks a signature** needs the public key, and a public key can be in git.

## 2. A secret of a GitHub environment

An environment limits the branches that read the secret, and it can ask for a review. Use a secret of the repository only when every branch may read it.

The job names the environment, and one step gets the value as a variable of its environment:

```yaml
jobs:
  deploy:
    environment: prod
    steps:
      - run: bin/deploy
        env:
          DEPLOY_HOOK_TOKEN: ${{ secrets.DEPLOY_HOOK_TOKEN }}
```

Never put `${{ secrets.NAME }}` in a `run` line: the value then stands on the command line. Name each secret that a called workflow gets, in place of `secrets: inherit`.

The person puts the value there, in a terminal window of their own. `gh` asks for it and shows nothing:

```bash
gh secret set DEPLOY_HOOK_TOKEN --env prod
```

The page `Settings`, `Environments` of the repository does the same. A file goes in with `< key.pem`, from a folder outside every repository, and the person deletes it after that.

## 3. AWS, for a program at run time

| | Secrets Manager | Parameter Store, `SecureString` |
|---|---|---|
| Cost | About 0.40 USD a month for each secret | None for a standard parameter |
| Take it when | AWS can replace the secret by itself, or two versions must work at one time | Every other case |

The program reads the value with its role when it starts, and again after some minutes or after a refusal, so that a replacement needs no deploy. Give the program the name of the secret. Do not give it the value as an environment variable of the function: the console and the template show those.

The person puts the value there, in a terminal window of their own. The command reads it with no echo and gives it to `aws` through a pipe, so that `ps` does not show it. Paste the value, then press Return:

```bash
(IFS= read -rs value && printf %s "$value" | aws secretsmanager put-secret-value --secret-id app/prod/payments --secret-string file:///dev/stdin)
```

```bash
(IFS= read -rs value && printf %s "$value" | aws ssm put-parameter --name /app/prod/payments --type SecureString --overwrite --value file:///dev/stdin)
```

The first one needs a secret that exists: `aws secretsmanager create-secret --name app/prod/payments` makes it with no value.

## A secret that nobody chose

When the value is only random, no person sees it. A session can run this, after a yes for the write:

```bash
openssl rand -hex 32 | gh secret set SESSION_KEY --env prod
```

## The rules for a session

- Never ask for a value, and never take one from the chat. Name the page or print the command that the person runs in their own terminal window. A command that starts with `!` in the chat puts its output in the chat, so it is not for this.
- Never print a value, and never run a command that prints one: `aws secretsmanager get-secret-value`, `aws ssm get-parameter --with-decryption`, `env`, `gh auth token`, or a read of `.env` or a key file. To prove that a secret is there, read its name and date: `gh secret list --env prod`, `aws secretsmanager describe-secret`.
- Never put a value on a command line, in a commit, an issue, a file of the repository, a log or an address.
- Do not use `set -x`, `curl -v` or a debug log in a step that has a secret. GitHub hides only the exact value: a part of it, or its base64 form, shows unless the step gives it to `::add-mask::` first.
- A trace, a video or a HAR file of a browser test holds what the test typed and each header. Turn them off for a sign-in, or use a test user that opens nothing.

## A value was shown by mistake

A value in a chat, a log, a trace or a commit is used up, also when the repository is private and also when it was there for a minute.

1. Stop, and do not repeat the value. Say which secret it is, and where it was shown.
2. **Replace it first**, with the skill `key-rotation`. The old one must stop working.
3. Clean up after that, with the skill `secret-scan`. A copy that stays opens nothing then.

## The register

Each secret has a table in `secrets.toml`: what it opens, where it is, who replaces it, how often, the last date and the steps. Add it in the pull request that uses the secret. The register never holds a value.

| Command | What it does |
|---|---|
| `bin/secrets check` | Finds a fault in the register, a secret that a workflow uses and the register does not have, and an allowed finding with no reason. The workflow `secret-scan` runs it on each pull request |
| `bin/secrets due` | Prints what is due and what is late. `--on 2026-12-31` asks for another day |
| `bin/secrets issues --dry-run` | Prints which issues the workflow `secrets-register` would open, change and close |

- A name that is in the register and in no workflow is a note: remove the secret and its table when nothing needs it.
- `secrets: inherit`, `toJSON(secrets)` and `secrets[...]` with a variable name no secret, so the comparison names the workflow and cannot check it. Add the secrets that it uses to the register by hand.
- A called workflow must use the name that the register has.
- A name that only goes to a workflow of another repository is a note, because that file is not here and can do without it. Add the ones that you made.
- GitHub turns a scheduled workflow off when a public repository has no activity for 60 days. The part `github-settings` has the keepalive.

## The scans

One tool, gitleaks, with one configuration, `.gitleaks.toml`, looks at three moments: the hook at the commit, the hook at the push, and `secret-scan.yml` on the pull request. A machine with no gitleaks prints a warning and lets the commit through, so the pull request is the one that always looks.

When a finding is false, take the first of these that works:

1. Change the text, so that it does not look like a secret. A test builds its false key from pieces when it runs.
2. Put the fingerprint in `.gitleaksignore`, below a comment that says why it is no secret.
3. Put a narrow allowlist with a `description` in `.gitleaks.toml`.

The scan in CI ignores the marker `gitleaks:allow` in a line, because the marker gives no reason.
