// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The program bin/site, which describes its use.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { requestCode, responseCode } from "../../infra/lib/site-edge.mjs";
import { namesOf, signIn } from "../../infra/lib/names.mjs";
import settings from "../../site/settings.mjs";
import { HERE, readRepositories } from "../repositories.mjs";
import { checkHeaders, checkRate, checkRefused, isAbsent } from "../site/checks.mjs";
import { emptyBucket, filesOf } from "../site/files.mjs";
import { fromFolder, serveSite } from "../site/local.mjs";

const USAGE = "usage: bin/site serve|drift, headers|rate|direct <address>, empty --confirm <bucket>";
const REGION = "us-east-1";

const verdict = (wrong, right) => {
  for (const line of wrong) console.error(`wrong: ${line}`);
  if (wrong.length > 0) process.exitCode = 1;
  else console.log(right);
};
const signedIn = () => signIn(namesOf(readRepositories().supervisor));

async function driftOf(names, env) {
  const aws = (region, ...words) => JSON.parse(execFileSync("aws", ["cloudformation", ...words, "--region", region, "--output", "json"], { encoding: "utf8", env }));
  const wrong = [];
  for (const region of new Set([names.region, REGION])) {
    const mine = aws(region, "describe-stacks").Stacks.filter(({ StackName, Tags = [] }) => StackName.startsWith(`${names.prefix}-`) && Tags.some(({ Key, Value }) => Key === "repository" && Value === names.repository));
    for (const { StackName } of mine) {
      const { StackDriftDetectionId: id } = aws(region, "detect-stack-drift", "--stack-name", StackName);
      let state;
      do {
        if (state) await new Promise((resolve) => setTimeout(resolve, 3000));
        state = aws(region, "describe-stack-drift-detection-status", "--stack-drift-detection-id", id);
      } while (state.DetectionStatus === "DETECTION_IN_PROGRESS");
      if (state.DetectionStatus === "DETECTION_FAILED") wrong.push(`${StackName}: not each resource was read: ${state.DetectionStatusReason}`);
      if (state.StackDriftStatus !== "DRIFTED") continue;
      const { StackResourceDrifts } = aws(region, "describe-stack-resource-drifts", "--stack-name", StackName, "--stack-resource-drift-status-filters", "MODIFIED", "DELETED");
      for (const { LogicalResourceId, StackResourceDriftStatus, PropertyDifferences = [] } of StackResourceDrifts) wrong.push(`${StackName} ${LogicalResourceId}: ${StackResourceDriftStatus} ${PropertyDifferences.map(({ PropertyPath }) => PropertyPath).join(", ")}`.trim());
    }
  }
  return wrong;
}

const commands = {
  async serve() {
    const api = join(HERE, "infra/functions/site-api/index.mjs");
    const { handler } = existsSync(api) ? await import(api) : { handler: async () => ({ statusCode: 404, headers: {}, body: "" }) };
    const server = await serveSite({ read: fromFolder(HERE, settings), api: handler, request: requestCode(filesOf(join(HERE, settings.files)).map(({ key }) => key)), response: responseCode(settings.sources), port: Number(process.env.PORT ?? 3000) });
    console.log(`http://127.0.0.1:${server.address().port}/`);
  },
  headers: async ({ address }) => verdict([...(await checkHeaders(address)), ...(await isAbsent(address))], `${address} has each header, and its error page shows nothing`),
  async rate({ address, requests, seconds }) {
    const { served, refused, waited, wrong } = await checkRate(address, { limit: Number(requests ?? settings.requests), seconds: Number(seconds ?? 120) });
    verdict(wrong, `refused with ${refused} after ${served} requests, ${waited} seconds after the first one. The firewall refuses this address for about five minutes more`);
  },
  direct: async ({ address }) => verdict(await checkRefused(address, address), `${address} refuses a direct request`),
  drift: async ({ stage }) => verdict(await driftOf(namesOf(readRepositories().supervisor, { DEPLOY_STAGE: stage }), signedIn()), "no resource was changed by hand"),
  empty: async ({ confirm }) => console.log(await emptyBucket({ bucket: confirm, env: signedIn(), region: REGION })),
};

try {
  const text = { type: "string" };
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { requests: text, seconds: text, stage: text, confirm: text } });
  const [name, address, ...rest] = positionals;
  const needsAddress = ["headers", "rate", "direct"].includes(name);
  if (!Object.hasOwn(commands, name ?? "") || rest.length > 0 || needsAddress !== (address !== undefined) || (name === "empty" && !values.confirm) || (needsAddress && !URL.canParse(address))) throw Object.assign(new Error(USAGE), { usage: true });
  await commands[name]({ ...values, address });
} catch (error) {
  // A program that this one started gives its exit status as the code.
  const usage = error.usage || String(error.code).startsWith("ERR_PARSE_ARGS");
  console.error(usage ? USAGE : `bin/site: ${error.stderr || error.message}`);
  process.exitCode = usage ? 2 : 1;
}
