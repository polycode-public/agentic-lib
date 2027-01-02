// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The delivery engine as a part: `add engine` lays its seeds in a consumer repository, and `init --purge` resets the
// repository to them. Delivery itself happens in CI, in the reusable .github/workflows/transform.yml.

import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { applyWrites, readState } from "./disk.mjs";
import { git, requireGit } from "./git.mjs";
import { keepOwn } from "./keep.mjs";
import { MERGES } from "./merge/index.mjs";
import { isObject, parse, textOf } from "./merge/keys.mjs";
import { adoptCommand, ROOT } from "./package.mjs";
import { readPin } from "./pin.mjs";
import { Refusal } from "./refusal.mjs";

const seedsDir = resolve(ROOT, "seeds");
const missionsDir = resolve(ROOT, "missions");

// The product that a purge lays: the path in the repository, and its seed in seeds/src-tests/.
const SKELETON = {
  "src/lib/main.js": "main.js",
  "src/web/lib.js": "web-lib.js",
  "src/web/index.html": "web-index.html",
  "tests/unit/main.test.js": "main.test.js",
  "tests/unit/web.test.js": "web.test.js",
  "tests/behaviour/homepage.test.js": "homepage.test.js",
};
// An example that the engine delivered on top of the skeleton. A purge takes it away, so that the reset is green.
const DELIVERED = ["tests/unit/fizzbuzz.test.js"];

// One process does one job: its target, its options and the count of its changes.
let job;

export function listMissions() {
  const files = readdirSync(missionsDir)
    .filter((f) => f.endsWith(".md"))
    .sort();
  console.log("\nAvailable missions:\n");
  for (const f of files) {
    const name = f.replace(/\.md$/, "");
    const content = readFileSync(resolve(missionsDir, f), "utf8");
    const summary = content.split("\n").find((l) => l.trim() && !l.startsWith("#")) || "";
    console.log(`  ${name.padEnd(34)} ${summary.trim().slice(0, 80)}`);
  }
  console.log("\nUsage: init --purge --mission <name>\n");
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// A file that the engine lays: its path, its new bytes and the label of its line.
const seed = (source, path, label = path) => ({ path, label, bytes: readFileSync(join(seedsDir, source)) });

// The parts of package.json that the engine has values in.
const SHARED = ["scripts", "devDependencies", "engines"];
function requireObjects(now, path) {
  const wrong = SHARED.find((key) => now[key] !== undefined && !isObject(now[key]));
  if (wrong) throw new Refusal(`${path}: ${wrong} is ${JSON.stringify(now[wrong])}, and it must be an object.`);
}

// The engine's share of package.json: the scripts, the tools and the version of Node. The identity of the repository and
// its other values stay. With no file, and in a purge, the seed is the whole file. `own` names each value of the person that
// the seed has another one for.
function packageJson({ target, purge, pin }) {
  const path = "package.json";
  const text = readFileSync(join(seedsDir, path), "utf8");
  const disk = readState(target, path);
  if (!disk.bytes || purge) {
    // In a repository with a pin, the values that the kit and the parts merged go back, so that `check` still passes.
    const laid = pin?.files[path];
    const held =
      laid?.kind === "merge" ? MERGES[laid.by].merge(text, { want: laid.claims, adopt: true, path }).text : text;
    return { path, label: `${path} (seed)`, bytes: Buffer.from(held) };
  }
  const wanted = JSON.parse(text);
  const before = disk.bytes.toString("utf8");
  const now = parse(before, path);
  requireObjects(now, path);
  const own = [];
  const merged = { ...now };
  for (const key of SHARED) {
    merged[key] = { ...now[key], ...wanted[key] };
    for (const [name, value] of Object.entries(wanted[key]))
      if (now[key]?.[name] !== undefined && now[key][name] !== value)
        own.push(
          `${path}: ${key}.${name} is ${JSON.stringify(now[key][name])}, and the engine has ${JSON.stringify(value)}`,
        );
  }
  merged.type = wanted.type;
  if (now.type !== undefined && now.type !== wanted.type)
    own.push(`${path}: type is ${JSON.stringify(now.type)}, and the engine has ${JSON.stringify(wanted.type)}`);
  if (same(merged, now)) return { path, label: path, skip: "already current" };
  const label = `${path} (scripts + devDependencies + engines)`;
  return { path, label, own, bytes: Buffer.from(textOf(merged, before)) };
}

const missionNames = () =>
  readdirSync(missionsDir)
    .filter((file) => file.endsWith(".md"))
    .map((file) => file.slice(0, -3));

// The mission of a name, with its text. "random" picks one.
export function readMission(asked) {
  const names = missionNames();
  const name = asked === "random" ? names[Math.floor(Math.random() * names.length)] : asked;
  if (!names.includes(name)) throw new Refusal(`There is no mission "${name}". The missions are: ${names.join(", ")}.`);
  return { name, bytes: readFileSync(join(missionsDir, `${name}.md`)) };
}

// Every file that the job lays, in the sections of its report. Nothing is written here.
function planOf({ target, purge, mission, pin }) {
  const isThere = (path) => !readState(target, path).absent;
  // The repository's own from the first day on: laid when it is absent, and by a purge.
  const once = (path, label) =>
    purge || !isThere(path) ? seed(path, path, label) : { path, label: path, skip: "already exists" };
  const sections = [
    [
      "Workflows",
      readdirSync(join(seedsDir, "workflows")).map((file) =>
        seed(`workflows/${file}`, `.github/workflows/${file}`, `workflows/${file}`),
      ),
    ],
    ["Guidance", [seed("AGENTS.md", "AGENTS.md")]],
    ["Config", [once("agentic-lib.toml"), packageJson({ target, purge, pin })]],
    [
      "Intent",
      [
        mission
          ? { path: "INTENT.md", label: `INTENT.md (mission: ${mission.name})`, bytes: mission.bytes }
          : once("INTENT.md", "INTENT.md (default)"),
      ],
    ],
  ];
  if (purge)
    sections.push([
      "Purge: reset source + tests to seed",
      [
        ...Object.entries(SKELETON).map(([path, source]) => seed(`src-tests/${source}`, path)),
        ...DELIVERED.filter(isThere).map((path) => ({ path, label: path, remove: true })),
      ],
    ]);
  return sections;
}

// What the person wrote, and the job would replace. A file is not theirs when it has the new text, when the pin shows it as
// laid and unchanged, or when it is an intent of this package. git shows that a file can come back, and not who wrote it.
function ownOf({ target, pin, steps }) {
  const intents = () => [seed("INTENT.md").bytes, ...missionNames().map((name) => readMission(name).bytes)];
  return steps.flatMap(({ path, bytes, own, skip }) => {
    if (skip) return [];
    const disk = readState(target, path);
    if (disk.blocked) throw new Refusal("Nothing is written: a path is not free.", [`${path}: ${disk.blocked}`]);
    if (own) return own.map((line) => ({ path, line }));
    if (disk.absent || (bytes && disk.bytes.equals(bytes))) return [];
    const laid = pin?.files[path];
    if (laid?.kind === "merge") {
      const { claims, found, by, created } = laid;
      const rest = MERGES[by].merge(disk.bytes.toString("utf8"), { want: [], base: claims, found, path });
      return created && rest.empty ? [] : [{ path }];
    }
    if (laid?.sha256 === disk.sha256) return [];
    if (path === "INTENT.md" && intents().some((text) => text.equals(disk.bytes))) return [];
    return [{ path }];
  });
}

// The command of a job, as a person types it.
function commandOf({ purge, mission }) {
  const words = [
    purge && "init --purge",
    !purge && (mission ? "init" : "add engine"),
    mission && `--mission ${mission.name}`,
  ];
  return words.filter(Boolean).join(" ");
}

function say({ label, skip, remove }) {
  if (skip) {
    console.log(`  SKIP: ${label} ${skip}`);
    return;
  }
  console.log(`  ${remove ? "REMOVE" : "COPY"}: ${label}`);
  job.changes++;
}

// Lays the seeds of the engine. With `purge` it also resets the product to the seed skeleton and cleans the GitHub side.
// The whole plan is made first, and a refusal writes nothing.
export function runEngine({ target, dryRun = false, purge = false, mission: asked = "", adopt = false }) {
  requireGit(target);
  const pin = readPin(target);
  const mission = asked ? readMission(asked) : undefined;
  const sections = planOf({ target, purge, mission, pin });
  const own = ownOf({ target, pin, steps: sections.flatMap(([, steps]) => steps) });
  if (own.length > 0 && !adopt)
    throw new Refusal("Nothing is written: these are yours, and the command would replace them.", [
      ...own.map(({ path, line }) => line ?? path),
      `Move them. Or to replace them, run: ${adoptCommand(target, commandOf({ purge, mission }))}`,
    ]);

  job = { target, dryRun, purge, changes: 0 };
  console.log("\n=== @polycode-public/agentic-lib engine ===");
  console.log(`Target:  ${target}`);
  console.log(`Purge:   ${purge}`);
  console.log(`Mode:    ${dryRun ? "DRY RUN" : "LIVE"}`);
  const writes = sections.flatMap(([, steps]) => steps).filter(({ skip }) => !skip);
  const copies = keepOwn(target, own, { dryRun });
  if (!dryRun)
    applyWrites(
      target,
      writes.map(({ path, bytes, remove }) => ({ path, action: remove ? "delete" : "write", bytes })),
    );
  for (const [title, steps] of sections) {
    console.log(`\n--- ${title} ---`);
    steps.forEach(say);
  }
  for (const line of copies) console.log(line);
  if (purge) initPurgeGitHub();
  console.log(`\n${job.changes} change(s)${dryRun ? " (dry run)" : ""}`);
}

// ─── GitHub clean-slate (purge only) ──────────────────────────────────

// gh with its words as they are, and no shell: the name of a branch is the text of whoever pushed it.
function gh(...args) {
  const { status, stdout, stderr, error } = spawnSync("gh", args, {
    cwd: job.target,
    encoding: "utf8",
    timeout: 30000,
  });
  if (status !== 0) throw new Error(error?.message ?? (stderr.trim() || `gh ended with ${status}`));
  return stdout;
}

// "owner/name" when the remote `origin` is on github.com. A purge deletes what is there, so the whole name counts: a name can have
// full stops, and a part of it can be another repository.
function detectRepoSlug() {
  const url = git(job.target, "remote", "get-url", "origin") ?? "";
  const start = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?(?:www\.|ssh\.)?github\.com(?::\d+)?[:/]/i.exec(url)?.[0];
  const path = start ? url.slice(start.length).replace(/^\//, "") : "";
  return /^([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(path)?.[1] ?? "";
}

function tryGh(action, label) {
  if (job.dryRun) return true;
  try {
    action();
    return true;
  } catch (e) {
    console.log(`  WARN: ${label}: ${e.message}`);
    return false;
  }
}

function purgeIssues(slug) {
  try {
    const open = JSON.parse(gh("api", `repos/${slug}/issues?state=open&per_page=100`) || "[]").filter(
      (i) => !i.pull_request,
    );
    for (const issue of open) {
      console.log(`  CLOSE: issue #${issue.number}`);
      const ok = tryGh(
        () =>
          gh(
            "api",
            `repos/${slug}/issues/${issue.number}`,
            ..."-X PATCH -f state=closed -f state_reason=not_planned".split(" "),
          ),
        `issue #${issue.number}`,
      );
      if (ok && !job.dryRun) job.changes++;
    }
    if (open.length === 0) console.log("  No open issues");
  } catch (e) {
    console.log(`  WARN: issue cleanup: ${e.message}`);
  }
}

function purgePullRequests(slug) {
  try {
    const prs = JSON.parse(
      gh("pr", "list", "--repo", slug, ..."--state open --json number,headRefName --limit 100".split(" ")) || "[]",
    );
    for (const pr of prs) {
      console.log(`  CLOSE: PR #${pr.number} (${pr.headRefName})`);
      const ok = tryGh(
        () => gh("pr", "close", String(pr.number), "--repo", slug, "--delete-branch"),
        `PR #${pr.number}`,
      );
      if (ok && !job.dryRun) job.changes++;
    }
    if (prs.length === 0) console.log("  No open PRs");
  } catch (e) {
    console.log(`  WARN: PR cleanup: ${e.message}`);
  }
}

function purgeWorkflowRuns(slug) {
  try {
    const runs =
      JSON.parse(gh("api", `repos/${slug}/actions/runs?per_page=100`) || '{"workflow_runs":[]}').workflow_runs || [];
    let deleted = 0;
    for (const run of runs) {
      if (run.status === "in_progress" || run.status === "queued") continue;
      if (
        job.dryRun ||
        tryGh(() => gh("api", `repos/${slug}/actions/runs/${run.id}`, "-X", "DELETE"), `run ${run.id}`)
      ) {
        deleted++;
      }
    }
    console.log(deleted > 0 ? `  DELETE: ${deleted} workflow run(s)` : "  No workflow runs to delete");
    job.changes += deleted;
  } catch (e) {
    console.log(`  WARN: run cleanup: ${e.message}`);
  }
}

function purgeBranches(slug) {
  try {
    const branches = JSON.parse(gh("api", `repos/${slug}/branches?per_page=100`) || "[]");
    // With no commit yet, HEAD still names the branch.
    const current = git(job.target, "symbolic-ref", "--short", "HEAD");
    const keep = new Set(["main", "master", "template", "gh-pages", current]);
    let deleted = 0;
    for (const b of branches) {
      if (keep.has(b.name) || b.protected) continue;
      console.log(`  DELETE: branch ${b.name}`);
      if (
        job.dryRun ||
        tryGh(
          () =>
            gh(
              "api",
              `repos/${slug}/git/refs/heads/${b.name.split("/").map(encodeURIComponent).join("/")}`,
              "-X",
              "DELETE",
            ),
          `branch ${b.name}`,
        )
      ) {
        deleted++;
      }
    }
    if (deleted === 0) console.log("  No stale branches");
    job.changes += deleted;
  } catch (e) {
    console.log(`  WARN: branch cleanup: ${e.message}`);
  }
}

function initPurgeGitHub() {
  console.log("\n--- Purge: GitHub clean slate (issues, PRs, runs, branches) ---");
  const slug = detectRepoSlug();
  if (!slug) {
    console.log("  SKIP: no GitHub origin remote detected");
    return;
  }
  if (spawnSync("gh", ["--version"]).error) {
    console.log("  SKIP: gh CLI not found");
    return;
  }
  purgeIssues(slug);
  purgePullRequests(slug);
  purgeWorkflowRuns(slug);
  purgeBranches(slug);
}
