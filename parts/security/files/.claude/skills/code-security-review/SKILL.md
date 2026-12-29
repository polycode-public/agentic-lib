---
name: code-security-review
description: Review the whole code of one repository of repositories.toml for security faults by the OWASP Top 10 and by what the product does, and write the findings to a folder that git ignores. Invoke for "/code-security-review <repository>", "review the code for security" or "OWASP review". For one branch's changes use /security-review; for the open alerts use /security-overview.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# code-security-review

Reads the whole code of one repository, not one change. It changes no code: a finding becomes a task. The argument is a short name of `repositories.toml`. With one table in that file, it is `supervisor`, which is this repository. With more, there is no default.

| Question | Skill |
|---|---|
| Is this branch's change safe? | `/security-review` |
| Which alerts are open across the repositories? | `/security-overview` |
| Has this repository's code a security fault? | this one |

## Where the findings go

The report is `private/security/CODE_REVIEW_<repository>_<date>.md`, which git ignores. A finding, its
place and how to use it never go into a public repository, an issue, a pull request, a commit message
there or `NEXT.md`: those name a finding by its id alone. No secret value goes into any file or output.

## Steps

1. Read the repository's `CLAUDE.md` (or its `README.md`), then its `orient-*` skill here if there is one.
   Note the commit under review: `git -C ../<directory> rev-parse origin/main`.
2. Read the newest `SECURITY_OVERVIEW_*.md`, `CODE_REVIEW_*.md` and `FINDINGS_*.md` in
   `private/security/`. A finding that is accepted there is not raised again.
3. List the entry points: each place where a person, a browser, an agent, a webhook, an issue, a pull
   request or a file from outside reaches the code.
4. Choose the kinds of "What to look at" that fit. A repository can be of several kinds. The report names the kinds that you took.
5. Go through each chosen kind and "Every repository", then "The OWASP Top 10". Follow each input from its entry
   point to where it is stored, sent, shown or run. For a large repository, give each part to a sub-agent
   with its own files, and brief it that it only reads.
6. Prove each finding before it goes in the report: name the input, the path through the code with
   `file:line`, and what a person gains. Prove it with a local test, never on a live site and never with
   real private data. A suspicion with no proof goes under "Not proven", with what would settle it.
7. Write the report. Then propose one task for each finding of Medium or more, in the plan that owns the
   area, named by its id alone.

A Critical finding on something live goes to the operator at once, before the report is finished.

## What to look at

| Kind | It fits when the repository has |
|---|---|
| Pages in a browser | HTML, CSS and scripts that a server or a bucket serves |
| A service on the network | an HTTP or WebSocket handler, a function with an address, a queue that others write to |
| A store of people's data | a database, a bucket or a file with accounts or personal data |
| A package, a command or an action that others run | a `bin`, a published package, a reusable workflow |
| A server on the user's own computer | a program that an assistant or an editor starts, and that reads private files |
| An agent in CI | a workflow that gives a model tools or credentials |
| Infrastructure as code | CDK, CloudFormation or Terraform, and roles |
| An archived repository | `archived = "yes"` in its table |
| The factory | this repository, its hooks and its workers |

### Every repository

- **Workflow injection.** The title, body, comment, label or branch name of an issue or a pull request never
  goes into a `run:` line or a script as `${{ ... }}` text. Pass it in an environment variable.
- `.github/workflows/`: actions pinned to a commit; the least `permissions`; no secret in a job that a fork can start.
- Supply chain: lock files are committed, install scripts and downloads are checked, a release publishes only
  what the tag holds.

### Pages in a browser

- The content security policy and the other response headers, frames and `postMessage`.
- Text from a person, an address or another origin (a JSON or TOML file that a page reads) goes into the page as text, never as HTML.
- Tokens in the browser's storage, in an address or in a log of the server.
- Bucket access, certificates, and DNS records that point at something gone.

### A service on the network

- **Who can call what.** Each route checks the caller, and that the record belongs to the caller. A route with no check is there on purpose.
- **Input.** Types, sizes and counts are checked before use. No SQL, shell, path or template is built from text.
- **Limits.** What one caller can cost: rate, size, a loop, a call to a paid service.
- **Webhooks.** The signature is checked on the raw body, and a repeated delivery does nothing twice.
- **Requests that the code sends.** An address from input cannot reach the inner network or the metadata service.
- What an error gives back to the caller.

### A store of people's data

- One person's data stays apart from another's in each query, export, cache and backup.
- What is stored and for how long, how it is removed, and who can read it by a role.
- Keys and encryption, and personal data in logs, test fixtures and error reports.

### A package, a command or an action that others run

- What goes into the package: no private data, no path of a computer, no file that the tag does not hold.
- Arguments, file names and configuration never reach a shell as text. An archive entry or a path stays in the folder that the person named.
- What an install or a first run does without a question.
- The callers: a reusable workflow and what another repository pins (a tag or a branch that can move).

### A server on the user's own computer

- **Path traversal.** Each path from a tool argument or a config file stays in the folders that the person named.
- **Input files.** Mail, documents and git history: size, archive entries, parsers, SQL built from text.
- **Where it listens** (stdio or a port), who else on the machine can reach it, and what an assistant can read through a tool.
- **Prompt injection.** A result carries text that a stranger wrote.

### An agent in CI

- **Who can start a run.** Each trigger that a stranger can fire (`issues`, `issue_comment`,
  `pull_request_target`, `workflow_run`) checks the actor, and never checks out and runs a fork's code with
  secrets.
- **Prompt injection.** An agent reads issues, pull requests, files and web pages as text that a stranger
  wrote. Check what its tools can do with the cloud credentials and the token, and what stops a push to `main`.
- **Secrets in logs.** The agent's transcript, its artifacts, job summaries and error output hold no key.

### Infrastructure as code

- **OIDC and roles.** Each role's trust names the repository and the branch or environment. Its actions and
  resources are what the run uses. Only the jobs that need it have `id-token: write`.
- What is public: buckets, functions with an address, ports, snapshots.
- Encryption, deletion protection, log retention, and what a failed deploy leaves behind.

### An archived repository

No change can land there. Review only what still runs or serves: a live site, a scheduled job, a role that
still trusts the repository, and a key that is still valid. The correction is to remove it.

### The factory

- The push guard and the permission rules: a command form that gets past them.
- A text from a worker's report, a command of the board page or another repository that a session takes as an instruction.
- With cloud workers: the credentials that a worker receives, their life, scope and encryption, and what a worker's own branch can start.
- With a relay: the signature check, replay of a message, who can register a key, and the limits of the API.

## The OWASP Top 10

| | Check |
|---|---|
| A01 Access control | Who can start a workflow, call a route or a tool, or read a record |
| A02 Cryptography | Signatures, key storage, a key in the code |
| A03 Injection | Shell, workflow expressions, SQL, HTML, prompts |
| A04 Design | An action done twice, a step skipped, an agent with more than its task needs |
| A05 Configuration | Roles, CORS, response headers, debug output on a live site |
| A06 Components | The audit of the package manager (`bin/in <repository> npm audit --omit=dev` for npm), and the open Dependabot alerts |
| A07 Sign-in | Expiry, scope, a token in an address |
| A08 Integrity | Webhook signatures, what a build downloads, unpinned actions |
| A09 Logs | A security event with no log; a secret or personal data in one |
| A10 Requests to other servers | An address from input that the code opens |

## The report

1. One line: the count of findings by severity, or "No finding above Low".
2. A table: id, severity (Critical, High, Medium, Low), what, where (`file:line`), proof, correction.
3. "Not proven", with what would settle each.
4. What was read, at which commit and by which kinds, and what was not.

Severity is what a stranger could do with it today, not how old or unusual the fault is.
