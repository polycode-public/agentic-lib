---
name: onboard
description: Take a person from a new repository to a first live deploy, with a browser alone. Lists what the chosen parts need (accounts, secrets, steps of a person), tests each access, and gives the one next step, such as the link that makes the access to AWS. Safe to stop and to run again in another session, also in the cloud. Invoke for "/onboard", "connect AWS", "I have no command line", "what do you need from me", after a part was added, or when a deploy is skipped because the variable AWS_DEPLOY_ROLE_ARN is not there.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026-2027 Polycode Limited -->

# onboard

```bash
bin/onboard
```

It prints one line for each need, then the one next step. It reads GitHub and files, so it works with no sign-in to AWS. It keeps no state: run it again after each step, in this session or in another one.

| A line starts with | It means |
|---|---|
| `met` | The access was read, and it is right |
| `open` | It was read, and it is not there yet |
| `not read` | This session cannot read it. The line says where the person sees it. Never take it for met or for open |

Give the person **one step at a time**, with each address in full, and wait until they say that it is done. Then run the program again. When a step is the session's own, do it.

- A page of AWS or of GitHub is the person's, because it needs their sign-in. Never ask for a password, a key, a code or the value of a secret.
- In a cloud session GitHub does not show the variables, the secrets and the OIDC subject. The proof is then the deploy that ran.

## The access to AWS

The step gives a link that opens the AWS console with a stack filled in. Before you give it, say these three things:

1. **What it makes:** a role that only `main` of this repository can take, GitHub's identity provider, the bootstrap of the CDK, and a budget alarm when they type an address. It makes no key.
2. **What it allows:** a push to `main` can then change everything in the account, because the bootstrap deploys with `AdministratorAccess`. So an account with a live system of another project is a poor place for a first try.
3. **What it costs:** the stack itself, nothing. The files of the deploys cost cents in a month.

The program reads the template at the public address and compares its hash with `lib/onboard/published.json`. When they differ, or there is no address, it gives the other way: the person uploads `lib/onboard/template.json` of this repository in the console.

After the first look at the account, choose the options and run the program again:

| The account has | Option |
|---|---|
| The identity provider `token.actions.githubusercontent.com` | `--provider there` |
| The stack `CDKToolkit` in the region of `aws_region` | `--bootstrap there` |
| The stack `CDKToolkit` in `us-east-1`, with the part `site` and another `aws_region` | `--site-bootstrap there` |

| The stack ends with | Do this |
|---|---|
| `already exists` for the provider, or a name with `cdk-hnb659fds` | Delete the stack that failed, and use the option of the table above |
| `CREATE_COMPLETE`, and the deploy says `Incorrect token audience` | The provider that was `there` has no audience `sts.amazonaws.com`. Its owner adds it in IAM, **Identity providers**, **Audiences**, **Actions**, **Add audience** |
| `already exists` for `<project>-deploy` | Another repository has a folder of that name, or `bin/aws-setup` made the role. Ask the person. Do not delete it |

## With the part site

The stack of the site is in `us-east-1` in each repository. So the fewest steps come from `aws_region = "us-east-1"`: one stack prepares all. The files are served from each place of CloudFront, so a visitor sees no difference. Ask the person one question first: must data of this system stay in another region? Only then take that region. The step then has a second link, which makes the bootstrap of `us-east-1` and nothing else.

`bin/onboard --add-site` gives the step for an access stack that is older than the part `site`. Use it too when a deploy says that a role or the bootstrap of `us-east-1` is refused or not there.

The lines of `site` also name the paid plan, the mail about the cost and the billing alerts, each with its page. No read of GitHub shows them, so ask the person about each one.

## Take the access away

Each of these deletes something, so each waits for the person's yes.

1. Delete the other stacks of this repository first, because the access stack holds the role that deletes them. `AWS_ACCOUNT.md` lists them. In the console: CloudFormation, the stack, **Delete**.
2. With the part `deploy`, delete each parameter `/<project>/<stage>/last-good`. In the console: Systems Manager, **Parameter Store**. On a command line, `bin/aws-remove` deletes them with the stacks.
3. In S3, open the bucket `cdk-hnb659fds-assets-<account>-<region>` and choose **Empty**. AWS does not delete a bucket that has files. Leave this out when `CdkBootstrap` was `there`.
4. Delete the stack `<project>-access`, and the one of that name in `us-east-1` when there are two: empty its bucket first too. It takes all that it made but the identity provider. A bootstrap that was `there` stays.
5. The identity provider stays, because a repository that came later can use it. It costs nothing. IAM, **Roles**, shows each role that trusts `token.actions.githubusercontent.com`. When there is none, delete it in IAM, **Identity providers**.
6. When the person uploaded the template, CloudFormation made a bucket for it in that region, and no stack deletes it. It has each template that somebody uploaded in the region. In S3, empty it and delete it when no other project uses it.
7. Delete the variable `AWS_DEPLOY_ROLE_ARN` in the settings of the repository.
