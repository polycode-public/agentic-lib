// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The delivery engine as a part: `add engine` lays its seeds in a consumer repository, and `init --purge` resets the
// repository to them. Delivery itself happens in CI, in the reusable .github/workflows/transform.yml.

import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { applyWrites, readState } from "./disk.mjs";
import { requireGit } from "./git.mjs";
import { cleanGitHub, readGitHub } from "./github.mjs";
import { keepOwn } from "./keep.mjs";
import { MERGES } from "./merge/index.mjs";
import { isObject, parse, textOf } from "./merge/keys.mjs";
import { stoppedByModules } from "./module-type.mjs";
import { adoptCommand, ROOT } from "./package.mjs";
import { readPin } from "./pin.mjs";
import { Refusal } from "./refusal.mjs";
import { differsInUses, isAsLaid, keepUses, reaches } from "./versions.mjs";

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

// package.json with the values of the engine, and a line for each value of the person that differs from one of them.
function mergeShared(now, wanted) {
  const merged = { ...now, type: wanted.type };
  const own = [];
  const differs = (name, mine, theirs) => {
    if (mine !== undefined && mine !== theirs)
      own.push(`package.json: ${name} is ${JSON.stringify(mine)}, and the engine has ${JSON.stringify(theirs)}`);
  };
  for (const key of SHARED) {
    // A package that the repository has at the version of the engine or a later one stays as it is.
    const isThere = ([name, value]) =>
      key === "devDependencies" &&
      [now.devDependencies, now.dependencies].some(
        (table) => table?.[name] !== undefined && reaches(table[name], value),
      );
    const comes = Object.entries(wanted[key]).filter((one) => !isThere(one));
    merged[key] = { ...now[key], ...Object.fromEntries(comes) };
    for (const [name, value] of comes) differs(`${key}.${name}`, now[key]?.[name], value);
  }
  differs("type", now.type, wanted.type);
  return { merged, own };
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
    const stopped = disk.absent && stoppedByModules(target, pin?.files);
    return { path, label: `${path} (seed)`, bytes: Buffer.from(held), ...(stopped && { own: [stopped] }) };
  }
  const wanted = JSON.parse(text);
  const before = disk.bytes.toString("utf8");
  const now = parse(before, path);
  requireObjects(now, path);
  const { merged, own } = mergeShared(now, wanted);
  const stopped = now.type === undefined && stoppedByModules(target, pin?.files);
  if (stopped) own.push(stopped);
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

// A workflow of the engine. When the one that is there differs in the refs of its actions alone, as after a pull request of
// Dependabot, the refs of the repository stay.
function workflow({ target, pin }, file) {
  const step = seed(`workflows/${file}`, `.github/workflows/${file}`, `workflows/${file}`);
  const disk = readState(target, step.path);
  const laid = pin?.files[step.path];
  if (!disk.bytes) return step;
  const isMoved = differsInUses(step.path, disk.bytes, step.bytes) || (laid?.uses && isAsLaid(step.path, disk, laid));
  return isMoved ? { ...step, bytes: keepUses(step.bytes, disk.bytes, laid?.uses) } : step;
}

// Every file that the job lays, in the sections of its report. Nothing is written here.
function planOf({ target, purge, mission, pin }) {
  const isThere = (path) => !readState(target, path).absent;
  // The repository's own from the first day on: laid when it is absent, and by a purge.
  const once = (path, label) =>
    purge || !isThere(path) ? seed(path, path, label) : { path, label: path, skip: "already exists" };
  const sections = [
    ["Workflows", readdirSync(join(seedsDir, "workflows")).map((file) => workflow({ target, pin }, file))],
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
    if (laid && isAsLaid(path, disk, laid)) return [];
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
  const there = purge ? readGitHub(target) : undefined;
  const again = adoptCommand(target, commandOf({ purge, mission }));
  if (there?.says.length > 0 && !adopt)
    throw new Refusal(`Nothing is changed, here and on GitHub: the command would change ${there.slug} on GitHub.`, [
      ...there.says,
      ...there.warnings,
      ...own.map(({ path, line }) => `yours, here: ${line ?? path}`),
      `To do all of it, run: ${again}`,
    ]);
  if (own.length > 0 && !adopt)
    throw new Refusal("Nothing is written: these are yours, and the command would replace them.", [
      ...own.map(({ path, line }) => line ?? path),
      `Move them. Or to replace them, run: ${again}`,
    ]);

  job = { target, dryRun, purge, changes: 0 };
  console.log("\n=== @polycode-public/agentic-lib engine ===");
  console.log(`Target:  ${target}`);
  console.log(`Purge:   ${purge}`);
  console.log(`Mode:    ${dryRun ? "DRY RUN" : "LIVE"}`);
  if (there?.says.length > 0) console.log([`\nOn GitHub, in ${there.slug}:`, ...there.says].join("\n  "));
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
  if (there) {
    console.log("\n--- Purge: GitHub clean slate (issues, PRs, runs, branches) ---");
    job.changes += cleanGitHub(there, { dryRun });
  }
  console.log(`\n${job.changes} change(s)${dryRun ? " (dry run)" : ""}`);
}
