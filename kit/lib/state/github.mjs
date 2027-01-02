// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Reads GitHub. What a repository has itself comes by REST, which a cloud session has too. GraphQL is for the questions that
// need many repositories in one call, each under its own alias. A cloud session gets a 403 from it, and work.mjs reads by git there.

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

const PAGE = 100;
const get = async (run, path) => JSON.parse(await run("gh", ["api", path], { seconds: 40 }));

// Each item of a list of GitHub's REST API. It asks for each page by its number, because a proxy can leave out the header
// that `gh api --paginate` follows, and the list would then end early with no error.
export async function getAll(run, path) {
  const items = [];
  for (let page = 1; ; page++) {
    const more = await get(run, `${path}${path.includes("?") ? "&" : "?"}per_page=${PAGE}&page=${page}`);
    items.push(...more);
    if (more.length < PAGE) return items;
  }
}

// The open pull requests. The list does not say whether one merges, so each one has a read of its own.
export async function readPulls(run, github) {
  const list = await getAll(run, `repos/${github}/pulls?state=open`);
  return Promise.all(
    list.map(async ({ number, title, html_url: url, draft, head, created_at: createdAt }) => {
      const { mergeable_state: merge } = await get(run, `repos/${github}/pulls/${number}`);
      return { number, title, url, draft, branch: head.ref, sha: head.sha, merge: (merge ?? "unknown").toUpperCase(), createdAt };
    }),
  );
}

// The open issues. GitHub puts the pull requests in the same list.
export const readIssues = async (run, github) =>
  (await getAll(run, `repos/${github}/issues?state=open`))
    .filter((issue) => !issue.pull_request)
    .map(({ number, title, html_url: url, labels, created_at: createdAt, updated_at: updatedAt }) => ({ number, title, url, labels: labels.map(({ name }) => name), createdAt, updatedAt }));

// The runs that have not ended, out of the newest 100 of a repository. A run has the name that its workflow gave to this one
// run, so the name of the workflow comes from the list of the workflows.
export async function readRuns(run, github) {
  const open = (await get(run, `repos/${github}/actions/runs?per_page=${PAGE}`)).workflow_runs.filter(({ status }) => status !== "completed");
  if (open.length === 0) return [];
  const { workflows } = await get(run, `repos/${github}/actions/workflows?per_page=${PAGE}`);
  const names = Object.fromEntries(workflows.map(({ id, name }) => [id, name]));
  return open.map(({ id, workflow_id: workflow, name, head_branch: branch, head_sha: sha, event, status, created_at: createdAt }) => ({ id, workflow: names[workflow] ?? name, branch, sha, event, status, createdAt }));
}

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
