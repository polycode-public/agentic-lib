// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// bin/spawn-repository from end to end, with bare repositories and a stand-in for GitHub: both directions, each refusal, and a stop
// at each step.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseBoard, parseWaveSet } from "../../../kit/lib/state/board.mjs";
import { BOARD, FILES, filesOf, git, makeWorld, textAt, write } from "./world.mjs";

const TEMPLATE = ["--template", "maker/template"];
const ABOUT = ["--about", "a page with the hours of a shop"];
const UP = ["supervisor", "org/factory", "--private", ...ABOUT, ...TEMPLATE];
const DOWN = ["build", "org/shop", "--private", ...ABOUT, ...TEMPLATE];
const MOVED = ["PLAN_SERVER_v2.md", "PLAN_WEB.md", "WAVE_SET_BRENT.md", "plans/archive/PLAN_OLD.md", "plans/picture.png", "plans/strategy/PLAN_MONEY.md"];

const headsOf = (world, ...names) => names.map((name) => git(world.bare(name), "for-each-ref", "--format=%(refname) %(objectname)"));
const right = ({ status, text }, code = 0) => (assert.equal(status, code, text), text);
const rowsOf = (text) => parseBoard(text).rows.map(({ line, ...row }) => ({ ...row, text: text.split("\n")[line - 1] }));
// The whole check of a repository, and `check` of the kit.
function proved(world, folder) {
  right(world.run(folder, {}, "npm", "test"));
  world.agentic(folder, "check");
  assert.equal(git(folder, "status", "--porcelain"), "");
}

test("a repository with seven open rows gets a supervisor: each row is there before and after, and both pass their checks", () => {
  const world = makeWorld();
  write(world.here, "private/sessions/HANDOVER.md", "# Handover\n\n## 1. Running\n\n- the secret run\n");
  const plan = right(world.spawn("plan", ...UP));
  assert.match(plan, /private\/, 1 files: git ignores it/);
  assert.match(plan, /it is not empty\. Run \/handover here first/);
  assert.deepEqual([world.made(), existsSync(world.beside("factory"))], [[], false], "a plan writes nothing");

  right(world.spawn("apply", ...UP), 1);
  assert.deepEqual(world.made(), [], "apply with no --yes writes nothing");
  const said = right(world.spawn("apply", ...UP, "--yes"));
  // What the plan said is what apply says, and then does.
  assert.ok(said.startsWith(plan.trimEnd()), said);
  const [app, factory] = [world.bare("app"), world.bare("factory")];

  // Each row: its section, its place, its label and its fields. Two values change, and the texts below.
  const after = rowsOf(textAt(factory, "NEXT.md"));
  const before = rowsOf(BOARD);
  assert.equal(before.length, 7);
  const source = (text) => text && text.replace("PLAN_", "PLAN_APP_");
  assert.deepEqual(after.map(({ text, ...row }) => row), before.map(({ text, ...row }) => ({ ...row, source: source(row.source), repository: "app" })));
  const expected = BOARD.replaceAll("PLAN_", "PLAN_APP_")
    .replaceAll("**: supervisor.", "**: app.")
    .replace("bin/in supervisor", "bin/in app")
    .replace(/`(src\/|docs\/|data\/|\.github\/|INTENT)/g, "`../app/$1")
    .replace("`../app/src/map.js`", "`src/map.js`")
    .replace("](docs/", "](../app/docs/");
  assert.equal(textAt(factory, "NEXT.md"), expected);

  // Each document is there, and in no second place.
  assert.deepEqual(filesOf(app).filter((path) => MOVED.includes(path)), []);
  for (const path of MOVED) assert.ok(filesOf(factory).includes(path.replace("PLAN_", "PLAN_APP_")), path);
  assert.match(textAt(factory, "PLAN_APP_WEB.md"), /^> Keep src\/style\.css small, as PLAN_WEB\.md says\.$/m);
  const set = parseWaveSet("WAVE_SET_BRENT.md", textAt(factory, "WAVE_SET_BRENT.md"));
  assert.deepEqual(set.waves, [{ repository: "app", wave: "W1", state: "pending", tasks: ["WEB3", "WEB4"] }]);
  assert.deepEqual(readFileSync(join(world.beside("factory"), "plans/picture.png")), FILES["plans/picture.png"]);
  for (const path of ["INTENT.md", "measures/daily.jsonl", "src/hours.js"]) assert.equal(textAt(app, path), FILES[path], path);
  assert.doesNotMatch(git(factory, "log", "-p", "--all"), /the secret run/);
  assert.match(textAt(app, "NEXT.md"), /^\*\*The board is in\*\*: `\.\.\/factory\/NEXT\.md` of `org\/factory`\.$/m);
  assert.match(git(app, "log", "--format=%s", "--", "PLAN_WEB.md"), /first/);

  // The programs of the supervisor work on what came.
  const at = world.beside("factory");
  assert.match(right(world.run(at, {}, "bin/intent", "check")), /C1 open[\s\S]*WEB2 open/);
  assert.match(right(world.run(world.here, {}, "bin/intent")), /run bin\/intent in the supervisor/);
  for (const words of [[], ["--roadmap", "default"], ["--roadmap", "all"]]) assert.match(right(world.run(world.here, {}, "bin/state", "board", ...words)), /^- THE BOARD IS IN \.\.\/factory\/NEXT\.md of org\/factory\./);
  assert.doesNotMatch(right(world.run(at, {}, "bin/state", "board", "--roadmap", "all")), /THE BOARD IS IN/);
  assert.match(right(world.run(at, {}, "bin/paths", "check", "NEXT.md"), 1), /NEXT\.md:\d+ not found: src\/map\.js\nNEXT\.md: 0 lines to change, 1 paths not found/);
  assert.equal(right(world.run(at, {}, "bin/in", "app", "pwd")).trim(), world.here);
  assert.match(textAt(factory, ".claude/skills/orient-app/SKILL.md"), /`\.\.\/app` is `org\/app`: a page with the hours of a shop\.(?![\s\S]*\/NEXT\.md)/);
  assert.match(textAt(factory, "repositories.toml"), /^\[supervisor\][\s\S]*^github = "org\/factory"[\s\S]*^visibility = "private"[\s\S]*^\[app\]\nfolder = "app"\ngithub = "org\/app"/m);
  const { rulesets, environments } = world.settings("factory");
  assert.deepEqual([rulesets.length, environments], [1, []]);

  for (const folder of [world.here, at]) proved(world, folder);

  // A second run changes nothing, and the repository that has a supervisor gets no second one.
  const heads = headsOf(world, "app", "factory");
  const settings = world.settings("factory").writes.length;
  assert.match(right(world.spawn("apply", ...UP, "--yes")), /the settings on GitHub are those of the file/);
  assert.match(right(world.spawn("plan", ...UP.with(1, "org/second")), 1), /has a supervisor already: its board is in org\/factory/);
  assert.deepEqual([headsOf(world, "app", "factory"), world.made(), world.settings("factory").writes.length], [heads, ["org/factory"], settings]);
});

// Each refusal: what is wrong in the world, and the reason that the program gives.
const branchOf = (world, name, { push = true } = {}) => {
  git(world.here, "switch", "-q", "-c", name);
  write(world.here, "src/new.js", "1;\n");
  git(world.here, "add", "-A");
  git(world.here, "commit", "-q", "-m", "work");
  if (push) git(world.here, "push", "-q", "origin", name);
  git(world.here, "switch", "-q", "main");
};
const commit = (world, path, text, push = true) => {
  write(world.here, path, text);
  git(world.here, "add", "-A");
  git(world.here, "commit", "-q", "-m", "a change");
  if (push) git(world.here, "push", "-q", "origin", "main");
};
const withWorker = (world, { task, lease = null }) => {
  const facts = readFileSync(join(world.here, "repositories.toml"), "utf8");
  write(world.here, ".claude/skills/new-cloud-session/pool-supervisor.txt", "anvil\n");
  commit(world, "repositories.toml", `${facts.trimEnd()}\nworkers = "app-cloud"\nworker_setup = "package.json"\n`);
  const first = { pushedAt: null, branches: { totalCount: 0 }, setups: { nodes: [] }, tasks: task ? { text: `task: ${task}\n` } : null, lease: lease && { text: lease }, collab: null };
  world.set({ workers: { anvil: { first, second: { t0: null } } } });
};
const REFUSALS = {
  "work that is not committed": [(world) => write(world.here, "src/hours.js", "1;\n"), /not committed/],
  "a commit that is not on origin": [(world) => commit(world, "src/hours.js", "1;\n", false), /main here is not main on origin/],
  "a checkout on a branch": [(world) => git(world.here, "switch", "-q", "-c", "claude/x"), /not on main/],
  "a branch of a wave set on origin": [(world) => branchOf(world, "claude/brent-set"), /BRENT\.md is in motion: the branch origin\/claude\/brent-set/],
  "a branch of a wave set on this computer": [(world) => branchOf(world, "claude/brent-w01", { push: false }), /BRENT\.md is in motion: the branch claude\/brent-w01/],
  "a pull request of a wave set": [(world) => world.set({ pulls: ["claude/other", "claude/brent-set"] }), /BRENT\.md is in motion: pull request 2 of claude\/brent-set/],
  "a wave that is built": [(world) => commit(world, "WAVE_SET_BRENT.md", FILES["WAVE_SET_BRENT.md"].replace("State: pending", "State: building")), /W1 is "building"/],
  "a cloud worker with a task": [(world) => withWorker(world, { task: "web3" }), /the cloud worker anvil has a task: web3/],
  "a cloud worker that is leased": [(world) => withWorker(world, { lease: "leased: 2027-01-02T00:00:00Z\ncoordinator: brent\n" }), /anvil is leased to brent/],
  "a name that exists on GitHub": [() => {}, /org\/boss exists on GitHub/, ["org/boss", "--public"]],
  "a folder that exists": [(world) => mkdirSync(world.beside("factory")), /the folder .*\/factory exists/],
  "a repository that is a supervisor": [() => {}, /is a supervisor already: repositories\.toml has app/, [], "boss"],
  "a board that a public supervisor would show": [(world) => commit(world, "repositories.toml", readFileSync(join(world.here, "repositories.toml"), "utf8").replace('"public"', '"private"')), /would show its board/, ["org/factory", "--public"]],
  "a short name that no program can read": [() => {}, /"my-app" is no short name/, ["org/factory", "--private", "--short", "my-app"]],
};
for (const [what, [spoil, reason, [github = "org/factory", ...more] = [], name]] of Object.entries(REFUSALS)) {
  test(`refuses ${what}, and writes nothing`, () => {
    const world = makeWorld(name);
    spoil(world);
    const heads = headsOf(world, "app", "boss");
    const words = ["supervisor", github, ...(more.length ? more : ["--private"]), ...ABOUT, ...TEMPLATE];
    for (const verb of [["plan"], ["apply", "--yes"]]) assert.match(right(world.spawn(...verb, ...words), 1), reason);
    assert.deepEqual([headsOf(world, "app", "boss"), world.made()], [heads, []]);
  });
}

test("other work in motion is no reason to refuse: a branch of no wave set, and a worker with nothing to do", () => {
  const world = makeWorld();
  branchOf(world, "claude/other");
  withWorker(world, {});
  world.set({ pulls: ["claude/other"] });
  right(world.spawn("plan", ...UP));
});

test("a stop between the two halves: both repositories work, and the next run ends it", () => {
  const world = makeWorld();
  const [before] = headsOf(world, "app");
  const local = git(world.here, "rev-parse", "HEAD");
  world.lock("app");
  assert.match(right(world.spawn("apply", ...UP, "--yes"), 1), /the push to main of app failed[\s\S]*a rule of the server[\s\S]*Run the same command again/);
  assert.deepEqual([headsOf(world, "app")[0], git(world.here, "rev-parse", "HEAD"), git(world.here, "worktree", "list").split("\n").length], [before, local, 1]);
  assert.equal(parseBoard(textAt(world.bare("factory"), "NEXT.md")).rows.length, 7);
  for (const folder of [world.here, world.beside("factory")]) right(world.run(folder, {}, process.execPath, "--test", ...["plans", "next-shape", "skills"].map((name) => `test/kit/${name}.test.mjs`)));

  world.lock("app", false);
  const half = git(world.bare("factory"), "rev-parse", "main");
  assert.doesNotMatch(right(world.spawn("plan", ...UP)), /one commit on main\n/, "the first half is done");
  right(world.spawn("apply", ...UP, "--yes"));
  assert.equal(parseBoard(textAt(world.bare("app"), "NEXT.md")).rows.length, 0);
  // One commit more: it takes the line away that says which board counts.
  assert.deepEqual([git(world.bare("factory"), "rev-parse", "main~1"), git(world.bare("factory"), "diff", "--stat", "main~1", "main").includes("1 file changed, 2 deletions"), world.made()], [half, true, ["org/factory"]]);
});

test("a row that comes between the two halves is not lost, and a change on both sides is refused", () => {
  const row = "- [ ] **NEW1. Later.** It came between. **Owner**: Claude Code. **Repository**: supervisor.";
  const withRow = (text, one) => text.replace("## Machine-ask\n", `${one}\n\n## Machine-ask\n`);
  const half = () => {
    const world = makeWorld();
    world.lock("app");
    right(world.spawn("apply", ...UP, "--yes"), 1);
    world.lock("app", false);
    git(world.here, "rm", "-q", "plans/picture.png");
    commit(world, "NEXT.md", withRow(BOARD, row));
    return world;
  };
  const world = half();
  right(world.spawn("apply", ...UP, "--yes"));
  assert.deepEqual(parseBoard(textAt(world.bare("factory"), "NEXT.md")).rows.map(({ label }) => label), ["WEB2", "WEB4", "WEB3", "SRV1", "NEW1", "ACC1", "ACC2", "SRV2"]);
  assert.equal(filesOf(world.bare("factory")).includes("plans/picture.png"), false);

  const both = half();
  const there = both.beside("factory");
  writeFileSync(join(there, "NEXT.md"), withRow(readFileSync(join(there, "NEXT.md"), "utf8"), row.replace("NEW1", "NEW2").replace("supervisor", "app")));
  git(there, "commit", "-q", "-am", "theirs");
  git(there, "push", "-q", "origin", "main");
  const heads = headsOf(both, "app", "factory");
  assert.match(right(both.spawn("apply", ...UP, "--yes"), 1), /both repositories changed their documents/);
  assert.deepEqual(headsOf(both, "app", "factory"), heads);
});

test("a stop at each earlier step goes on, and no repository is made twice", () => {
  const world = makeWorld();
  world.set({ refuse: "generate" });
  assert.match(right(world.spawn("apply", ...UP, "--yes"), 1), /did not make org\/factory.*by hand.*--made/);
  world.set({ refuse: "after generate" });
  right(world.spawn("apply", ...UP, "--yes"), 1);
  assert.deepEqual(world.made(), ["org/factory"]);
  world.set({ refuse: null });
  world.lock("factory");
  assert.match(right(world.spawn("apply", ...UP, "--yes"), 1), /the push to main of factory failed/);
  world.lock("factory", false);
  right(world.spawn("apply", ...UP, "--yes"));
  assert.deepEqual(world.made(), ["org/factory"]);
  assert.equal(parseBoard(textAt(world.bare("factory"), "NEXT.md")).rows.length, 7);
});

test("a repository that a person made from the template is taken with --made, and one with work in it is not", () => {
  const make = (world) => right(world.run(world.here, {}, "gh", "api", "--method", "POST", "repos/maker/template/generate", "-f", "owner=org", "-f", "name=factory", "-F", "private=true"));
  const world = makeWorld();
  assert.match(right(world.spawn("plan", ...UP, "--made"), 1), /is not on GitHub/);
  make(world);
  assert.match(right(world.spawn("plan", ...UP), 1), /exists on GitHub.*--made/);
  right(world.spawn("apply", ...UP, "--made", "--yes"));
  assert.equal(parseBoard(textAt(world.bare("app"), "NEXT.md")).rows.length, 0);

  const other = makeWorld();
  make(other);
  const copy = other.beside("copy");
  git(other.here, "clone", "-q", other.bare("factory"), copy);
  write(copy, "PLAN_MINE.md", "# PLAN: mine\n");
  git(copy, "add", "-A");
  git(copy, "commit", "-q", "-m", "mine");
  git(copy, "push", "-q", "origin", "main");
  const heads = headsOf(other, "app", "factory");
  assert.match(right(other.spawn("apply", ...UP, "--made", "--yes"), 1), /has work of its own on main: 0 rows, 1 plans/);
  assert.deepEqual(headsOf(other, "app", "factory"), heads);
});

test("a supervisor gets a build repository: its table comes on a branch, and nothing of the board moves", () => {
  const world = makeWorld("boss");
  const board = textAt(world.bare("boss"), "NEXT.md");
  assert.match(right(world.spawn("plan", ...DOWN, "--short", "app"), 1), /has a table \[app\] already/);
  const said = right(world.spawn("apply", ...DOWN, "--yes"), 1);
  assert.match(said, /left: The table \[shop\] is on the branch claude\/spawn-shop.*\/auto-merge/);
  const [boss, shop] = [world.bare("boss"), world.bare("shop")];
  assert.match(textAt(shop, "NEXT.md"), /^\*\*The board is in\*\*: `\.\.\/boss\/NEXT\.md` of `org\/boss`\.$/m);
  assert.deepEqual(git(boss, "diff", "--name-only", "main", "claude/spawn-shop").split("\n"), [".claude/skills/orient-shop/SKILL.md", "repositories.toml"]);
  assert.match(git(boss, "show", "claude/spawn-shop:repositories.toml"), /\[shop\]\nfolder = "shop"\ngithub = "org\/shop"\nvisibility = "private"\n/);

  // A second run makes nothing again. After the merge, nothing is left.
  const heads = headsOf(world, "boss", "shop");
  right(world.spawn("apply", ...DOWN, "--yes"), 1);
  assert.deepEqual(headsOf(world, "boss", "shop"), heads);
  git(boss, "update-ref", "refs/heads/main", "claude/spawn-shop");
  right(world.spawn("apply", ...DOWN, "--yes"));
  git(world.here, "pull", "-q", "--ff-only");
  assert.equal(textAt(boss, "NEXT.md"), board);
  for (const folder of [world.here, world.beside("shop")]) proved(world, folder);
});

test("a supervisor whose files all go to main gets the table there, and one that stands alone gets no build repository", () => {
  const world = makeWorld("boss");
  commit(world, "repositories.toml", readFileSync(join(world.here, "repositories.toml"), "utf8").replace('"docs"', '"all"'));
  right(world.spawn("apply", ...DOWN, "--yes"));
  assert.match(textAt(world.bare("boss"), "repositories.toml"), /^\[shop\]$/m);
  assert.match(right(makeWorld().spawn("plan", ...DOWN), 1), /stands alone/);
});

test("the template is the one that this repository was made from, and with none the program asks for it", () => {
  const world = makeWorld();
  const words = UP.slice(0, -TEMPLATE.length);
  assert.match(right(world.spawn("plan", ...words), 1), /names no template.*--template/);
  const settings = world.settings("app");
  settings.repo.template_repository = { full_name: "maker/template" };
  writeFileSync(world.bare("app").replace("org/app.git", "org%app.json"), JSON.stringify(settings));
  assert.match(right(world.spawn("plan", ...words)), /from the template maker\/template/);
});

test("wrong words are refused with the use, and settings that GitHub refuses are a step that is left", () => {
  const world = makeWorld();
  for (const words of [["plan"], ["plan", ...UP, "--public"], ["plan", "supervisor", "factory", "--private", ...ABOUT], ["move", ...UP], ["plan", "supervisor", "org/factory", "--private"]]) assert.match(right(world.spawn(...words), 2), /usage:/);
  const fresh = world.settings("app");
  fresh.repo.permissions.admin = false;
  world.set({ fresh });
  assert.match(right(world.spawn("apply", ...UP, "--yes"), 1), /left: The settings of org\/factory are not all written/);
  assert.equal(parseBoard(textAt(world.bare("app"), "NEXT.md")).rows.length, 0);
});

// ─── What can be lost, and what can be seen ───

const ROW = "- [ ] **NEW1. Later.** It came between. **Owner**: Claude Code. **Repository**: supervisor.";
const withRow = (text, one = ROW) => text.replace("## Machine-ask\n", `${one}\n\n## Machine-ask\n`);
const labelsIn = (world, name) => parseBoard(textAt(world.bare(name), "NEXT.md") ?? "").rows.map(({ label }) => label);
const facts = (world, from, to) => commit(world, "repositories.toml", readFileSync(join(world.here, "repositories.toml"), "utf8").replace(from, to));
const onGitHub = (world, name, change) => {
  const file = world.bare(name).replace(`org/${name}.git`, `org%${name}.json`);
  const settings = JSON.parse(readFileSync(file, "utf8"));
  Object.assign(settings.repo, change);
  writeFileSync(file, JSON.stringify(settings));
};

test("a second session of this computer that pushes a row and a plan while the move runs loses neither", () => {
  const world = makeWorld();
  // It pushes from the same repository during the first half, so origin/main here has its commit when the second half starts.
  world.before("push", "factory", `cd ${world.here} && printf '%s' "$NEW_BOARD" > NEXT.md && printf '# PLAN: new\\n' > PLAN_NEW.md && git add -A && git commit -qm theirs && git push -q origin main`, { NEW_BOARD: withRow(BOARD) });
  assert.match(right(world.spawn("apply", ...UP, "--yes"), 1), /the push to main of app failed/);
  assert.ok(labelsIn(world, "app").includes("NEW1"), "the row is still on origin");
  right(world.spawn("apply", ...UP, "--yes"));
  assert.deepEqual([labelsIn(world, "factory").includes("NEW1"), filesOf(world.bare("factory")).includes("PLAN_APP_NEW.md"), labelsIn(world, "app")], [true, true, []]);
});

test("what a session writes here with no push stays, and the program says where it is", () => {
  const world = makeWorld();
  world.before("push", "app", `cd ${world.here} && printf '%s' "$NEW_BOARD" > NEXT.md`, { NEW_BOARD: withRow(BOARD) });
  const said = right(world.spawn("apply", ...UP, "--yes"), 1);
  assert.match(said, /left: .*is behind its main on origin, because another session wrote there/);
  assert.equal(readFileSync(join(world.here, "NEXT.md"), "utf8"), withRow(BOARD));
  // It comes to main all the same, and the next run still names it.
  git(world.here, "stash", "-q");
  git(world.here, "merge", "-q", "--ff-only", "origin/main");
  commit(world, "PLAN_LATE.md", "# PLAN: late\n");
  assert.match(right(world.spawn("apply", ...UP, "--yes"), 1), /left: org\/app got PLAN_LATE\.md after its board went to org\/factory/);
});

test("a private repository gets no public supervisor, also when its repositories.toml still says public", () => {
  const world = makeWorld();
  onGitHub(world, "app", { private: true, visibility: "private" });
  assert.match(right(world.spawn("apply", "supervisor", "org/factory", "--public", ...ABOUT, ...TEMPLATE, "--yes"), 1), /private on GitHub, whatever repositories\.toml says/);
  assert.deepEqual(world.made(), []);
  assert.doesNotMatch(right(world.spawn("plan", ...UP)), /to everybody/, "nobody else reads the line");
  right(world.spawn("apply", ...UP, "--yes"));
  assert.match(textAt(world.bare("factory"), "repositories.toml"), /^\[app\]\n(?:.*\n)*?visibility = "private"$/m);
});

test("the plan says what a pair of a public and a private repository shows to everybody", () => {
  const boss = makeWorld("boss");
  assert.match(right(boss.spawn("plan", ...DOWN)), /Everybody can read this repository\n.*org\/shop is private.*name org\/shop and the sentence/);
  assert.doesNotMatch(right(boss.spawn("plan", ...DOWN.with(2, "--public"))), /[Ee]verybody/);
  onGitHub(boss, "boss", { private: true, visibility: "private" });
  assert.match(right(boss.spawn("plan", ...DOWN.with(2, "--public"))), /both lines show the name org\/boss to everybody/);
  assert.match(right(makeWorld().spawn("plan", ...UP)), /both lines show the name org\/factory to everybody/);
});

const inTemplate = (world, edit) => {
  const copy = world.beside("template-copy");
  const bare = world.bare("app").replace("org/app.git", "maker/template.git");
  git(world.here, "clone", "-q", bare, copy);
  edit(copy);
  git(copy, "add", "-A");
  git(copy, "commit", "-q", "-m", "a change");
  git(copy, "push", "-q", "origin", "HEAD:main");
};
const BEFORE_THE_FIRST_WRITE = {
  "the facts of the template in a copy of it": [(world) => commit(world, "repositories.toml", readFileSync(join(world.here, "repositories.toml"), "utf8").replace("org/app", "maker/template")), /repositories\.toml here names maker\/template, and this repository is org\/app\. Correct that first.* update --here/],
  "an old name of a repository": [(world) => world.set({ renamed: { "org/factory": "org/boss" } }), /org\/factory is the old name of org\/boss/],
  "an old name, also with --made": [(world) => world.set({ renamed: { "org/factory": "org/boss" } }), /org\/factory is the old name of org\/boss/, "--made"],
  "a template that is not there": [() => {}, /the template maker\/none is not on GitHub/, "--template", "maker/none"],
  "a template with no kit": [(world) => inTemplate(world, (copy) => git(copy, "rm", "-rq", ".agentic-lib")), /has no \.agentic-lib\/kit\.json, so it is no template of the kit/],
  "a template with a later kit": [(world) => inTemplate(world, (copy) => writeFileSync(join(copy, ".agentic-lib/kit.json"), readFileSync(join(copy, ".agentic-lib/kit.json"), "utf8").replace(/"version": "[^"]+"/, '"version": "99.10.0"'))), /has the kit at 99\.10\.0, and this repository is at \d.*Bring this one there first: npx .*@99\.10\.0 update/],
  "a board that the checks refuse": [(world) => commit(world, "NEXT.md", BOARD.replace("## Blocked", "## Stuck")), /the checks of this repository fail[\s\S]*## Blocked appears 0 times/],
};
for (const [what, [spoil, reason, ...more]] of Object.entries(BEFORE_THE_FIRST_WRITE)) {
  test(`refuses ${what}, before GitHub makes a repository`, () => {
    const world = makeWorld();
    spoil(world);
    const heads = headsOf(world, "app");
    for (const verb of [["plan"], ["apply", "--yes"]]) assert.match(right(world.spawn(...verb, ...UP, ...more), 1), reason);
    assert.deepEqual([headsOf(world, "app"), world.made(), existsSync(world.beside("factory"))], [heads, [], false]);
  });
}

test("a run that lost the checkout of the supervisor between the halves goes on with the one on GitHub", () => {
  const world = makeWorld();
  world.lock("app");
  right(world.spawn("apply", ...UP, "--yes"), 1);
  world.lock("app", false);
  rmSync(world.beside("factory"), { recursive: true });
  rmSync(join(world.here, ".git/spawn-repository.json"));
  right(world.spawn("apply", ...UP, "--yes"));
  assert.deepEqual([labelsIn(world, "factory").length, labelsIn(world, "app"), world.made()], [7, [], ["org/factory"]]);
});

test("a picture in plans/ goes without the check of the product, and a name with an accent and a space comes along between the halves", () => {
  const world = makeWorld();
  facts(world, 'check = "npm test"', 'check = "false"');
  world.lock("app");
  right(world.spawn("apply", ...UP, "--yes"), 1);
  world.lock("app", false);
  commit(world, "plans/archive/PLAN_CAFÉ NOIR.md", "# PLAN: café\n");
  const { status, text } = world.run(world.here, { SKIP_PUSH_TESTS: "" }, process.execPath, join(world.here, "bin/spawn-repository"), "apply", ...UP, "--yes");
  assert.equal(status, 0, text);
  const moved = git(world.bare("factory"), "ls-tree", "-r", "-z", "--name-only", "main").split("\0");
  assert.ok(moved.includes("plans/archive/PLAN_APP_CAFÉ NOIR.md"));
});

// The whole move, ended by a signal after each of its writes in turn, and then run again. At each moment a reader knows which board
// counts, and each row is on it.
test("a signal after each write: one board counts at each moment, each row is on it, and the next run ends the move", () => {
  const ROWS = parseBoard(BOARD).rows.map(({ label }) => label);
  const ends = [];
  for (let count = 1; ; count++) {
    const world = makeWorld();
    world.stopAfter(count);
    const { status } = world.spawn("apply", ...UP, "--yes");
    const [app, factory] = ["app", "factory"].map((name) => (existsSync(world.bare(name)) ? textAt(world.bare(name), "NEXT.md") : null));
    const isGone = /^\*\*The board is in\*\*/m.test(app);
    const waits = /^\*\*Which board counts\*\*: until `\.\.\/app\/NEXT\.md` says that its board is here, that one counts/m.test(factory ?? "");
    ends.push([isGone, waits]);
    assert.deepEqual(parseBoard(isGone ? factory : app).rows.map(({ label }) => label), ROWS, `after write ${count}`);
    if (!isGone && parseBoard(factory ?? "").rows.length) assert.ok(waits, `both have the board after write ${count}, and no word says which one counts`);
    world.stopAfter(0);
    right(world.spawn("apply", ...UP, "--yes"));
    assert.deepEqual([labelsIn(world, "factory"), labelsIn(world, "app"), world.made()], [ROWS, [], ["org/factory"]], `after write ${count}`);
    assert.doesNotMatch(textAt(world.bare("factory"), "NEXT.md"), /Which board counts/);
    assert.equal(git(world.here, "rev-parse", "HEAD"), git(world.bare("app"), "rev-parse", "main"));
    assert.equal(git(world.here, "worktree", "list").split("\n").length, 1, "no worktree of the run that was killed stays");
    if (status === 0) break;
  }
  assert.ok(ends.some(([isGone, waits]) => !isGone && waits) && ends.some(([isGone, waits]) => isGone && waits), JSON.stringify(ends));
});

test("a copy of a template whose board is in a supervisor: bin/state says both, that the facts are of another repository and where the board is", () => {
  const world = makeWorld();
  const facts = readFileSync(join(world.here, "repositories.toml"), "utf8");
  write(world.here, "repositories.toml", facts.replace("org/app", "maker/template"));
  write(world.here, "NEXT.md", "# NEXT: the open work is in another repository\n\n**The board is in**: `../boss/NEXT.md` of `org/boss`.\n");
  for (const more of [[], ["--roadmap", "default"]]) {
    const text = right(world.run(world.here, {}, process.execPath, "bin/state", "board", ...more));
    assert.match(text, /^- THE BOARD IS IN \.\.\/boss\/NEXT\.md of org\/boss\./m);
    assert.match(text, /^bin\/state: repositories\.toml here names maker\/template, and origin is org\/app\./m);
  }
});
