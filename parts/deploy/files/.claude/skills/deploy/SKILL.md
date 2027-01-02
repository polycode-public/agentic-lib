---
name: deploy
description: Deploy main with a smoke journey on the live address, know which version is the last good one, and read what the way back did when a deploy was bad. Holds the options for a stage ci, a set of stacks for a branch, a holding page, and a film of the live pages as the proof. Invoke for "/deploy", "which version is live", "the deploy is red", "did it go back", "deploy this branch", "put up a holding page", "film the deploy", and before a change to stored data.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026-2027 Polycode Limited -->

# deploy

The skill `aws-stack` holds the AWS sign-in and says how to add a stack. This skill says how a version becomes the good one.

## The first time

1. The person runs `bin/aws-setup --dry-run`, then `bin/aws-setup` again, because the deploy role gets a permission: it reads and writes `/<project>/<stage>/last-good`.
2. In `deploy/settings.mjs`, name the stack and the output that hold the address.
3. Write the smoke journey in `behaviour/steps/smoke.js`, with the skill `behaviour-tests`. Ask the person for the one thing that the system must always do. A fault that the journey does not see stays live.
4. Add `deploy-check` to the required checks of `main`.

## What a push to main does

| Step | What happens |
|---|---|
| `bin/deploy change` | Deploys the stacks whose templates changed. With no change, the CDK does not run. Then each stack with a `publish` copies its files |
| `bin/deploy smoke` | Asks each stack by its `prove`, then follows the smoke journeys on the live address |
| `bin/deploy good` | Keeps the commit as the last good version |
| `bin/deploy back` | Runs when one of the others failed. It builds the last good commit, deploys it and follows the smoke journeys of that commit |

Nobody types a command for the way back. The run stays red, and its last line names the version that serves. `bin/deploy status` gives the last good version from this machine.

The last good version is an SSM parameter in the account, because only the role of `main` can write it. A tag or a deployment of GitHub can be written by a workflow on each branch, and this value chooses what is deployed with the rights of `main`.

A person who starts `deploy.yml` by hand deploys each stack, also those with no change. Use it after somebody changed a stack by hand.

## A red deploy

1. Read the last line of the run.

   | It says | Do this |
   |---|---|
   | `the last good version, serves again` | Find the fault in the screenshots `smoke-prod` of the run. Repair it in a new commit |
   | `A step after them failed` | The version is live and good. Read the failed step, such as the upload of the screenshots |
   | `changed nothing that is live` | The fault came before the deploy. Read the failed step |
   | `nothing to go back to` | No version was ever good. The same line says what AWS refused and what to do. Repair forward: the next push deploys again, and a stack that stayed empty is made anew |
   | `AWS refused` | A stack was not accepted. The line names the resource, the words of AWS and the next step |
   | `the way back ... failed` | Tell the person at once. Read the stack events, as `aws-stack` says |

2. The bad commit is still on `main`, so the next push deploys it again with its repair. Revert it when the repair takes long.

## What does not go back

The way back changes code and stacks. These stay as the bad version left them:

- **Data.** Rows that it wrote, changed or deleted, and a new shape of a row. The old version then reads the new shape.
- **A resource that CloudFormation replaced or deleted.** A new table or bucket is empty. A changed key or name of a table replaces it.
- **What left the system.** A mail, a payment, a message to another system.
- **A new stack.** The old version does not have it, so it stays until a person removes it.

So change the shape of data in two deploys. The first one reads both shapes and writes the old one. The second one writes the new shape. Each can go back to the one before. Before a change that cannot be split, tell the person which data is at risk, make a copy of it, and wait for their yes.

## Files that a stack serves

A stack whose files are not in its template exports `publish(outputs, live)`, and `publishes`, the folder that it reads. It runs after the stacks, and also on the way back, from the files of the version that goes live. `live` has:

| Value | What it is |
|---|---|
| `root` | The folder of the version |
| `version` | Its commit |
| `names` | The names of the stage |
| `as(role)` | The environment for a command that works as another role |

Let `publish` also write `version.txt` beside the address, with `live.version` as its text. Then the live address says which commit it serves, and a film of it holds that. The part `site` does this.

The deploy role can write to no bucket. So the stack makes a role with a name that ends in `-publish`, which trusts the role `<project>-deploy` and may write to that bucket alone. CloudFormation deletes no bucket that holds files, so the stack also exports `empty(outputs, live)`, which the sweep calls first.

## Options

Each one is off until its repository variable is `on`. Setting one is a write, so show the command and wait for the yes.

**A stage ci.** `gh variable set DEPLOY_CI -R {{github}} --body on`. Each push goes to a second set of the stacks first (`<project>-ci-...`). When the smoke journey passes there, the same commit goes to prod. It doubles the cost of what costs money while nobody uses it. A stack that gives itself a name without `id` stays in prod alone.

**A set for a branch.** `gh variable set DEPLOY_BRANCHES -R {{github}} --body on`. Then:

```bash
gh workflow run deploy-branch.yml -R {{github}} -f branch=<branch>
```

The last lines of the run give the addresses. To follow the journeys there: `gh workflow run behaviour.yml -R {{github}} --ref <branch> -f base_url=<address>`. The stacks go when the branch goes, or `branchHours` after their last deploy. The sweep runs each six hours. A bucket or a table with `RemovalPolicy.RETAIN` stays, so a stack gives it `DESTROY` when `names.stage` is not `prod`.

Say this to the person before you switch it on. A branch needs no second role, because the workflow runs on `main`, and the role trusts `main` and the file `deploy-branch-stage.yml`. The code of the branch gets no key. Its templates are deployed with the rights of `main`, which can be those of an administrator. So each person who may start a workflow can change the account with no review. When that is too much, leave it off, or give branches an account of their own: the fact `aws_account_branches` of `repositories.toml` and the repository variable `AWS_DEPLOY_ROLE_ARN_BRANCHES`.

**A holding page.** Write the text in `deploy/holding.html`. Then:

```bash
gh variable set DEPLOY_HOLDING -R {{github}} --body on
gh workflow run deploy.yml -R {{github}} --ref main
```

Each HTTP API answers 503 with the page until the variable is `off` and the workflow runs again. Functions that start on a schedule or a queue go on.

**A film of the live pages.** It needs the part `film`. After each deploy that became good, the workflow `deploy-film` films each journey whose pages changed, on the live address. The films go to the release `films`, and the pull request gets one comment with the links.

1. In `films/settings.js`, give each film the files of its pages: `shows: { contact: ["site/**"] }`. That line is all. A film with no line is never made by a deploy, because nobody said which change concerns it, and a film at each deploy costs about five minutes of GitHub Actions. The run names the films with no line.
2. **Look before you switch it on.** In a public repository each film is public at once, and no person looks at it first. Make each film of `shows` one time with `bin/film make <name> --base-url <live address>`, and go through this list with the person:
   - The journey signs in as the test user, and never as a person. `TEST_USER_NAME` and `TEST_USER_PASSWORD` are secrets of the repository.
   - No page of the film shows a name, an address, a mail, an order or a number of a real person: also in a list, a menu, a count or a message.
   - No page shows what is not public yet, or an address that only the team knows.
   - The data that the journey writes on the live system does no harm, and the next deploy can write it again.
   - The page shows no key, token or link that opens something. The film hides what a step types in a field for a password, and finds the values of `secrets` in `films/settings.js`. A deploy also makes no film of a page that shows `TEST_USER_NAME` or `TEST_USER_PASSWORD`, so a page that greets the test user by that name cannot be in the film. It knows no other secret.
3. Say that the page can change later, and that nobody looks then. When that is too much, leave it off, or film a journey that shows no data of people.
4. After the yes: `gh variable set DEPLOY_FILM -R {{github}} --body on`.

| What | How it is |
|---|---|
| The commit and the time in the picture | They come from the live address: its `version.txt`, and the time of its answer. With no `version.txt`, the newest deploy that succeeded says the commit |
| A film that fails | The run of `deploy-film` is red, and the comment says so. The deploy stays green, and nothing goes back. No issue opens |
| Film a deploy again | `gh workflow run deploy-film.yml -R {{github}} --ref main -f run=<the id of the run of deploy>`. It changes the comment |
| The release `films` | One pre-release for all deploys, so "Latest" stays a version. The example film has 0.5 MB, so 100 deploys with one such film have about 50 MB. GitHub sets no limit on the whole and takes no money for it. Above 900 files the oldest go |
| Immutable releases | The release `films` gets new files, so GitHub refuses it when the repository has that setting on. Leave the setting off, or this option |

A film that must go: `gh release delete-asset films <file> -R {{github}}`. Delete the artifact of the run too, because it holds the same film.

## Leave

The part keeps one parameter for each stage, `/<project>/<stage>/last-good`. When the repository leaves AWS, `bin/aws-remove` deletes them with the stacks, and its dry run shows them: the skill `aws-account`, "Leave the account".

To remove the part and stay in AWS, delete each one by hand, after the yes:

```bash
aws ssm delete-parameter --profile <aws_profile> --region <aws_region> --name /<project>/prod/last-good
```
