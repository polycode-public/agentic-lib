# The AWS account of this repository

This file is the record of the account. It is yours: the kit laid it once. The skill `aws-account` says how to set up the account and how to leave it. The skill `aws-stack` says how to add, deploy and prove a stack.

| Fact | Value |
|---|---|
| Account | `aws_account` of `repositories.toml` |
| Region | `aws_region` of `repositories.toml` |
| Sign-in | `aws_profile`, and `aws_sso_session` when the account uses IAM Identity Center |
| Budget, and who gets its mail | |
| Setup done on | |

Put no address of a person and no key here, because git keeps each version.

## Stacks

Each name starts with `<project>`: the name of the folder, with `-` for each character that AWS does not take. Each resource has the tags `project` and `repository`.

| Stack | What it is | What it stores, and for how long |
|---|---|---|
| `<project>-hello` | The example: one Lambda function behind an HTTP API | Logs, 14 days |

## Roles

Both trust GitHub's OIDC provider for `main` of this repository alone. `bin/aws-setup` makes them from `infra/iam/`.

| Role | May | Used by | Repository variable |
|---|---|---|---|
| `<project>-deploy` | take the roles of the CDK bootstrap in the region, take the roles `<project>-*-publish` of its stacks, and read and write the parameters `/<project>/*/last-good` | `deploy.yml` | `AWS_DEPLOY_ROLE_ARN` |
| `<project>-cloud-worker`, an option | read the stacks and logs of this repository | `cloud-credentials.yml` | `AWS_CLOUD_WORKER_ROLE_ARN` |

**What a push to `main` can do.** The bootstrap's roles hand each deploy to CloudFormation, which works with the bootstrap's execution role. By default that role has `AdministratorAccess` (https://docs.aws.amazon.com/cdk/v2/guide/bootstrapping-customizing.html). So a push to `main` can change everything in the account, also what other projects have there. Protect `main`, and give what must be safe an account of its own. `bin/aws-setup --dry-run` prints the policies that the role has now.
