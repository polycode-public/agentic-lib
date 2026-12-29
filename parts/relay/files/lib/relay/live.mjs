// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The calls of the relay process to the network: the relay script, age and GitHub.

import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { HERE, readRepositories } from "../repositories.mjs";
import { failed } from "../state/reading.mjs";
import { makeRun } from "../state/run.mjs";
import { readPools, readWorkers } from "../state/workers.mjs";
import { relayNamesOf } from "./names.mjs";

const SECONDS = 60;

export function liveCalls({ run = makeRun(), env = process.env } = {}) {
  // COLLAB_RELAY_SCRIPT puts another program in the place of the relay script.
  const script = env.COLLAB_RELAY_SCRIPT || join(HERE, ".claude/skills/new-cloud-session/new-cloud-session.sh");
  const key = env.COLLAB_COORDINATOR_KEY || join(homedir(), ".ssh", relayNamesOf(readRepositories().supervisor).key);
  return {
    async makeUrl() {
      const url = (await run(script, ["relay-url"], { seconds: SECONDS })).trim().split("\n").at(-1);
      if (!/^wss?:\/\//.test(url)) throw new Error("relay-url printed no URL");
      return url;
    },
    async acknowledge(ids) {
      await run(script, ["relay-ack", ...ids], { seconds: SECONDS });
    },
    open: (body) =>
      new Promise((resolve, reject) => {
        const child = execFile("age", ["-d", "-i", key], { timeout: SECONDS * 1000 }, (error, stdout) => (error ? reject(error) : resolve(stdout.trim())));
        child.stdin.on("error", () => {});
        child.stdin.end(body);
      }),
    readTips: () => readTips(run),
  };
}

// The tips of the workers' branches, as `bin/state workers` reads them: { worker: { branch: { tip, status } } }.
export async function readTips(run, repositories = readRepositories(), pools = readPools(HERE, repositories)) {
  const now = new Date();
  // The setup of a worker is not needed here, so the product is not fetched.
  const fetched = failed("not fetched", now);
  const read = await Promise.all(Object.entries(pools).map(([name, pool]) => readWorkers(run, { repository: repositories[name], pool, fetched }, now)));
  const tips = {};
  for (const [worker, reading] of Object.entries(Object.assign({}, ...read))) {
    if (reading.unknown) continue;
    tips[worker] = Object.fromEntries(reading.value.tasks.filter((task) => task.tip).map(({ branch, tip, status }) => [branch, { tip, status }]));
  }
  return tips;
}
