// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The files of this part and of the parts that it needs, laid together, with the stand-ins of programs.mjs and a live address on this
// machine that a test can stop and start.

import "../../../kit/test/kit/own-env.mjs";
import { spawn } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
export const CAUSE = "app-hello";
export const alarm = (what, StateValue, more = {}) => ({ region: "eu-west-2", AlarmName: `app-hello-function-${what}`, AlarmDescription: `The function has ${what}. [cause app-hello of owner/app]`, StateValue, StateReason: "Threshold crossed", StateUpdatedTimestamp: new Date(Date.now() - 3600000).toISOString(), ...more });

export function layFiles(parts = ["behaviour", "aws", "github-settings", "deploy", "operation"]) {
  const folder = mkdtempSync(join(tmpdir(), "operation-"));
  cpSync(at("../../../kit/lib"), join(folder, "lib"), { recursive: true });
  cpSync(at("../../../kit/test/kit/own-env.mjs"), join(folder, "test/kit/own-env.mjs"));
  for (const part of parts) cpSync(at(`../../${part}/files`), folder, { recursive: true });
  // package.json has fragments of two parts. The tests need its type alone.
  cpSync(at("../../behaviour/files/package.json"), join(folder, "package.json"));
  writeFileSync(join(folder, "repositories.toml"), '[supervisor]\nfolder = "app"\ngithub = "owner/app"\naws_account = "111122223333"\naws_region = "eu-west-2"\n');
  symlinkSync(at("../../../node_modules"), join(folder, "node_modules"));
  return folder;
}

// For a test that needs one day from its start to its end: the day of the programs changes at midnight in UTC. In the last minute
// before it, this waits for the next day.
export async function inOneDay() {
  const left = 86400000 - (Date.now() % 86400000);
  if (left < 60000) await new Promise((done) => setTimeout(done, left));
}

export async function makeWorld(t) {
  const root = layFiles();
  const programs = join(root, "programs");
  const file = join(root, "world.json");
  mkdirSync(programs);
  for (const name of ["aws", "gh"]) {
    writeFileSync(join(programs, name), `#!/bin/sh\nexec "${process.execPath}" "${at("programs.mjs")}" ${name} "$@"\n`);
    chmodSync(join(programs, name), 0o755);
  }
  const answers = [];
  const server = createServer((_request, response) => response.writeHead(answers.length > 1 ? answers.shift() : answers[0]).end("hello"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const read = () => JSON.parse(readFileSync(file, "utf8"));
  const set = (change) => writeFileSync(file, JSON.stringify({ ...read(), ...change }));
  writeFileSync(file, "{}");
  set({
    alarms: [alarm("errors", "OK"), alarm("throttles", "OK")],
    stacks: [{ name: CAUSE, region: "eu-west-2", Outputs: [{ OutputKey: "Url", OutputValue: `http://127.0.0.1:${server.address().port}` }] }],
    issues: [], comments: [], writes: [], watches: [{ id: 1, status: "completed", conclusion: "success", updated_at: new Date().toISOString() }], deploys: [], jobs: {}, compare: {}, pulls: [], costs: [],
  });
  t.after(() => {
    server.close();
    rmSync(root, { recursive: true, force: true });
  });
  // A workflow has the keys of its role, and a repository that was set up with a browser alone has no aws_profile.
  const env = { ...process.env, AWS_ACCESS_KEY_ID: "watch", AWS_SECRET_ACCESS_KEY: "watch", WORLD: file, OPERATION_PAUSE: "1", PATH: `${programs}${delimiter}${process.env.PATH}` };
  for (const name of ["GITHUB_OUTPUT", "DEPLOY_HOLDING", "DEPLOY_STAGE", "ANTHROPIC_API_KEY", "GITHUB_RUN_ID", "AWS_PROFILE"]) delete env[name];
  return {
    root,
    read,
    set,
    // The statuses of the address: each request takes one, and the last one stays.
    serve: (...statuses) => answers.splice(0, answers.length, ...statuses),
    // Each open time of an issue moves into the past, as if the minutes went by.
    later(minutes) {
      const move = (text) => text && new Date(Date.parse(text) - minutes * 60000).toISOString();
      const world = read();
      for (const issue of world.issues) {
        issue.closed_at = move(issue.closed_at);
        issue.body = issue.body.replace(/"(at|seen)":(\d+)/g, (_all, name, time) => `"${name}":${time - minutes * 60000}`);
      }
      for (const one of world.alarms) one.StateUpdatedTimestamp = move(one.StateUpdatedTimestamp);
      set(world);
    },
    // Runs bin/operation: { status, text, writes, output }.
    async run(...words) {
      const more = typeof words.at(-1) === "object" ? words.pop() : {};
      const before = read().writes.length;
      const child = spawn(join(root, "bin/operation"), words, { cwd: root, env: { ...env, ...more } });
      let text = "";
      for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (text += data));
      const status = await new Promise((resolve) => child.on("close", resolve));
      return { status, text, writes: read().writes.slice(before) };
    },
  };
}
