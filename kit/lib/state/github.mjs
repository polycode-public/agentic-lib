// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// GraphQL queries to GitHub. One call asks for many repositories, each under its own alias.

const NAME = /^[\w.-]+\/[\w.-]+$/;

// The start of a `repository(...)` field for "owner/name".
export function repositoryField(alias, github) {
  if (!NAME.test(github)) throw new Error(`not the name of a repository: ${github}`);
  const [owner, name] = github.split("/");
  return `${alias}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)})`;
}

// Runs one query. Answers { data, causes }: a repository that GitHub refused is null in `data`, and `causes`
// holds its reason by alias. It throws when GitHub gave no data at all.
export async function graphql(run, fields) {
  let text;
  try {
    text = await run("gh", ["api", "graphql", "--input", "-"], { seconds: 40, input: JSON.stringify({ query: `query { ${fields.join("\n")} }` }) });
  } catch (error) {
    // gh ends with an error when one field failed, and still prints the data of the others.
    text = error.stdout;
    if (!text?.trim().startsWith('{"data":{')) throw error;
  }
  const { data, errors = [] } = JSON.parse(text);
  const causes = {};
  for (const { path, message } of errors) if (path) causes[path[0]] ??= message;
  return { data, causes };
}

const COMMIT = "oid committedDate message";
export const commitAt = (alias, branch) => `${alias}: ref(qualifiedName: ${JSON.stringify(`refs/heads/${branch}`)}) { target { ... on Commit { ${COMMIT} } } }`;

const CONNECTIONS = {
  pulls: ["pullRequests", "number title url isDraft headRefName headRefOid mergeStateStatus createdAt"],
  issues: ["issues", "number title url createdAt updatedAt labels(first: 20) { nodes { name } }"],
};

const openItems = (kind, after) =>
  `${kind}: ${CONNECTIONS[kind][0]}(states: OPEN, first: 100, ${after ? `after: ${JSON.stringify(after)}, ` : ""}orderBy: { field: CREATED_AT, direction: DESC }) { pageInfo { hasNextPage endCursor } nodes { ${CONNECTIONS[kind][1]} } }`;

export const pullOf = (node) => ({
  number: node.number,
  title: node.title,
  url: node.url,
  draft: node.isDraft,
  branch: node.headRefName,
  sha: node.headRefOid,
  merge: node.mergeStateStatus,
  createdAt: node.createdAt,
});

export const issueOf = (node) => ({
  number: node.number,
  title: node.title,
  url: node.url,
  labels: node.labels.nodes.map(({ name }) => name),
  createdAt: node.createdAt,
  updatedAt: node.updatedAt,
});

// The open pull requests and issues of each repository: { app: { pulls, issues } }. A repository that was
// not read holds { cause }.
export async function readOpenItems(run, repositories) {
  const { data, causes } = await graphql(
    run,
    repositories.map(({ github }, index) => `${repositoryField(`r${index}`, github)} { ${openItems("pulls")} ${openItems("issues")} }`),
  );
  const items = {};
  for (const [index, { name, github }] of repositories.entries()) {
    const answer = data[`r${index}`];
    if (!answer?.pulls || !answer.issues) {
      items[name] = { cause: causes[`r${index}`] ?? "GitHub gave no answer for it" };
      continue;
    }
    const nodes = {};
    for (const kind of ["pulls", "issues"]) {
      let page = answer[kind];
      nodes[kind] = [...page.nodes];
      while (page.pageInfo.hasNextPage) {
        const more = await graphql(run, [`${repositoryField("r", github)} { ${openItems(kind, page.pageInfo.endCursor)} }`]);
        page = more.data.r[kind];
        nodes[kind].push(...page.nodes);
      }
    }
    items[name] = { pulls: nodes.pulls.map(pullOf), issues: nodes.issues.map(issueOf) };
  }
  return items;
}

// The runs that have not ended, out of the newest 100 of a repository.
export function parseRuns(text) {
  return JSON.parse(text)
    .filter(({ status }) => status !== "completed")
    .map(({ databaseId, workflowName, headBranch, headSha, event, status, createdAt }) => ({ id: databaseId, workflow: workflowName, branch: headBranch, sha: headSha, event, status, createdAt }));
}

export const readRuns = async (run, github) =>
  parseRuns(await run("gh", ["run", "list", "-R", github, "--limit", "100", "--json", "databaseId,workflowName,headBranch,headSha,event,status,createdAt"]));

const LIVE_SCOPE = /^(ci|prod)-(?:env-(?<shared>.+)|(?<deployment>[0-9a-f]{7}|set\d+)-(?<own>.+)|(?<other>.+))$/;

// The open alarm issues, each with its environment, its deployment and its family (the name with no deployment).
export function alarmsOf(issues) {
  return issues
    .filter(({ labels }) => labels.includes("alarm"))
    .map(({ number, title, url, createdAt, updatedAt }) => {
      const name = title.replace(/^\[ALARM\]\s*/, "");
      const parts = name.match(LIVE_SCOPE);
      const { shared, deployment, own, other } = parts?.groups ?? {};
      return {
        number,
        name,
        url,
        environment: parts?.[1] ?? null,
        deployment: deployment ? `${parts[1]}-${deployment}` : null,
        family: shared ? `env-${shared}` : (own ?? other ?? name),
        createdAt,
        updatedAt,
      };
    });
}
