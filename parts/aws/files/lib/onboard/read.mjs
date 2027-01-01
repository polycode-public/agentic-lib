// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What the parts of this repository need, whether each need is met, and the one next step. Each test is a read of GitHub by
// REST or of a file, so that it works in a cloud session too, which has no sign-in to AWS.

import { accessProblems, parametersOf, publicationProblem, quickCreateLink, roleArn, ROLE_VARIABLE, stackName, subjectOf, TEMPLATE_PATH, uploadPage } from "./access.mjs";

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

const page = (github, path) => `https://github.com/${github}/${path}`;
const list = (lines) => lines.map((line, index) => `${index + 1}. ${line}`).join("\n");

// `gh` reads a path of GitHub's REST: { value }, { absent: true } or { refused: "<why>" }. `facts` is the table
// [supervisor] of repositories.toml, and `choose` holds the options --provider and --bootstrap.
export function readAccess({ gh, get, facts, project, catalogue, packages, template, published, choose = {} }) {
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

  if (parts.has("aws")) readAws();

  for (const { part, kind, text } of needs) {
    if (kind === "secret") readSecret(part, text);
    // The rows above say more about these.
    else if (part !== "aws") add(UNREAD, part, `${text}. Ask the person, or look with the skill of the part`);
  }
  return { rows, step: steps[0] };

  function readSecret(part, text) {
    const name = text.match(/^`?([A-Z][A-Z0-9_]*)/)?.[1];
    const answer = gh(`repos/${github}/actions/secrets/${name}`);
    if (answer.value) add(MET, part, text);
    else if (answer.absent) add(OPEN, part, text, `For the part ${part}, make the secret ${name} at ${page(github, "settings/secrets/actions/new")}. It is ${text.replace(/^`?\w+`?: /, "")}. Type the value there, and never in this chat.`);
    else add(UNREAD, part, `${text}. The person sees its name at ${page(github, "settings/secrets/actions")}`);
  }

  function readAws() {
    const { aws_account: account, aws_region: region } = facts;
    const hasFacts = /^\d{12}$/.test(account ?? "") && /^[a-z]{2}(-[a-z]+)+-\d$/.test(region ?? "");
    add(hasFacts ? MET : OPEN, "aws", "aws_account and aws_region in repositories.toml", "Ask the person for two facts, and write them in the table [supervisor] of repositories.toml: `aws_account`, the 12 digits at the top right of https://console.aws.amazon.com/, and `aws_region`, the region nearest to the people who use the system, such as eu-west-2. With no account, the skill aws-account says how to get one.");
    const missing = CDK.filter((name) => !packages[`node_modules/${name}`]);
    add(missing.length ? OPEN : MET, "aws", "the packages of the CDK in package-lock.json", "This step is the session's own: `npm install --save-dev aws-cdk@2 aws-cdk-lib@2 constructs@10`, then bring package.json and package-lock.json to main.");

    const runs = gh(`repos/${github}/actions/workflows/deploy.yml/runs?branch=main&per_page=1`);
    const [run] = runs.value?.workflow_runs ?? [];
    const isLive = run?.conclusion === "success";
    const variable = gh(`repos/${github}/actions/variables/${ROLE_VARIABLE}`);
    const wanted = hasFacts && roleArn({ account, project });
    const name = `the role ${project}-deploy in AWS, and the variable ${ROLE_VARIABLE}`;
    const isRight = variable.value && variable.value.value === wanted;
    // The deploy job is skipped until the variable is there. A run that started says that it is.
    const started = run && run.conclusion !== "skipped";
    if (isLive || isRight) add(MET, "aws", name);
    else if (!hasFacts) add(OPEN, "aws", name);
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
    else if (started) add(OPEN, "aws", deployed, `The last deploy ended with ${run.conclusion}. Read it, and correct the cause: ${run.html_url}\n"Not authorized to perform sts:AssumeRoleWithWebIdentity" means that the role trusts another subject than GitHub gives. The run says which one in its step for OIDC, or GitHub at \`gh api repos/${github}/actions/oidc/customization/sub\`.`);
    else add(OPEN, "aws", deployed, `The person starts the first deploy at ${deploys}: **Run workflow**, on main.`);
  }

  function accessStep({ account, region, wanted }) {
    const oidc = gh(`repos/${github}/actions/oidc/customization/sub`).value?.sub_claim_prefix;
    const parameters = parametersOf({ project, repository: github, subject: subjectOf(repository, oidc), ...choose });
    const problems = accessProblems(template, parameters, { account, region, project, repository: github });
    if (problems.length) throw new Error(`no link is given: ${problems.join("; ")}`);
    const unpublished = publicationProblem(published, get);
    const link = quickCreateLink({ region, project, templateUrl: published.templateUrl, parameters });
    const fill = Object.entries(parameters).map(([key, value]) => `   - ${key}: ${value}`).join("\n");
    const open = unpublished
      ? `Download the template: open ${page(github, `blob/main/${TEMPLATE_PATH}`)} and choose **Download raw file**. Then open ${uploadPage(region)}, sign in to the account ${account}, and choose **Upload a template file**. (There is no link that is filled in, because ${unpublished}.) The stack name is ${stackName(project)}, and the parameters are:\n${fill}`
      : `Open this link, and sign in to the account ${account}:\n   ${link}`;
    return [
      "The person makes the access to AWS in a browser. It takes about five minutes.",
      list([
        `Look at what the account has. When https://console.aws.amazon.com/iam/home#/identity_providers lists token.actions.githubusercontent.com, GitHubProvider is \`there\`. When the stacks of ${region} have CDKToolkit, CdkBootstrap is \`there\`. In all other cases both are \`make\`. A stack there that ends with -access and is not ${stackName(project)} belongs to another repository, and has the one bootstrap of the region for itself: then choose another region or another account.`,
        open,
        "For a mail when the cost of a month reaches 80 percent of a limit, type an address in BudgetMail and the US dollars in BudgetLimit.",
        "Tick the line that says that the template makes IAM resources with names, and choose **Create stack**. Wait for CREATE_COMPLETE.",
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
