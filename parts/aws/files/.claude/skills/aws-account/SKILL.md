---
name: aws-account
description: Set up the AWS account that this repository deploys to, new or existing (the sign-in, a budget alarm, the GitHub OIDC provider, the CDK bootstrap, the roles and the repository variable), and take this repository out of it again. Invoke for "/aws-account", "set up AWS", "I have no AWS account", "remove us from AWS", or when a program says that repositories.toml has no aws_account. A person starts it, because it writes to AWS and to GitHub.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# aws-account

Use this once for each repository, and again when it leaves AWS. For the stacks, use the skill `aws-stack`.

There are two ways to the same role, with the same trust and the same variable:

| The person has | Use |
|---|---|
| A browser alone | The skill `onboard`. A link opens a stack in the AWS console that makes the provider, the role, the bootstrap and the budget alarm. Step 1 below says how to get an account |
| A command line with the AWS CLI | The steps below, which end with `bin/aws-setup` |

**Each write to AWS or GitHub waits for the person's yes.** Show the command and say what it does. Run it after the yes, read the result, and give it. A read needs no yes. A yes for one command is not a yes for the next. A step on an AWS page is the person's, because it needs their sign-in, their card or their phone. Never ask for a password, a key or a code.

## 1. The account

Ask one question: is there an AWS account that this repository can use?

**It exists.** Ask what else is in it. A push to `main` will be able to change all of it, so an account with a live system of another project is a poor place for a first try. Go to step 2.

**There is an organisation in AWS Organizations.** The person makes a member account in the management account: AWS accounts, **Add an AWS account**, **Create an AWS account**. It needs a name and an email address that no other AWS account has. https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_accounts_create.html

**There is nothing.** The person signs up. AWS has two ways, and compares them at https://docs.aws.amazon.com/accounts/latest/reference/sign-up-for-aws.html:

| Way | Choose it when |
|---|---|
| Advanced | The person wants to choose the region, or the account must join an organisation. The rest of this skill is written for it |
| New | The person wants to sign in with a login that they have, and AWS chooses the region and manages the organisation |

- The steps of the advanced way, and what to have ready (an email address, a phone, a card), are at https://docs.aws.amazon.com/accounts/latest/reference/getting-started.html. The start of the account can take up to 24 hours.
- The person chooses a plan. The free plan has no charge, and the account closes after six months or when its credits are used, whichever is first. With the paid plan, use above the credits is charged. https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html
- The person turns on multi-factor authentication for the root user, and makes no access key for it. https://docs.aws.amazon.com/IAM/latest/UserGuide/root-user-best-practices.html

## 2. The sign-in of this machine

First look: `aws --version`, and `aws configure list-profiles`. Never print a file of `~/.aws`. The setup needs a person with administrator access.

| The account has | The person runs, in a terminal | In `repositories.toml` |
|---|---|---|
| IAM Identity Center | `aws configure sso`. It asks for a session name, the start URL, the region of Identity Center, then the account, the role and a profile name. https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sso.html | `aws_profile` and `aws_sso_session` |
| Only a console user | `aws login --profile <name>`, with AWS CLI 2.32.0 or later. An IAM user needs the policy `SignInLocalDevelopmentAccess`. https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sign-in.html | `aws_profile` |

Identity Center gives each person a user of their own and short sessions. To turn it on makes the account the management account of a new organisation, and that ends the free plan and its credits at once. So ask before you advise it to a person on the free plan. https://docs.aws.amazon.com/singlesignon/latest/userguide/enable-identity-center.html

## 3. The facts

Ask for the region, and use the one nearest to the people who use the system when there is no other wish. Write these lines in the table `[supervisor]` of `repositories.toml`:

```toml
aws_account = "<12 digits>"
aws_profile = "<the name of the profile>"
aws_region = "<such as eu-west-2>"
# Only with IAM Identity Center.
aws_sso_session = "<the session name>"
```

Then install the packages that `package.json` names, which are those of the CDK too, and commit `package.json` and `package-lock.json`. The deploy installs what the lock file has.

```bash
bin/in supervisor npm install
bin/cdk synth --quiet
```

## 4. A budget alarm

Do this before the first deploy. Read what is there: `aws budgets describe-budgets --account-id <aws_account> --profile <aws_profile>`. A shared account can have one already, and then this step is done.

Ask for the limit of a month in US dollars and the address for the mail. Show the command, and wait for the yes. The address goes in the command and in no file of git.

```bash
aws budgets create-budget --profile <aws_profile> --account-id <aws_account> \
  --budget '{"BudgetName":"monthly","BudgetLimit":{"Amount":"<dollars>","Unit":"USD"},"BudgetType":"COST","TimeUnit":"MONTHLY"}' \
  --notifications-with-subscribers '[{"Notification":{"NotificationType":"ACTUAL","ComparisonOperator":"GREATER_THAN","Threshold":80,"ThresholdType":"PERCENTAGE"},"Subscribers":[{"SubscriptionType":"EMAIL","Address":"<address>"}]},{"Notification":{"NotificationType":"FORECASTED","ComparisonOperator":"GREATER_THAN","Threshold":100,"ThresholdType":"PERCENTAGE"},"Subscribers":[{"SubscriptionType":"EMAIL","Address":"<address>"}]}]'
```

A budget sends a mail and stops nothing. AWS updates its figures up to three times a day, so a cost can be hours old before the mail. https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html

## 5. The provider, the bootstrap, the roles and the variable

```bash
bin/aws-setup --dry-run
```

It reads, and prints each write in its place. Give the person the whole output, and say in your own words what the line `CloudFormation deploys with:` means: with `AdministratorAccess`, a push to `main` can change everything in the account. After the yes:

```bash
bin/aws-setup
```

With the part `cloud-workers`, ask whether its workers read this repository's stacks and logs. If so, give both commands the option `--cloud-workers`.

An account of this repository alone can have a smaller execution role, by `cdk bootstrap --cloudformation-execution-policies <policy arns>`. Then each kind of resource that a stack uses must be in those policies. https://docs.aws.amazon.com/cdk/v2/guide/bootstrapping-customizing.html

**After an update of the kit**, run `bin/aws-setup --dry-run` once more. A role keeps its old trust until `bin/aws-setup` runs again: each deploy goes on, and nothing says that other workflows of `main` can take the role too. With a browser alone, compare the trust of the role in the console with `infra/iam/trust-deploy.json`, as `AWS_ACCOUNT.md` says under "Another name for a workflow".

Last, fill in `AWS_ACCOUNT.md`, commit it with `repositories.toml`, and go on with the skill `aws-stack` to deploy the example.

A stage with an account of its own: `AWS_PROFILE=<profile> DEPLOY_STAGE=ci bin/aws-setup` takes `aws_account_ci` and writes the variable `AWS_DEPLOY_ROLE_ARN_CI`. The variable of prod stays as it is.

| It stops with | Do this |
|---|---|
| `is not signed in` | The person runs the command that it prints |
| `the role ... belongs to` | Another repository gives the same name. Ask the person who owns it. Do not delete it |
| `has a qualifier of its own` | The owner of the account changed the bootstrap. Ask them for the names of its roles |

## Leave the account

This deletes the stacks and the data in them. Say which data that is, from `AWS_ACCOUNT.md`, and ask whether a copy is needed.

1. Run `bin/aws-remove --dry-run`. Give the person the whole output. When it names the role `<project>-operation`, run `bin/operation-setup --remove` after the yes, because `bin/aws-remove` stops until that role is gone.
2. After the yes, run `bin/aws-remove --confirm {{github}}`. It takes the repository variables, then the stacks with the tag of this repository in each region, then the parameters `/<project>/<stage>/last-good` of the part `deploy`, then the two roles.
   It stops before its first write when a stack has a bucket that holds files, and gives the command that empties each one. Say what is in the bucket, and run that command after a yes of its own.
3. Give the person each line that starts with `kept`. A bucket or a table that a stack keeps by its own setting still costs money until the person deletes it.
4. The provider and the bootstrap stay, because other projects can use them. So do the files that the CDK uploaded. `cdk gc` finds uploaded files that no stack uses: https://docs.aws.amazon.com/cdk/v2/guide/ref-cli-cmd-gc.html
5. When the access came from the skill `onboard`, its stack has the deploy role and perhaps the bootstrap. Remove it last, by "Take the access away" of that skill.
6. When the account was for this repository alone, the person can close it. AWS keeps it for 90 days, in which it can be opened again. https://docs.aws.amazon.com/accounts/latest/reference/manage-acct-closing.html
7. Take the `aws_` lines out of `repositories.toml` and remove the part.
