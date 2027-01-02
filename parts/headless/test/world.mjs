// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// A repository with the kit, the part github-settings and this part, and the two workflows as GitHub runs them: each step of a job by its
// own text, one job after the other, with the stand-ins of programs.mjs. No model runs here.

import { execFile, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import yaml from "js-yaml";
import { holdReaders, serve } from "./programs.mjs";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const call = promisify(execFile);
// Each run is at noon of this day. With the time of the machine, a day could end between two runs of one proof.
const NOW = "2030-01-15T12:00:00Z";
export const today = () => NOW.slice(0, 10);
export const monthFile = () => `${today().slice(0, 7)}.jsonl`;
export const CAPS = { HEADLESS: "on", HEADLESS_USD_RUN: "1", HEADLESS_USD_DAY: "5", HEADLESS_USD_MONTH: "50" };

export function layFiles(parts = ["github-settings", "headless"], folder = mkdtempSync(join(tmpdir(), "headless-"))) {
  // What the programs of the part read of the kit, and no more, because each job has a copy. iterate is there and may not run.
  const skills = ["refine", "write-plan", "plain-prose", "iterate"].map((name) => `.claude/skills/${name}`);
  for (const name of ["lib/agent", "lib/repositories.mjs", ...skills]) cpSync(at(`../../../kit/${name}`), join(folder, name), { recursive: true });
  cpSync(at("../../../kit/test/kit/own-env.mjs"), join(folder, "test/kit/own-env.mjs"));
  for (const part of parts) cpSync(at(`../../${part}/files`), folder, { recursive: true });
  writeFileSync(join(folder, "repositories.toml"), '[supervisor]\nfolder = "app"\ngithub = "owner/app"\n');
  writeFileSync(join(folder, "NEXT.md"), "# NEXT\n\n## Human-driven\n");
  return folder;
}

// The value of an expression of these two workflows. It knows the forms that they use, and fails on another.
function valueOf(expression, context) {
  const js = expression
    .replace(/\b(always|cancelled)\(\)/g, (_all, name) => (name === "always" ? "true" : "context.cancelled"))
    .replace(/fromJSON\(inputs\.line\)\.run/g, "JSON.parse(context.inputs.line).run")
    .replace(/startsWith\(([\w.]+), ('[^']*')\)/g, "String($1 ?? '').startsWith($2)")
    .replace(/(?<![\w.'/])(github|vars|inputs|needs|secrets|steps|runner)((?:\.\w+)+)/g, (_all, name, rest) => `context.${name}${rest.replaceAll(".", "?.")}`)
    .replace(/([^=!])==([^=])/g, "$1===$2");
  // GitHub takes an absent value as an empty text.
  return new Function("context", `const found = (${js.replace(/(context\.[\w?.]+)(?=\s*(?:===|!=))/g, "($1 ?? '')")}); return found ?? "";`)(context);
}
const fill = (text, context) => String(text).replace(/\$\{\{([^}]*)\}\}/g, (_all, expression) => valueOf(expression.trim(), context));
const isTrue = (condition, context) => condition === undefined || Boolean(valueOf(String(condition).replace(/^\$\{\{|\}\}$/g, "").trim(), context));

const git = async (folder, ...words) => (await call("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-C", folder, ...words])).stdout;

// The repository with no fault, which no test changes, a clock that stands, and all worlds. Each world with a fault has a copy. They go
// together at the end: to remove each one when its case ends took more than half of the time of the tests, and all others waited.
const shared = mkdtempSync(join(tmpdir(), "headless-"));
after(() => rm(shared, { recursive: true, force: true }));
const clock = join(shared, "clock.mjs");
writeFileSync(clock, `Date.now = () => ${Date.parse(NOW)};\n`);
let repository;
const layOnce = () =>
  (repository ??= (async () => {
    const main = layFiles(["github-settings", "headless"], join(shared, "app"));
    writeFileSync(join(main, ".gitignore"), "target/\n");
    await git(main, "init", "-q", "-b", "main", "--template=");
    await git(main, "add", "-A");
    await git(main, "commit", "-q", "-m", "first");
    // One file for all objects, because each job has a clone and a copy of it.
    await git(main, "repack", "-q", "-a", "-d");
    return main;
  })());

async function layFaults(main, faults) {
  cpSync(await layOnce(), main, { recursive: true });
  for (const [name, from, to] of faults) {
    const before = readFileSync(join(main, name), "utf8");
    if (!before.includes(from)) throw new Error(`${name} has no place for the fault: ${from}`);
    writeFileSync(join(main, name), before.replace(from, () => to));
  }
  await git(main, "commit", "-q", "-a", "-m", "the fault");
  return main;
}

// A fault is [file, from, to]: a change of one laid file, to see that a proof finds it. Nothing here stops the process while a program
// works, so that the cases run side by side.
export async function makeWorld(given = {}, faults = []) {
  const home = mkdtempSync(join(shared, "world-"));
  const main = faults.length > 0 ? await layFaults(join(home, "main"), faults) : await layOnce();
  const remote = join(home, "remote");
  await call("git", ["clone", "-q", "--template=", "--bare", main, remote]);
  const world = { people: { owner: "admin", writer: "write" }, files: {}, activity: [], head: "0", pulls: [], comments: [], variables: { ...CAPS }, shared: {}, secret: true, runs: [], writes: [], asked: [], claude: { result: { subtype: "success", total_cost_usd: 0.25, result: "Done." } }, ...structuredClone(given) };
  const { place, address, folder } = serve(world);
  const read = () => structuredClone(world);
  const set = (change) => Object.assign(world, structuredClone(change));
  const plain = { ...process.env, WORLD: address, PATH: `${folder}${delimiter}${process.env.PATH}`, NODE_OPTIONS: `--import=${pathToFileURL(clock)}` };
  for (const name of Object.keys(plain)) if (/^(GITHUB_|ANTHROPIC_|AWS_|CLAUDE_|HEADLESS)/.test(name)) delete plain[name];
  const execute = (command, words, cwd, env) =>
    new Promise((resolve) => {
      const child = spawn(command, words, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
      let text = "";
      for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (text += data));
      child.on("close", (status) => resolve({ status, text }));
    });
  let count = 100;

  return {
    main,
    remote,
    git,
    read,
    set,
    // Holds each read of a month until `readers` of them have come.
    meet: (readers) => holdReaders(place, readers),
    lines: () => (read().files?.[monthFile()] ?? "").split("\n").filter(Boolean).map((line) => JSON.parse(line)),
    // bin/headless on the laptop of a person.
    person: (...words) => execute(join(main, "bin/headless"), words, main, plain),

    // One event, from the trigger to the last job. `cancel` names the job in which a person stops the run, and
    // `before` is asked with the name of each job of the run before it starts. Gives
    // { jobs: { <name>: success | failure | skipped | cancelled }, text }.
    async event(name, event = {}, { cancel, attempt = "1", actor = "owner", ref = "refs/heads/main", before = () => {} } = {}) {
      const [outer, inner] = ["headless", "headless-run"].map((one) => yaml.load(readFileSync(join(main, `.github/workflows/${one}.yml`), "utf8")));
      const jobs = {};
      const id = String(count++);
      const store = join(home, `artifacts-${id}`);
      let text = "";
      const isTrigger = name in outer.on && (!outer.on[name]?.types || outer.on[name].types.includes(event.action));
      if (!isTrigger) return { jobs, text };
      const base = { github: { event_name: name, ref, event, triggering_actor: actor, run_attempt: attempt, run_id: id, token: "token" }, vars: { HEADLESS_FOR: "7", ...read().shared, ...read().variables }, secrets: { ANTHROPIC_API_KEY: read().secret ? "the-key" : "" }, cancelled: false };

      async function runJob(job, context, key) {
        const temp = mkdtempSync(join(home, "temp-"));
        const space = join(temp, "work");
        const steps = {};
        const here = { ...context, steps, runner: { temp } };
        let failed = false;
        for (const step of job.steps) {
          const isAlways = /cancelled\(\)|always\(\)/.test(step.if ?? "");
          if ((failed && !isAlways) || !isTrue(step.if, here)) continue;
          const given = Object.fromEntries(Object.entries(step.with ?? {}).map(([one, value]) => [one, fill(value, here)]));
          if (step.uses?.includes("checkout")) {
            await call("git", ["clone", "-q", "--template=", remote, space]);
            continue;
          }
          if (step.uses?.includes("upload-artifact")) {
            const to = join(store, given.name);
            rmSync(to, { recursive: true, force: true });
            mkdirSync(to, { recursive: true });
            for (const path of given.path.trim().split("\n")) {
              const from = path.startsWith("/") ? path : join(space, path);
              if (read().end && from.endsWith("/end.json")) writeFileSync(from, read().end);
              if (existsSync(from)) cpSync(from, path.includes(".") && !path.endsWith("headless") ? join(to, from.split("/").at(-1)) : to, { recursive: true });
            }
            continue;
          }
          if (step.uses?.includes("download-artifact")) {
            const from = join(store, given.name);
            if (existsSync(from)) cpSync(from, join(space, given.path), { recursive: true });
            else if (!step["continue-on-error"]) failed = true;
            continue;
          }
          if (step.uses || step.run.startsWith("npm install")) continue;
          if (key === cancel && step.run.includes("claude -p")) {
            context.cancelled = true;
            return { result: "cancelled", outputs: {} };
          }
          const output = join(temp, "output");
          writeFileSync(output, "");
          const own = Object.fromEntries(Object.entries({ ...job.env, ...step.env }).map(([one, value]) => [one, fill(value, here)]));
          const { status, text: said } = await execute("bash", ["-eo", "pipefail", "-c", fill(step.run, here)], space, { ...plain, GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "owner/app", GITHUB_REPOSITORY_OWNER_ID: String(read().owner ?? 7), GITHUB_RUN_ID: id, GITHUB_RUN_ATTEMPT: attempt, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: join(home, "summary.md"), GITHUB_WORKSPACE: space, RUNNER_TEMP: temp, ...own });
          text += said;
          if (step.id) steps[step.id] = { outputs: Object.fromEntries(readFileSync(output, "utf8").split("\n").filter(Boolean).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)])) };
          if (status !== 0) failed = true;
        }
        return { result: failed ? "failure" : "success", outputs: Object.fromEntries(Object.entries(job.outputs ?? {}).map(([one, value]) => [one, fill(value, here)])) };
      }

      const inputs = Object.fromEntries(Object.keys(outer.on.workflow_dispatch.inputs).map((one) => [one, event.inputs?.[one] ?? ""]));
      const context = { ...base, inputs };
      if (!isTrue(outer.jobs.take.if, context)) return { jobs: { take: "skipped" }, text };
      const taken = await runJob(outer.jobs.take, context, "take");
      jobs.take = taken.result;
      context.needs = { take: taken };
      if (taken.result !== "success" || !isTrue(outer.jobs.run.if, context)) return { jobs, text };
      const called = { ...base, inputs: Object.fromEntries(Object.entries(outer.jobs.run.with).map(([one, value]) => [one, fill(value, context)])), needs: {} };
      for (const [key, job] of Object.entries(inner.jobs)) {
        await before(key);
        const done = isTrue(job.if, called) ? await runJob(job, called, key) : { result: "skipped", outputs: {} };
        called.needs[key] = done;
        jobs[key] = done.result;
      }
      return { jobs, text };
    },
    summary: () => (existsSync(join(home, "summary.md")) ? readFileSync(join(home, "summary.md"), "utf8") : ""),
  };
}
