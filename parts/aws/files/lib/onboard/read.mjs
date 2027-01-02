// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What the parts of this repository need, whether each need is met, and the one next step. Each test is a read of GitHub by
// REST or of a file, so that it works in a cloud session too, which has no sign-in to AWS.

import { createHash } from "node:crypto";
import { accessProblems, bootstrapOf, ownForm, parametersOf, publicationProblem, quickCreateLink, roleArn, ROLE_VARIABLE, SITE_REGION, stackName, subjectOf, TEMPLATE_PATH, uploadPage } from "./access.mjs";

const KINDS = { Accounts: "account", Secrets: "secret", Tools: "tool", "Steps of a person": "person" };

// The needs of the parts under "Added here" of .agentic-lib/PARTS.md: [{ part, kind, text }].
export function needsIn(catalogue) {
  const added = catalogue.split(/^## /m).find((section) => section.startsWith("Added here")) ?? "";
  return added.split(/^### /m).slice(1).flatMap((section) => {
    const part = section.split("\n")[0].trim();
    return [...section.matchAll(/^- \*\*([^*]+):\*\* (.*)$/gm)].flatMap(([, label, text]) =>
      KINDS[label] ? text.replace(/\.$/, "").split("; ").map((one) => ({ part, kind: KINDS[label], text: one })) : [],
    );
  });
}

const CDK = ["aws-cdk", "aws-cdk-lib", "constructs"];
const MET = "met";
const OPEN = "open";
const UNREAD = "not read";

const hasFacts = ({ aws_account: account, aws_region: region }) => /^\d{12}$/.test(account ?? "") && /^[a-z]{2}(-[a-z]+)+-\d$/.test(region ?? "");

const CREATE = "Tick the line that says that the template makes IAM resources with names, and choose **Create stack**.";

// What readSite says more about.
// What the steps of the person open or start on GitHub, and what a deploy of main reads first.
const ON_MAIN = [TEMPLATE_PATH, ".github/workflows/deploy.yml", "repositories.toml"];
// The id that git gives a file.
const blobOf = (bytes) => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

const SITE_ROWS = /site-setup|mail about the cost|billing alerts|paid plan|tools of the part/;

const page = (github, path) => `https://github.com/${github}/${path}`;
const list = (lines) => lines.map((line, index) => `${index + 1}. ${line}`).join("\n");

// `gh` reads a path of GitHub's REST: { value }, { absent: true } or { refused: "<why>" }. `facts` is the table
// [supervisor] of repositories.toml, `own` gives the bytes of a file here, and `choose` holds the options: { provider, bootstrap,
// siteBootstrap, addSite }.
export function readAccess({ gh, get, own: fileHere, facts, project, catalogue, packages, template, published, choose = {} }) {
  const needs = needsIn(catalogue);
  const parts = new Set(needs.map(({ part }) => part));
  const rows = [];
  const steps = [];
  const add = (state, part, text, step) => {
    rows.push({ state, part, text });
    if (state === OPEN && step) steps.push(step);
  };

  const github = facts.github ?? "";
  const found = github.startsWith("local/") || !github ? { absent: true } : gh(`repos/${github}`);
  if (!found.value) {
    add(OPEN, "github", `the repository ${github || "(no name)"}: ${found.refused ?? "GitHub does not have it"}`, `Put the repository on GitHub, and write its owner and name in \`github\` of repositories.toml. For a private one, this sign-in must be able to read it.`);
    return { rows, step: steps[0] };
  }
  const repository = found.value;
  add(MET, "github", `the repository ${github}`);
  const isAdmin = repository.permissions?.admin;
  const admin = "the admin role on the repository";
  if (isAdmin) add(MET, "github", admin);
  else add(UNREAD, "github", `${admin}: this sign-in does not have it. The person has it when ${page(github, "settings")} opens`);

  if (choose.addSite) {
    if (!parts.has("site") || !hasFacts(facts)) throw new Error("--add-site needs the part site, and aws_account and aws_region in repositories.toml");
    return { rows, step: addSiteStep() };
  }
  const isCurrent = !parts.has("aws") || readAws();
  if (parts.has("site")) readSite(isCurrent);

  for (const { part, kind, text } of needs) {
    if (kind === "secret") readSecret(part, text);
    // The rows above say more about these.
    else if (part !== "aws" && !(part === "site" && SITE_ROWS.test(text))) add(UNREAD, part, `${text}. Ask the person, or look with the skill of the part`);
  }
  return { rows, step: steps[0] };

  function readSecret(part, text) {
    const name = text.match(/^`?([A-Z][A-Z0-9_]*)/)?.[1];
    const answer = gh(`repos/${github}/actions/secrets/${name}`);
    if (answer.value) add(MET, part, text);
    else if (answer.absent) add(OPEN, part, text, `For the part ${part}, make the secret ${name} at ${page(github, "settings/secrets/actions/new")}. It is ${text.replace(/^`?\w+`?: /, "")}. Type the value there, and never in this chat.`);
    else add(UNREAD, part, `${text}. The person sees its name at ${page(github, "settings/secrets/actions")}`);
  }

  function readMain() {
    const onMain = ON_MAIN.map((path) => ({ path, answer: gh(`repos/${github}/contents/${path}?ref=main`) }));
    const text = `${ON_MAIN.join(", ")} on main of GitHub, as they are here`;
    const behind = onMain.filter(({ path, answer }) => !answer.refused && answer.value?.sha !== blobOf(fileHere(path))).map(({ path }) => path);
    if (behind.length) add(OPEN, "aws", `${text}: not ${behind.join(", ")}`, `This step is the session's own: bring ${behind.join(", ")} to main of GitHub. The next steps open and start what main has.`);
    else if (onMain.some(({ answer }) => answer.refused)) add(UNREAD, "aws", text);
    else add(MET, "aws", text);
  }

  // Says whether the last deploy can speak for the access of today. A variable that was read and is gone or has another value
  // means that the deploy used an access that is not the one of this repository now.
  function readAws() {
    const { aws_account: account, aws_region: region } = facts;
    const isReady = hasFacts(facts);
    const which = parts.has("site") ? `\`${SITE_REGION}\`. The site's stack is there in each case, and its files are served from each place of CloudFront, so one region needs one stack. Take another region only when data must stay there: that takes a second stack` : "the region nearest to the people who use the system, such as eu-west-2";
    add(isReady ? MET : OPEN, "aws", "aws_account and aws_region in repositories.toml", `Ask the person for two facts, and write them in the table [supervisor] of repositories.toml: \`aws_account\`, the 12 digits at the top right of https://console.aws.amazon.com/, and \`aws_region\`: ${which}. With no account, the skill aws-account says how to get one.`);
    const missing = CDK.filter((name) => !packages[`node_modules/${name}`]);
    add(missing.length ? OPEN : MET, "aws", "the packages of the CDK in package-lock.json", "This step is the session's own: `npm install`, then bring package.json and package-lock.json to main.");
    readMain();

    const runs = gh(`repos/${github}/actions/workflows/deploy.yml/runs?branch=main&per_page=1`);
    const [run] = runs.value?.workflow_runs ?? [];
    const variable = gh(`repos/${github}/actions/variables/${ROLE_VARIABLE}`);
    const wanted = isReady && roleArn({ account, project });
    const name = `the role ${project}-deploy in AWS, and the variable ${ROLE_VARIABLE}`;
    const isRight = variable.value && variable.value.value === wanted;
    const isCurrent = Boolean(isRight || variable.refused);
    const isLive = isCurrent && run?.conclusion === "success";
    // The deploy job is skipped until the variable is there. A run that started says that it is.
    const started = run && run.conclusion !== "skipped";
    if (isLive) add(MET, "aws", name);
    else if (isRight) {
      add(MET, "aws", `the variable ${ROLE_VARIABLE}`);
      add(UNREAD, "aws", `the role ${project}-deploy in AWS. The first deploy shows whether it is there. The person sees it at https://console.aws.amazon.com/iam/home#/roles/details/${project}-deploy`);
    }
    else if (!isReady) add(OPEN, "aws", name);
    else if (variable.value) add(OPEN, "aws", `${name}: its value is another one`, `Correct the variable ${ROLE_VARIABLE} at ${page(github, "settings/variables/actions")}. Its value is ${wanted}`);
    else if (variable.refused && started) add(UNREAD, "aws", `${name}. The person sees it at ${page(github, "settings/variables/actions")}`);
    else {
      const unseen = variable.refused ? `. It cannot be read here. The person sees it at ${page(github, "settings/variables/actions")}` : "";
      add(OPEN, "aws", name + unseen, accessStep({ account, region, wanted }));
    }

    const deploys = page(github, "actions/workflows/deploy.yml");
    const deployed = "a deploy of main that answers";
    if (isLive) add(MET, "aws", deployed);
    else if (runs.refused) add(UNREAD, "aws", `${deployed}. The person sees it at ${deploys}`);
    else if (run && run.status !== "completed") add(OPEN, "aws", deployed, `Wait for the deploy to end: ${run.html_url}`);
    else if (started && run.conclusion !== "success") add(OPEN, "aws", deployed, `The last deploy ended with ${run.conclusion}. Read it, and correct the cause: ${run.html_url}\n"Not authorized to perform sts:AssumeRoleWithWebIdentity" means that the role trusts another subject than GitHub gives, or another number than ${repository.id}, or that the job is in another workflow file than AWS_ACCOUNT.md names. The run says which one in its step for OIDC, or GitHub at \`gh api repos/${github}/actions/oidc/customization/sub\`.${parts.has("site") ? `\nA role or a bootstrap of ${SITE_REGION} that is refused or not there means that the access is older than the part site. Then run \`bin/onboard --add-site\`.` : ""}`);
    else add(OPEN, "aws", deployed, `The person starts the first deploy at ${deploys}: **Run workflow**, on main.`);
    return isCurrent;
  }

  // The stack of the site is in one region, so a repository whose aws_region is another one needs the bootstrap of both.
  function needsSecond(region) {
    return parts.has("site") && region !== SITE_REGION && choose.siteBootstrap !== "there";
  }

  function facing(region) {
    const answer = gh(`repos/${github}/actions/oidc/customization/sub`).value;
    const oidc = answer?.sub_claim_prefix;
    return { oidc, form: ownForm(answer), own: { project, repository: repository.full_name, repositoryId: String(repository.id), subject: subjectOf(repository, oidc) }, unpublished: publicationProblem(published, get), region };
  }

  // The line that opens one stack in the console, filled in, or the way by hand.
  function openStack({ parameters, region, unpublished }) {
    const { aws_account: account } = facts;
    const problems = accessProblems(template, parameters, { account, region, project, repository: repository.full_name, repositoryId: String(repository.id) });
    if (problems.length) throw new Error(`no link is given: ${problems.join("; ")}`);
    const link = quickCreateLink({ region, project, templateUrl: published.templateUrl, parameters });
    const fill = Object.entries(parameters).map(([key, value]) => `   - ${key}: ${value}`).join("\n");
    return unpublished
      ? `Download the template: open ${page(github, `blob/main/${TEMPLATE_PATH}`)} and choose **Download raw file**. Then open ${uploadPage(region)}, sign in to the account ${account}, and choose **Upload a template file**. (There is no link that is filled in, because ${unpublished}.) AWS keeps the file in a bucket that CloudFormation makes for uploaded templates, and that bucket stays when the stack goes. The stack name is ${stackName(project)}, and the parameters are:\n${fill}`
      : `Open this link, and sign in to the account ${account}:\n   ${link}`;
  }

  function second({ own, unpublished }) {
    return `${openStack({ parameters: bootstrapOf(own), region: SITE_REGION, unpublished })}\n   ${CREATE} It makes the bootstrap of ${SITE_REGION}, where the site's stack is.`;
  }

  // For an access stack that was made before the part site came.
  function addSiteStep() {
    const { aws_region: region } = facts;
    const { own, unpublished } = facing(region);
    const source = unpublished ? `**Upload a template file** with ${page(github, `blob/main/${TEMPLATE_PATH}`)}` : `**Amazon S3 URL** ${published.templateUrl}`;
    return [
      "The person gives the access stack the right to the region of the site. When a command line made the access, run `bin/site-setup` instead.",
      list([
        `Open https://${region}.console.aws.amazon.com/cloudformation/home?region=${region}#/stacks, choose ${stackName(project)}, then **Update**, and replace the template by ${source}.`,
        `Set Site to \`yes\`, and RepositoryId to ${repository.id} when it is empty. Leave each other value, tick the line about IAM resources with names, and submit. Wait for UPDATE_COMPLETE.`,
        ...(needsSecond(region) ? [second({ own, unpublished })] : []),
        `Open ${page(github, "actions/workflows/deploy.yml")}, and choose **Run workflow** on main.`,
      ]),
    ].join("\n");
  }

  function readSite(isCurrent) {
    const runs = gh(`repos/${github}/actions/workflows/deploy.yml/runs?branch=main&status=success&per_page=1`);
    const [run] = runs.value?.workflow_runs ?? [];
    const isLive = isCurrent && run && gh(`repos/${github}/contents/infra/stacks/site.mjs?ref=${run.head_sha}`).value;
    const ready = `the bootstrap of ${SITE_REGION}, and the right of the role to it`;
    if (isLive) add(MET, "site", ready);
    else add(UNREAD, "site", `${ready}. The link of the access makes both. When the access is older than the part site, run \`bin/onboard --add-site\``);
    add(UNREAD, "site", "the paid plan of AWS. The person sees the plan at https://console.aws.amazon.com/costmanagement/, and changes it at https://console.aws.amazon.com/billing/home?#/freetier/upgrade: **Upgrade account**");
    if (!isLive) add(UNREAD, "site", "that AWS lets this account use CloudFront. It refuses some new accounts with \"Your account must be verified\". The deploy says so, and the person then opens a case under Account and billing at https://console.aws.amazon.com/support/home, which costs nothing");
    add(UNREAD, "site", "the mail about the cost. BudgetMail of the access stack sends one for the whole account, after the person confirms the address by the link that AWS mails. The link works for 12 hours, and for a person who is signed in to the account");
    const topic = hasFacts(facts) ? `arn:aws:sns:${SITE_REGION}:${facts.aws_account}:${project}-site-cost` : `the one that ends with ${project}-site-cost`;
    add(UNREAD, "site", `the mail of the alarm of the site, after its first deploy. At https://console.aws.amazon.com/sns/home?region=${SITE_REGION}: **Subscriptions**, **Create subscription**, topic ${topic}, protocol Email. Then confirm the mail`);
    add(UNREAD, "site", "the billing alerts, without which that alarm gets no figures. At https://console.aws.amazon.com/costmanagement/: **Billing Preferences**, **Alert preferences**, **Edit**, **Receive CloudWatch Billing Alerts**, **Save preferences**");
  }

  function accessStep({ account, region, wanted }) {
    const site = parts.has("site");
    const { oidc, form, own, unpublished } = facing(region);
    if (form) return `GitHub signs the jobs of this repository with a subject of its own form (${form.join(", ") || "that of the organisation"}), which the role does not trust. Ask the person whether another system trusts that form. When none does, set GitHub's own: \`gh api -X PUT repos/${github}/actions/oidc/customization/sub -F use_default=true\`. Else this repository cannot use the role as it is made here.`;
    const parameters = parametersOf({ ...own, site, provider: choose.provider, bootstrap: choose.bootstrap });
    const open = openStack({ parameters, region, unpublished });
    return [
      "The person makes the access to AWS in a browser. It takes about five minutes.",
      list([
        `Look at what the account has. When https://console.aws.amazon.com/iam/home#/identity_providers lists token.actions.githubusercontent.com, GitHubProvider is \`there\`. Open it then: its **Audiences** must have sts.amazonaws.com, or AWS refuses each deploy. When they do not, its owner adds it by **Actions**, **Add audience**. When the stacks of ${region} have CDKToolkit, CdkBootstrap is \`there\`.${site && region !== SITE_REGION ? ` When those of ${SITE_REGION} have it, run this program again with \`--site-bootstrap there\`.` : ""} In all other cases both are \`make\`. A stack there that ends with -access and is not ${stackName(project)} belongs to another repository, and has the one bootstrap of the region for itself: then choose another region or another account.`,
        open,
        "For a mail when the cost of a month reaches 80 percent of a limit, type an address in BudgetMail and the US dollars in BudgetLimit. AWS then mails a link to confirm the address. It works for 12 hours, and for a person who is signed in to the account.",
        `${CREATE} Wait for CREATE_COMPLETE.`,
        ...(needsSecond(region) ? [second({ own, unpublished })] : []),
        `Open ${page(github, "settings/variables/actions/new")}. Name: ${ROLE_VARIABLE}. Value: ${wanted}`,
        `Open ${page(github, "actions/workflows/deploy.yml")}, and choose **Run workflow** on main.`,
      ]),
      ...(oidc ? [] : ["The subject was made from the ids that GitHub gives for the repository, because this session cannot read GitHub's own answer. The first deploy proves it."]),
    ].join("\n");
  }
}

export function textOf({ rows, step }) {
  const lines = rows.map(({ state, part, text }) => `${state.padEnd(8)}  ${part}: ${text}`);
  const unread = rows.some(({ state }) => state === UNREAD);
  const next = step ?? (unread ? "Nothing that can be read here is open. Ask the person about each line that was not read." : "Nothing is open.");
  return `${lines.join("\n")}\n\n${step ? "The one next step:\n" : ""}${next}`;
}
