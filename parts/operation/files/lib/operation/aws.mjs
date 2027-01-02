// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What the watch and the measures read from AWS. Nothing here writes.

import { execFileSync } from "node:child_process";

export function makeAws({ region, profile }) {
  const env = { ...process.env };
  // A workflow signs in by environment variables. A laptop has the profile of repositories.toml.
  if (!env.AWS_ACCESS_KEY_ID && !env.AWS_PROFILE) env.AWS_PROFILE = profile;
  return (words, at = region) => {
    try {
      return JSON.parse(execFileSync("aws", [...words, "--region", at, "--output", "json"], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 2 ** 26 }));
    } catch (error) {
      throw new Error(`aws ${words.slice(0, 2).join(" ")} in ${at}: ${(error.stderr || error.message).trim().slice(0, 300)}`, { cause: error });
    }
  };
}

// CloudFront and the bill have their alarms in us-east-1, whatever the region of the repository is.
export const regionsOf = ({ region }) => [...new Set([region, "us-east-1"])];

// The alarms of this repository, each as a signal: { cause, name, state, since, text }. Another project can have a name that starts
// in the same way, so the end of the description decides. A region that was not read is a problem, and the others still count.
export async function readAlarms(aws, names, again = (read) => read()) {
  const end = new RegExp(`\\[cause ([\\w-]+) of ${names.repository.replace(/[.]/g, "\\.")}\\]$`);
  const problems = [];
  const signals = [];
  for (const region of regionsOf(names)) {
    try {
      const { MetricAlarms = [], CompositeAlarms = [] } = await again(() => aws(["cloudwatch", "describe-alarms", "--alarm-types", "MetricAlarm", "CompositeAlarm", "--alarm-name-prefix", `${names.prefix}-`], region));
      for (const { AlarmName, AlarmDescription = "", StateValue, StateUpdatedTimestamp, StateReason = "" } of [...MetricAlarms, ...CompositeAlarms]) {
        const cause = AlarmDescription.match(end)?.[1];
        if (cause) signals.push({ cause, name: AlarmName, state: { ALARM: "on", OK: "off" }[StateValue] ?? "unknown", since: Date.parse(StateUpdatedTimestamp), text: `${AlarmDescription.replace(end, "").trim()} ${StateReason}` });
      }
    } catch (error) {
      problems.push(error.message);
    }
  }
  return { signals, problems };
}

// The address of the live system, from the output that deploy/settings.mjs names.
export function readAddress(aws, names, { stack, output }) {
  const name = `${names.prefix}-${stack}`;
  for (const region of regionsOf(names)) {
    try {
      const [{ Outputs = [] }] = aws(["cloudformation", "describe-stacks", "--stack-name", name], region).Stacks;
      const found = Outputs.find(({ OutputKey }) => OutputKey === output)?.OutputValue;
      if (found) return found;
    } catch (error) {
      if (!/does not exist/.test(error.message)) throw error;
    }
  }
  throw new Error(`no stack ${name} with the output ${output}`);
}
