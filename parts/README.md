<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# The parts

`npm run catalogue` writes this file from `parts/*/part.toml`. Do not change it by hand: `npm test` fails when it is behind. `src/README.md` describes the keys.

A part is one capability that a repository adds with `agentic-lib add <part>` and takes away with `agentic-lib remove <part>`.

## accessibility

Pages that people with disabilities can use: checks to WCAG 2.2 AA on each pull request, the checks that only a person can do, and a statement of both.

- **Suits an intent with:** a page that a person uses; a service for the public or for a public body; a form or a sign-in.
- **Adds the parts:** `behaviour`.
- **Skills:** `/accessibility`.
- **Tools:** the Chromium of Playwright, which the part behaviour also needs; the npm package @axe-core/playwright: npm install, then commit package-lock.json.
- **Cost:** None for a month in a public repository. A private repository uses its GitHub Actions minutes, a few seconds for each page.
- **Steps of a person:** do the checks of behaviour/accessibility/by-hand.js, and write each result there; give the contact for a problem in behaviour/accessibility/settings.js.
- **Proof:** A page with one seeded fault of each kind fails with the element and what a person loses, and the example page passes.

## aws

Stacks on AWS in JavaScript CDK, deployed from main with no key. Each deploy asks each stack whether it answers.

- **Suits an intent with:** an API or a function that runs on the internet; data that a server keeps; a form that sends what a person types; work that starts on a schedule or an event with no computer of a person; a system that must cost nothing while nobody uses it.
- **Skills:** `/aws-account`, `/aws-stack`, `/onboard`.
- **Accounts:** an AWS account, and a person who is an administrator of it.
- **Tools:** a browser is enough for the setup, by the skill onboard; for the setup from a command line: the AWS CLI 2, 2.32.0 or later for a sign-in with no IAM Identity Center, gh with write access to the repository, and jq; the npm packages of the CDK: npm install, then commit package-lock.json.
- **Cost:** About 0 USD a month for the example, because AWS charges it for each request. What you add has a cost of its own.
- **Steps of a person:** sign in to AWS; make the access stack from a link, or say yes to each write that sets up the account; choose the limit of the budget alarm and the address for its mail.
- **Proof:** A push to main deploys the example, the last step of the run says that its address answers, and bin/aws-remove leaves nothing of the repository in the account.

## behaviour

Tests in a browser that follow a person through the pages, on the laptop, in CI and on the live site.

- **Suits an intent with:** a page that a person uses; a form or a sign-in.
- **Skills:** `/behaviour-tests`.
- **Tools:** the Chromium of Playwright, about 500 MB; the npm package of Playwright: npm install, then commit package-lock.json.
- **Cost:** None for a month in a public repository. A private repository uses its GitHub Actions minutes.
- **Proof:** The same journey passes against the local server and against a live address, and its screenshots show each step.

## board-page

The board as a page on a private GitHub Pages site, renewed by each push to main.

- **Suits an intent with:** a team that reads the board; a board that a phone shows.
- **Skills:** `/board-page`.
- **Accounts:** GitHub Enterprise Cloud, because only its organisations can make a Pages site private.
- **Tools:** gh, signed in with write access to the repository.
- **Cost:** None for a month on its own. Each renewal uses about one minute of GitHub Actions.
- **Steps of a person:** say yes to GitHub Pages, and set the variable BOARD_PAGE; look at the site one time from a browser that is signed out.
- **Proof:** The site shows the board to a person who is signed in, and a browser that is signed out gets the sign-in page of GitHub.

## cloud-workers

Claude Code cloud sessions build the tasks of the board, each on a private copy of the repository.

- **Suits an intent with:** many tasks at the same time; work that goes on while the laptop sleeps; tests that are too heavy for one computer.
- **Skills:** `/collab-loop`, `/document-check`, `/new-cloud-session`.
- **Accounts:** claude.ai with Claude Code cloud sessions; a GitHub organisation or user that can hold private repositories.
- **Tools:** gh, git, jq and the claude CLI, on the laptop; the part tick, for a start from a session in the cloud.
- **Cost:** None for a month on its own. The sessions count in the usage of the Claude plan, and a worker that waits uses nothing.
- **Steps of a person:** make the cloud environment on claude.ai/code one time; give the Claude GitHub App access to each work repository; start each session in a terminal or from a link. A start by a push needs neither: the part tick has its steps.
- **Proof:** A worker takes its queue by itself, and its branch claude/<codename>-<task> lands.

## deploy

Each deploy is checked by a journey on the live address, and the last good version serves again by itself when the journey fails.

- **Suits an intent with:** a system that people use while it changes; more than one change in a day to a live system; a change that must be seen live before it is merged.
- **Adds the parts:** `aws`, `behaviour`.
- **Skills:** `/deploy`.
- **Tools:** the tools of the parts aws and behaviour.
- **Cost:** None for a month on its own: the one SSM parameter of each stage has no charge. Each stack of a branch costs what the same stack of prod costs, for a day at most unless you change the limit.
- **Steps of a person:** run bin/aws-setup again after this part is added, because the deploy role gets a permission; say what the smoke journey must prove; before DEPLOY_FILM is on, look at each film that a deploy will publish.
- **Proof:** A change that breaks the live address ends its run red, and the run names the earlier version that serves again.

## design

A page with a design of its own: a direction first, then the components, a review of its screenshots by page, and accessibility last.

- **Suits an intent with:** a page that a person uses; a site that must not look like every other one; a look that changes.
- **Adds the parts:** `behaviour`, `accessibility`.
- **Skills:** `/design`, `/frontend-design`, `/ui-ux-pro-max`, `/visual-review`.
- **Tools:** the Chromium of Playwright, which the part behaviour also needs; Python 3, for the search of the skill ui-ux-pro-max.
- **Cost:** None for a month on its own. Each review reads at least four pictures for each step, which counts in the usage of the Claude plan.
- **Proof:** `node scripts/visual-review.mjs` lists each page at a phone's and a laptop's width, light and dark, and the review of them names a seeded fault.

## engine

Issues and INTENT.md become draft pull requests in GitHub Actions, by one `claude -p` run for each trigger.

- **Suits an intent with:** a library, a command or a small page in Node.js that one run can build from one issue; a wish that work goes on with no session open.
- **Accounts:** an Anthropic API account, or an AWS account with Amazon Bedrock and a role for GitHub OIDC.
- **Secrets:** `ANTHROPIC_API_KEY`: the key of the Anthropic API; `AWS_OIDC_ROLE`: the ARN of the role, in place of the key, with the variables CLAUDE_CODE_USE_BEDROCK and ANTHROPIC_MODEL.
- **Tools:** the npm packages of package.json: npm install, then commit package-lock.json.
- **Cost:** About 3 to 7 USD a month for the daily pass, and 0.10 to 0.24 USD for each delivery, with Claude Haiku 4.5.
- **Steps of a person:** make the secret in the settings of the repository; in the settings of GitHub Actions, let workflows create pull requests; review and merge each draft pull request.
- **Proof:** An issue with the label `ready` becomes a draft pull request whose text has `fixes #N`.

## estate

Give a repository its supervisor, or a supervisor its next repository, from the template with one yes, and keep the checkouts current.

- **Suits an intent with:** one board for several repositories; more than one repository that work must keep current; a second product beside the first.
- **Skills:** `/repo-sync`, `/spawn-repository`.
- **Accounts:** a GitHub account that can make a repository for the owner.
- **Tools:** git, with access to each repository; gh, signed in with that account.
- **Cost:** None.
- **Steps of a person:** say yes one time to the plan of `/spawn-repository`: the direction, the name, the owner and who can see it; copy by hand what the supervisor needs of `private/`, which git ignores; write the table of a repository that exists already in repositories.toml, and one sentence on what it is.
- **Proof:** `/spawn-repository` ends with no line `left:`, and `/repo-sync` gives a line for each table of repositories.toml.

## film

A film of a journey of the behaviour tests, with a pointer, headlines, captions, chapters, a transcript and stills, from one command. Or a film of a screen that a Mac records, cut by an edit list, with a clock of the real time.

- **Suits an intent with:** a page that a person must learn to use; a product that a film explains or sells; a site whose films must stay true after each deploy.
- **Adds the parts:** `behaviour`.
- **Skills:** `/film`.
- **Tools:** ffmpeg with libx264, and its ffprobe: brew install ffmpeg, or sudo apt-get install ffmpeg; the Chromium of Playwright, which the part behaviour also needs; to record a screen: a Mac with macOS 14 or later, and the command line tools of Xcode: xcode-select --install.
- **Cost:** None for a month in a public repository. A private repository uses its GitHub Actions minutes, about three for each film. A voice has the price of its service.
- **Steps of a person:** look at the stills and the film before you publish it; to record a screen: let the terminal record it, in System Settings > Privacy & Security.
- **Proof:** `bin/film make contact` writes a film of the example page, and `bin/film check` finds no fault in it.

## github-settings

The settings of the GitHub repository in one file, with a plan and an apply, and a keepalive for the schedules.

- **Suits an intent with:** a repository on GitHub that takes pull requests; a check that must pass before a change reaches main; a workflow that runs on a schedule.
- **Skills:** `/github-settings`.
- **Accounts:** a GitHub account with the admin role on the repository.
- **Tools:** gh, signed in with that account.
- **Cost:** None for a month in a public repository. In a private repository the keepalive takes about 5 GitHub Actions minutes.
- **Steps of a person:** say yes to the list that `apply` prints; set the value of each secret and variable that the plan reports as absent.
- **Proof:** `bin/github-settings apply` writes the settings, and a second run of it changes nothing.

## headless

A skill runs in GitHub Actions with nobody there, and a cap for each run, each day and each month holds its cost.

- **Suits an intent with:** a repository whose board must stay ready between the sessions; several repositories that go on by themselves and share one limit of a month.
- **Adds the parts:** `github-settings`.
- **Skills:** `/headless`.
- **Accounts:** an account of the Claude Console, or an AWS account with Amazon Bedrock and the part aws.
- **Secrets:** `ANTHROPIC_API_KEY`: the model. With the role of Amazon Bedrock there is no secret.
- **Cost:** What the person sets, in US dollars: no run starts that can pass the cap of the month. The caps on offer are provisional: 1 for a run, 5 for a day, 50 for a month. The cost is the estimate of Claude Code, and the bill can differ.
- **Steps of a person:** make the key in a workspace of its own with a limit of spend, or run bin/headless-setup for Amazon Bedrock and set a budget in AWS; set can_approve_pull_request_reviews to true in .github/github-settings.jsonc, so that a run can open its draft pull request; choose the three caps and switch it on: bin/headless on; read each draft pull request, and answer its questions.
- **Proof:** `bin/headless look` shows a line for a run with what it cost, and a run that would pass a cap does not start.

## npm

A package on npm from a tag, by GitHub OIDC with provenance and no token, proved before and after the publication.

- **Suits an intent with:** a library or a command that other people install; a tool that npx runs; a package that must show which commit it was built from.
- **Skills:** `/npm-release`.
- **Accounts:** an npm account with two-factor authentication, and an organisation on npm when the scope of the package is not that account; a public repository on GitHub, because npm makes no provenance for a private one.
- **Tools:** Node.js 24 and npm; gh, signed in as an admin of the repository, for the setup.
- **Cost:** None for a month. A public package on npm and GitHub Actions in a public repository are free.
- **Steps of a person:** for a new package, do the steps that `bin/npm-release setup` prints, one time: the environment `npm` of GitHub, a placeholder, the trusted publisher and the end of token access; push the tag of each release.
- **Proof:** The run of the tag vN.N.N installs that version from npm, runs it, and prints the repository, the tag and the commit of its provenance.

## operation

What watches a system after its launch: an alarm or a failed visit opens one issue, which closes when the fault ends, and one command gives the measures of the delivery.

- **Suits an intent with:** a live system that somebody must look after; a fault that the owner must hear of before the users tell; a wish to know how fast and how safely changes go live.
- **Adds the parts:** `aws`, `deploy`, `github-settings`.
- **Skills:** `/operation`.
- **Secrets:** `ANTHROPIC_API_KEY`: an option, for the agent that reads an issue. The watch needs no secret.
- **Cost:** None for a month in a public repository. A private one uses about 8,600 minutes of GitHub Actions at one watch each five minutes, about 40 USD above the free minutes. AWS gives ten alarms free, and takes 0.10 USD for each one more.
- **Steps of a person:** run bin/operation-setup; choose the budget of a day and make the key, before the agent is switched on.
- **Proof:** A function that is stopped opens one issue within minutes, and its start closes that issue.

## relay

A signed, encrypted channel that wakes the coordinator at the moment a cloud worker reports.

- **Suits an intent with:** cloud workers whose results must land in seconds and not at the next poll; an example of a stack with a WebSocket API, a table and a function on a schedule.
- **Adds the parts:** `aws`, `cloud-workers`.
- **Skills:** `/relay`.
- **Accounts:** the AWS account of the part aws.
- **Tools:** age; jq; ssh-keygen; for the tests, npm packages of the AWS SDK and dynalite: npm install, then commit package-lock.json.
- **Cost:** Under 1 USD a month. The function runs each 9 minutes and at each message, and the table is charged for each request.
- **Steps of a person:** say yes to the first deploy of the stack.
- **Proof:** A worker sends its line, and a listener on the coordinator's machine prints it within seconds.

## secrets

Where a secret may be, a register with an issue before each replacement is due, and a scan of each pull request.

- **Suits an intent with:** a service that gives a key, a token or a password; a deploy, a payment, a mail or a sign-in; a public repository.
- **Skills:** `/key-rotation`, `/secret-scan`.
- **Accounts:** the account of each service that gives a secret.
- **Tools:** gitleaks, for the hooks on the machine; gh, to put a secret in GitHub.
- **Cost:** None. A secret in AWS Secrets Manager is about 0.40 USD a month, and a standard parameter of Parameter Store costs nothing.
- **Steps of a person:** put each value in its place, in a terminal window or on the page of the service; make the checks scan and register of the workflow secret-scan required for main.
- **Proof:** A false key is refused at the commit and on the pull request, and a register with an old date opens one issue that closes when the date is new.

## security

Read the security alerts, rank the findings of every source, and review the code by the kind of product.

- **Suits an intent with:** people who sign in; payments or personal data; an agent that holds credentials; a repository that becomes public.
- **Skills:** `/code-security-review`, `/security-alerts`, `/security-overview`.
- **Accounts:** for a private repository, the paid security features of GitHub when their alerts are wanted.
- **Tools:** gh with read access to the alerts; gitleaks, for the scan of the history.
- **Cost:** None for a month on its own.
- **Steps of a person:** decide on each finding that is accepted and not corrected.
- **Proof:** `/security-alerts` gives a count or "off" for each repository, and git ignores the folder of the findings.

## security-checks

Checks that run by themselves in CI: the workflows, ESLint's security rules, npm audit, licences, personal data and CodeQL.

- **Suits an intent with:** a repository that is public, or becomes public; people who sign in; payments or personal data; packages from npm in what runs; more than one person who changes the code.
- **Skills:** `/security-checks`.
- **Accounts:** a GitHub account.
- **Tools:** Node.js, npm and git.
- **Cost:** None for a month in a public repository. A private repository uses its GitHub Actions minutes, and CodeQL there is a paid feature of GitHub.
- **Steps of a person:** fill the places of SECURITY.md; for a private repository with paid code scanning, set the repository variable CODEQL to on; make the check checks of the workflow security-checks required for main.
- **Proof:** `bin/security-checks` prints one line for each check, and each seeded fault fails it with the place.

## site

A site on the public internet with an API behind the same address: private files, strict headers, a firewall with a limit for each visitor, and an alarm on the cost.

- **Suits an intent with:** a site that anyone on the internet can open; a page with a form or an API of its own; a public address that must not cost more when strangers send many requests.
- **Adds the parts:** `deploy`.
- **Skills:** `/site`.
- **Accounts:** an AWS account on the paid plan, because the flat-rate plans of CloudFront are not for an account on the AWS Free Tier.
- **Tools:** the tools of the part deploy.
- **Cost:** About 0 USD a month on the Free plan of CloudFront: 1 million requests and 100 GB, and no charge above them. With a firewall by use and no plan, about 7 USD a month.
- **Steps of a person:** make the access for us-east-1 from a link with /onboard, or run bin/site-setup; confirm the address that gets the mail about the cost; switch on the billing alerts of the account; buy the domain, when the site gets one.
- **Proof:** The live address passes the scan of its headers, refuses a visitor who sends too many requests, and its bucket refuses a direct request.

## tick

One tick at a time takes a lock, does the commands of the board page and moves the lanes of a set in the cloud.

- **Suits an intent with:** work that goes on with nobody at the computer; a set that a person starts from a phone.
- **Skills:** `/cloud-supervisor`, `/tick`.
- **Accounts:** claude.ai with cloud scheduled tasks, for a tick in the cloud.
- **Tools:** gh and git.
- **Cost:** None for a month on its own. A tick in the cloud counts in the usage of the Claude plan, also each hour with nothing to do. Switched off, it uses nothing.
- **Steps of a person:** put the GitHub logins that may send commands in .agentic-lib/allowed.json; give the Claude GitHub App this repository and the product, in one visit, before /cloud-supervisor makes a call; say one yes in /cloud-supervisor, which makes the two scheduled tasks on claude.ai and switches them on and off; press Commit in GitHub's form to start each set.
- **Proof:** `bin/tick lock` and then `bin/tick unlock` each end with 0, and the branch `tick` is on GitHub.

## youtube

The films on YouTube as files: titles, chapters, captions, playlists and thumbnails, with a plan and an apply. An upload is unlisted until a person publishes it.

- **Suits an intent with:** a film that people must find on YouTube; a site that shows films; films that change with the product.
- **Adds the parts:** `film`, `secrets`.
- **Skills:** `/youtube`.
- **Accounts:** a Google account with a channel on YouTube; a project in Google Cloud, which is free; the AWS account of the secret, or another place that two commands read and write.
- **Secrets:** `YOUTUBE_CREDENTIALS`: the OAuth client and the refresh token, in the place that youtube/channel.json names.
- **Tools:** the AWS CLI 2, for the place of the secret; gh, for the issue of the weekly check.
- **Cost:** None for the API. The secret in AWS Secrets Manager is about 0.40 USD a month.
- **Steps of a person:** choose the channel, make the OAuth client and give the consent, one time; watch each film, and make it public with bin/youtube publish.
- **Proof:** `bin/youtube apply` uploads one film, unlisted, and a second run says that the channel is as the files say.
