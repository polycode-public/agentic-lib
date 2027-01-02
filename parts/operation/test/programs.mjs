// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Stand-ins for `gh api` and `aws`: programs.mjs gh|aws <words>. GitHub and AWS are one JSON file, WORLD. A call that they do not know
// fails, so a new call of a program shows in the tests. Each write is kept in `writes`.

import { readFileSync, writeFileSync } from "node:fs";

const [program, ...words] = process.argv.slice(2);
const world = JSON.parse(readFileSync(process.env.WORLD, "utf8"));
const option = (name) => words[words.indexOf(name) + 1];
const now = new Date(world.now ?? Date.now()).toISOString();
const BOT = { login: "github-actions[bot]" };

const end = (text, status = 1) => {
  console.error(text);
  process.exit(status);
};
const answer = (value) => {
  writeFileSync(process.env.WORLD, JSON.stringify(world));
  console.log(JSON.stringify(value));
};

if (program === "aws") {
  if (process.env.AWS_PROFILE !== undefined) end(`The config profile (${process.env.AWS_PROFILE}) could not be found`, 255);
  const region = option("--region");
  const call = `${words[0]} ${words[1]}`;
  if (world.awsDown || world.downRegions?.includes(region)) end(typeof world.awsDown === "string" ? world.awsDown : "An error occurred (AccessDenied)", 254);
  if (world.refusals > 0) {
    world.refusals--;
    writeFileSync(process.env.WORLD, JSON.stringify(world));
    end("An error occurred (Throttling)", 254);
  }
  const calls = {
    "cloudwatch describe-alarms": () => ({ MetricAlarms: world.alarms.filter((alarm) => alarm.region === region && alarm.AlarmName.startsWith(option("--alarm-name-prefix"))) }),
    "cloudformation describe-stacks": () => {
      const stack = world.stacks.find(({ name, region: at }) => name === option("--stack-name") && at === region);
      return stack ? { Stacks: [stack] } : end("Stack with id x does not exist", 254);
    },
    "ce get-cost-and-usage": () => ({ ResultsByTime: world.costs }),
  };
  if (!calls[call]) end(`the test world does not know: aws ${call}`, 254);
  answer(calls[call]());
} else {
  const method = option("--method");
  const url = new URL(words.find((word) => word.startsWith("repos/")), "https://x/");
  const path = url.pathname.replace("/repos/owner/app/", "");
  const query = url.searchParams;
  const body = method === "GET" ? null : JSON.parse(readFileSync(0, "utf8") || "{}");
  const missing = () => {
    console.log(JSON.stringify({ message: "Not Found", status: "404" }));
    end("gh: Not Found (HTTP 404)");
  };
  if (method !== "GET") world.writes.push(`${method} ${path}${body.state ? ` ${body.state}` : ""}`);
  const page = (list) => list.slice((Number(query.get("page") ?? 1) - 1) * 100, Number(query.get("page") ?? 1) * 100);
  const [, number] = path.match(/^issues\/(\d+)/) ?? [];
  const issue = world.issues.find((one) => one.number === Number(number));
  if (method !== "GET" && issue?.locked) end("gh: Unable to create comment because issue is locked. (HTTP 403)");
  if (body?.body?.length > 65536) end("gh: Validation Failed (HTTP 422)");
  const routes = [
    [/^GET labels\/operation$/, () => (world.label ? {} : missing())],
    [/^POST labels$/, () => ((world.label = true), {})],
    [/^GET issues$/, () => page(world.issues.filter((one) => one.labels.includes("operation") && one.user.login === query.get("creator") && (query.get("state") === "all" || one.state === query.get("state"))))],
    [/^POST issues$/, () => {
      const made = { number: world.issues.length + 1, html_url: `https://github.test/${world.issues.length + 1}`, user: BOT, state: "open", created_at: now, closed_at: null, ...body };
      world.issues.push(made);
      return made;
    }],
    [/^GET issues\/comments$/, () => page(world.comments.filter(({ created_at: at }) => at >= new Date(query.get("since")).toISOString()))],
    [/^GET issues\/\d+\/events$/, () => world.events?.[number] ?? (issue.closed_at ? [{ event: "closed", created_at: issue.closed_at }] : [])],
    [/^GET issues\/\d+$/, () => issue ?? missing()],
    [/^PATCH issues\/\d+$/, () => Object.assign(issue, body, body.state && { closed_at: body.state === "closed" ? now : null })],
    [/^GET issues\/\d+\/comments$/, () => world.comments.filter((one) => one.issue === Number(number))],
    [/^POST issues\/\d+\/comments$/, () => world.comments.push({ issue: Number(number), user: BOT, created_at: now, ...body }) && {}],
    [/^GET actions\/secrets\/ANTHROPIC_API_KEY$/, () => (world.secret ? {} : missing())],
    [/^GET actions\/variables\/OPERATION_AGENT$/, () => (world.agent ? { value: world.agent } : missing())],
    [/^(POST|PATCH) actions\/variables(\/OPERATION_AGENT)?$/, () => ((world.agent = body.value), {})],
    [/^GET actions\/workflows\/operation-watch.yml\/runs$/, () => ({ workflow_runs: world.watches.filter(({ status, conclusion }) => [status, conclusion].includes(query.get("status"))) })],
    [/^POST actions\/runs\/\d+\/cancel$/, () => (world.ended === Number(path.split("/")[2]) ? end("gh: Cannot cancel a workflow run that is completed. (HTTP 409)") : {})],
    [/^GET actions\/workflows\/deploy.yml\/runs$/, () => ({ total_count: world.deploysCount ?? world.deploys.length, workflow_runs: page(world.deploys) })],
    [/^GET actions\/runs\/\d+\/attempts\/\d+$/, () => world.attempts[path.split("/")[2]][path.split("/")[4] - 1]],
    [/^GET actions\/runs\/\d+\/attempts\/\d+\/jobs$/, () => ({ jobs: world.jobs[path.split("/")[2]] })],
    [/^GET compare\/.+$/, () => ({ total_commits: world.compare[path.replace("compare/", "")].length, commits: page(world.compare[path.replace("compare/", "")]) })],
    [/^POST pulls$/, () => (world.noPulls ? end("gh: GitHub Actions is not permitted to create or approve pull requests (HTTP 403)") : world.pulls.push(body) && { html_url: "https://github.test/pull/9" })],
  ];
  const route = routes.find(([shape]) => shape.test(`${method} ${path}`));
  if (!route) end(`the test world does not know: ${method} ${path}`);
  answer(route[1]());
}
