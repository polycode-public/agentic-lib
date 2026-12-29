// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The delivery engine as a part: `add engine` lays its seeds in a consumer repository, and `init --purge` resets the
// repository to them. Delivery itself happens in CI, in the reusable .github/workflows/transform.yml.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { execSync } from "node:child_process";
import { MERGES } from "./merge/index.mjs";
import { ROOT } from "./package.mjs";
import { readPin } from "./pin.mjs";
import { Refusal } from "./refusal.mjs";

const seedsDir = resolve(ROOT, "seeds");
const missionsDir = resolve(ROOT, "missions");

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

function copy(src, dst, label) {
  if (!existsSync(src)) {
    console.log(`  SKIP: ${label} (source missing)`);
    return;
  }
  if (!job.dryRun) {
    mkdirSync(dirname(dst), { recursive: true });
    copyFileSync(src, dst);
  }
  console.log(`  COPY: ${label}`);
  job.changes++;
}

// On purge, the seed skeleton only overwrites the files it owns. Any example the
// engine previously delivered on top (e.g. the fizz-buzz smoke test) is removed so
// the reset is a clean, green template — never a mix of seed + stale delivery.
function removeDeliveredExtras() {
  const extras = ["tests/unit/fizzbuzz.test.js"];
  for (const rel of extras) {
    const p = resolve(job.target, rel);
    if (!existsSync(p)) continue;
    if (!job.dryRun) unlinkSync(p);
    console.log(`  REMOVE: ${rel}`);
    job.changes++;
  }
}

// Keep package.json's engine-managed surface current: the standard scripts (incl.
// the `init`/`reset`/`missions`/`engine:version` CLI shortcuts) + the tooling
// devDependencies + engines. The repo's identity and any product deps are preserved.
// On a fresh repo (or --purge) the seed is written wholesale.
function seedPackageJson() {
  const seedPath = resolve(seedsDir, "package.json");
  if (!existsSync(seedPath)) {
    console.log("  SKIP: package.json (seed missing)");
    return;
  }
  const seed = JSON.parse(readFileSync(seedPath, "utf8"));
  const dst = resolve(job.target, "package.json");

  if (!existsSync(dst) || job.purge) {
    if (!job.dryRun) writeFileSync(dst, JSON.stringify(seed, null, 2) + "\n");
    console.log(`  ${existsSync(dst) ? "RESET" : "WRITE"}: package.json (seed)`);
    job.changes++;
    return;
  }

  const cur = JSON.parse(readFileSync(dst, "utf8"));
  const merged = {
    ...cur,
    type: seed.type ?? cur.type,
    scripts: { ...cur.scripts, ...seed.scripts },
    devDependencies: { ...cur.devDependencies, ...seed.devDependencies },
    engines: seed.engines ?? cur.engines,
  };
  if (JSON.stringify(merged) === JSON.stringify(cur)) {
    console.log("  SKIP: package.json already current");
    return;
  }
  if (!job.dryRun) writeFileSync(dst, JSON.stringify(merged, null, 2) + "\n");
  console.log("  MERGE: package.json (scripts + devDependencies + engines)");
  job.changes++;
}

// A purge writes package.json and .mcp.json as a whole. In a repository with a pin, the values that the kit and the
// parts merged in them go back, so that `check` still passes.
function holdClaims() {
  if (job.dryRun) return;
  for (const path of ["package.json", ".mcp.json"]) {
    const laid = readPin(job.target)?.files[path];
    if (laid?.kind !== "merge") continue;
    const file = resolve(job.target, path);
    const { text } = MERGES[laid.by].merge(readFileSync(file, "utf8"), { want: laid.claims, adopt: true, path });
    writeFileSync(file, text);
  }
}

function resolveMission(name) {
  const available = readdirSync(missionsDir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => f.replace(/\.md$/, ""));
  if (name === "random") {
    const pick = available[Math.floor(Math.random() * available.length)];
    console.log(`  RANDOM: selected mission "${pick}"`);
    return pick;
  }
  if (!available.includes(name)) {
    throw new Refusal(`ERROR: unknown mission "${name}".`, [`Available: ${available.join(", ")}`]);
  }
  return name;
}

// Lays the mission as INTENT.md, and nothing else.
export function layMission({ target, dryRun = false, mission }) {
  job = { target, dryRun, purge: false, changes: 0 };
  copyMission(mission);
}

function copyMission(name) {
  const mission = resolveMission(name);
  copy(resolve(missionsDir, `${mission}.md`), resolve(job.target, "INTENT.md"), `INTENT.md (mission: ${mission})`);
}

// Lays the seeds of the engine. With `purge` it also resets the product to the seed skeleton and cleans the GitHub side.
export function runEngine({ target, dryRun = false, purge = false, mission = "" }) {
  job = { target, dryRun, purge, changes: 0 };
  console.log("\n=== @polycode-public/agentic-lib engine ===");
  console.log(`Target:  ${target}`);
  console.log(`Purge:   ${purge}`);
  console.log(`Mode:    ${job.dryRun ? "DRY RUN" : "LIVE"}\n`);

  // Consumer workflows (always refreshed — mastered here).
  console.log("--- Workflows ---");
  const wfDir = resolve(seedsDir, "workflows");
  if (existsSync(wfDir)) {
    for (const f of readdirSync(wfDir)) {
      copy(resolve(wfDir, f), resolve(job.target, ".github/workflows", f), `workflows/${f}`);
    }
  }

  // Guidance (always refreshed — assembled from components/).
  console.log("\n--- Guidance ---");
  copy(resolve(seedsDir, "AGENTS.md"), resolve(job.target, "AGENTS.md"), "AGENTS.md");

  // Config (only create if absent, unless purging).
  console.log("\n--- Config ---");
  const tomlTarget = resolve(job.target, "agentic-lib.toml");
  if (purge || !existsSync(tomlTarget)) {
    copy(resolve(seedsDir, "agentic-lib.toml"), tomlTarget, "agentic-lib.toml");
  } else {
    console.log("  SKIP: agentic-lib.toml already exists");
  }
  // MCP config (engine-managed — always refreshed so the marginalia-seon graph
  // tools stay wired for `claude -p` and future inits don't go backwards).
  copy(resolve(seedsDir, ".mcp.json"), resolve(job.target, ".mcp.json"), ".mcp.json");

  // package.json — keep the engine CLI scripts + the standard tooling deps current
  // (so a re-init never goes backwards) without clobbering the repo's identity/product.
  seedPackageJson();

  // Intent.
  console.log("\n--- Intent ---");
  const intentTarget = resolve(job.target, "INTENT.md");
  if (mission) {
    copyMission(mission);
  } else if (purge || !existsSync(intentTarget)) {
    copy(resolve(seedsDir, "INTENT.md"), intentTarget, "INTENT.md (default)");
  } else {
    console.log("  SKIP: INTENT.md already exists");
  }

  // Purge: reset the product source/tests to the clean seed skeleton (library +
  // browser demo + behaviour test, all on the package identity — no delivered
  // example) and clean the GitHub repo.
  if (purge) {
    console.log("\n--- Purge: reset source + tests to seed ---");
    copy(resolve(seedsDir, "src-tests/main.js"), resolve(job.target, "src/lib/main.js"), "src/lib/main.js");
    copy(resolve(seedsDir, "src-tests/web-lib.js"), resolve(job.target, "src/web/lib.js"), "src/web/lib.js");
    copy(
      resolve(seedsDir, "src-tests/web-index.html"),
      resolve(job.target, "src/web/index.html"),
      "src/web/index.html",
    );
    copy(
      resolve(seedsDir, "src-tests/main.test.js"),
      resolve(job.target, "tests/unit/main.test.js"),
      "tests/unit/main.test.js",
    );
    copy(
      resolve(seedsDir, "src-tests/web.test.js"),
      resolve(job.target, "tests/unit/web.test.js"),
      "tests/unit/web.test.js",
    );
    copy(
      resolve(seedsDir, "src-tests/homepage.test.js"),
      resolve(job.target, "tests/behaviour/homepage.test.js"),
      "tests/behaviour/homepage.test.js",
    );
    removeDeliveredExtras();
    holdClaims();
    initPurgeGitHub();
  }

  console.log(`\n${job.changes} change(s)${job.dryRun ? " (dry run)" : ""}`);
}

// ─── GitHub clean-slate (purge only) ──────────────────────────────────

function ghExec(cmd) {
  return execSync(cmd, { cwd: job.target, encoding: "utf8", timeout: 30000, stdio: ["pipe", "pipe", "pipe"] });
}

function detectRepoSlug() {
  try {
    const url = execSync("git remote get-url origin", {
      cwd: job.target,
      encoding: "utf8",
      timeout: 10000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const m = url.match(/github\.com[:/]([^/]+\/[^/.]+)/);
    return m ? m[1].replace(/\.git$/, "") : "";
  } catch {
    return "";
  }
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
    const open = JSON.parse(ghExec(`gh api repos/${slug}/issues?state=open&per_page=100`) || "[]").filter(
      (i) => !i.pull_request,
    );
    for (const issue of open) {
      console.log(`  CLOSE: issue #${issue.number}`);
      const ok = tryGh(
        () =>
          ghExec(`gh api repos/${slug}/issues/${issue.number} -X PATCH -f state=closed -f state_reason=not_planned`),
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
      ghExec(`gh pr list --repo ${slug} --state open --json number,headRefName --limit 100`) || "[]",
    );
    for (const pr of prs) {
      console.log(`  CLOSE: PR #${pr.number} (${pr.headRefName})`);
      const ok = tryGh(() => ghExec(`gh pr close ${pr.number} --repo ${slug} --delete-branch`), `PR #${pr.number}`);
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
      JSON.parse(ghExec(`gh api repos/${slug}/actions/runs?per_page=100`) || '{"workflow_runs":[]}').workflow_runs ||
      [];
    let deleted = 0;
    for (const run of runs) {
      if (run.status === "in_progress" || run.status === "queued") continue;
      if (job.dryRun || tryGh(() => ghExec(`gh api repos/${slug}/actions/runs/${run.id} -X DELETE`), `run ${run.id}`)) {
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
    const branches = JSON.parse(ghExec(`gh api repos/${slug}/branches?per_page=100`) || "[]");
    const current = execSync("git rev-parse --abbrev-ref HEAD", {
      cwd: job.target,
      encoding: "utf8",
      timeout: 5000,
    }).trim();
    const keep = new Set(["main", "master", "template", "gh-pages", current]);
    let deleted = 0;
    for (const b of branches) {
      if (keep.has(b.name) || b.protected) continue;
      console.log(`  DELETE: branch ${b.name}`);
      if (
        job.dryRun ||
        tryGh(() => ghExec(`gh api repos/${slug}/git/refs/heads/${b.name} -X DELETE`), `branch ${b.name}`)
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
  try {
    execSync("gh --version", { timeout: 5000, stdio: "pipe" });
  } catch {
    console.log("  SKIP: gh CLI not found");
    return;
  }
  purgeIssues(slug);
  purgePullRequests(slug);
  purgeWorkflowRuns(slug);
  purgeBranches(slug);
}
