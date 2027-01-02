---
name: aws-stack
description: Add a CDK stack to this repository, deploy it from main, prove that what is live answers, read why a deploy failed, and remove one stack. Holds the AWS sign-in line for every other skill. Invoke for "/aws-stack", "deploy this to AWS", "add a Lambda / table / API", "is it live", "the deploy failed", or when the AWS sign-in has expired.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# aws-stack

The account is set up once, by the skill `aws-account`. `AWS_ACCOUNT.md` is its record.

## The sign-in

AWS is needed only for a look at the live system from this machine. A deploy signs in by itself. Check the sign-in first, and ask for a login only when the check fails:

```bash
aws sts get-caller-identity --profile <aws_profile>
```

The names in angle brackets are keys of `repositories.toml`. When the check fails, run the login as a command of its own. It opens a browser for the person:

```bash
aws sso login --sso-session <aws_sso_session>
```

With no `aws_sso_session` in the file, the command is `aws login --profile <aws_profile>`. In a loop, check once and log in once, not at each step. The work that needs AWS must fit in the time that the sign-in has left.

**Reads are always allowed. Each write to AWS waits for the person's yes:** show the command and say what it changes. A push to `main` that deploys is a write too, so the plan or the person has said yes to it before.

## Add a stack

1. Add the file `<name>.mjs` in the folder `infra/stacks/`. `hello.mjs` there is the smallest one, and a good start. The CDK app finds the file, and nothing else changes. The stack gets the name `<repository>-<name>`.
2. The file exports two functions:
   - `create(app, { id, env, names })` makes the stack and returns it. Give each resource that has a name of its own a name that starts with `id`.
   - `prove(outputs)` asks the live system, and throws when the answer is wrong. `ask` of `proof.mjs` in `infra/lib/` asks an address until it gives the right status.
3. The code of a function goes in `infra/functions/<name>/`.
4. Run the checks. The first one needs no sign-in, and the second one reads:

   ```bash
   node --test test/kit/aws-stacks.test.mjs
   bin/cdk diff
   ```

5. Add a line to `AWS_ACCOUNT.md`: what the stack is, what it stores and for how long.

`rules.mjs` in `infra/lib/` holds each stack to the same rules: no resource `*`, no whole-service action, no managed policy, a throttle on each API, a log group that ends, and names that start with this repository's. When a rule is wrong for one resource, the stack's file exports `allow`, with the exact problem that the test prints and the reason:

```js
export const allow = { "Role123: the resource * for bedrock:Converse": "The guardrail condition is the limit" };
```

Give the person each new `allow` entry in the pull request.

Ask before a stack holds data that must live longer than the stack: `RemovalPolicy.RETAIN`, a backup, and who may read it. Ask also before a resource that costs money while nobody uses it.

## Deploy and prove

A deploy goes through `main`: `.github/workflows/deploy.yml` runs on each push there that changes more than text. It tests the templates, deploys each stack, and runs each `prove`. Never deploy from this machine: the live system must be what `main` holds.

```bash
gh run list -R {{github}} --workflow deploy.yml --limit 3
gh run watch <run id> -R {{github}} --exit-status
bin/aws-prove
```

- A run with the conclusion `skipped` means that the repository variable `AWS_DEPLOY_ROLE_ARN` is not there: use `aws-account`, step 5.
- "Live" is a run that ended with success on the commit that you name. A green check on a pull request says nothing about it.
- To run it with no push: `gh workflow run deploy.yml -R {{github}} --ref main`. This is a write.

## A deploy that failed

CloudFormation puts a stack back to what it was, so the old version still answers. Read the cause before you try again:

```bash
gh run view <run id> -R {{github}} --log-failed
aws cloudformation describe-stack-events --profile <aws_profile> --region <aws_region> --stack-name <stack> --query "StackEvents[?ends_with(ResourceStatus, 'FAILED')].[LogicalResourceId,ResourceStatusReason]" --output table
```

| It says | The cause |
|---|---|
| `Not authorized to perform sts:AssumeRoleWithWebIdentity` | The role trusts another subject, or another workflow file. A renamed repository, a job with `environment:` and a new name of `deploy-stage.yml` change it: see `AWS_ACCOUNT.md`. Run `bin/aws-setup --dry-run` |
| `ROLLBACK_COMPLETE` on the first deploy | The stack was never made. The next deploy takes its empty shell away and makes it again. Repair the cause and push |
| `UnreservedConcurrentExecution below its minimum value` | A function reserves a part of a quota that is too small, such as the 10 of a new account. Take `reservedConcurrentExecutions` out, or ask for more in Service Quotas |
| `Your account must be verified before you can add new CloudFront resources` | AWS has not verified the new account. The person opens a case under Account and billing at https://console.aws.amazon.com/support/home, which costs nothing |
| The deploy is green and the proof is red | The new version is wrong. With the part `deploy`, the way back serves the last good version by itself: read the last line of the run, and go on with the skill `deploy`, "A red deploy". Without it, the new version is live: revert the commit on `main`, then find the fault |

## Remove one stack

For the example `hello`, step 1 is `agentic-lib remove-examples`, which also takes the examples of the other parts. An app with no stack deploys nothing: the run ends green and says so.

1. Delete `<name>.mjs` in `infra/stacks/` and its functions, and push. The CDK does not delete a stack whose file is gone.
2. Say what data goes with it. After the yes:

   ```bash
   aws cloudformation delete-stack --profile <aws_profile> --region <aws_region> --stack-name <stack>
   aws cloudformation wait stack-delete-complete --profile <aws_profile> --region <aws_region> --stack-name <stack>
   ```

3. Take its line out of `AWS_ACCOUNT.md`. To remove everything of this repository, use `aws-account`, "Leave the account".
