// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// What each site serves: the commit of the newest successful run of the repository's deploy workflow on main. It is read
// from GitHub Actions, so it needs no cloud credentials.

import { reading } from "./reading.mjs";

const NEWEST = 30;
const NOT_A_VERDICT = ["success", "cancelled", "skipped", "neutral"];

// { live, liveSince, run, failed } out of the runs of one workflow. `failed` is the newest run that ended badly after
// the live one, or null.
export function liveOf(runs) {
  const ended = runs.filter(({ status }) => status === "completed").sort((a, b) => b.databaseId - a.databaseId);
  const live = ended.find(({ conclusion }) => conclusion === "success");
  if (!live) throw new Error(`no deploy succeeded in the newest ${NEWEST} runs`);
  const failed = ended.find(({ databaseId, conclusion }) => databaseId > live.databaseId && !NOT_A_VERDICT.includes(conclusion));
  return { live: live.headSha, liveSince: live.updatedAt, run: live.url, failed: failed ? { sha: failed.headSha, at: failed.updatedAt, run: failed.url, conclusion: failed.conclusion } : null };
}

// { site: reading } for each repository that has a site.
export async function readDeployments(run, repositories, now) {
  const own = Object.values(repositories).filter(({ deploy, site }) => deploy && site);
  const read = own.map(async ({ name, github, deploy }) => [
    name,
    await reading(async () => liveOf(JSON.parse(await run("gh", ["run", "list", "-R", github, "--workflow", deploy, "--branch", "main", "--limit", String(NEWEST), "--json", "databaseId,headSha,status,conclusion,updatedAt,url"]))), now),
  ]);
  return Object.fromEntries(await Promise.all(read));
}
