// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// The steps of bin/spawn-repository. Each one reads first what is there: GitHub, `main` on origin, and the folder beside this
// repository. So a run that stopped goes on, and a run after the end changes nothing. Each change of a `main` is one commit, made
// in a worktree of its own and pushed, so a push that fails leaves each checkout as it was.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { originOf, readRepositories } from "../repositories.mjs";
import { boardElsewhere, parseBoard, parseWaveSet } from "../state/board.mjs";
import { BRANCH_FORMAT, contentOn, fetchOrigin, gitIn, parseBranches } from "../state/checkout.mjs";
import { handoverPath, parseHandover } from "../state/handover.mjs";
import { withoutToken } from "../state/run.mjs";
import { readPools, readWorkers } from "../state/workers.mjs";
import { asSupervisor, boardIsIn, intentIsIn, hasNotYet, isTracking, moveDocuments, tableOf, withBoardLine, withNotYet, withoutNotYet, withTable } from "./move.mjs";

const MAIN = "refs/remotes/origin/main";
const MINUTES = { seconds: 20 * 60 };
const VERSION = "{{kit_version}}";
const KIT = `@polycode-public/agentic-lib@${VERSION}`;
const PIN = ".agentic-lib/kit.json";
const SETTINGS = ".github/github-settings.jsonc";
const FACTS = "repositories.toml";
const FROM = "Moved-From";

export class Refused extends Error {}

const textOr = (promise, other) => promise.catch(() => other);
const lines = (text) => text.split("\n").filter(Boolean);
// The names of files as git has them: with no -z it writes an accent as a number, in quotes.
const filesIn = (text) => text.split("\0").filter(Boolean);
const same = (one, other) => (one ?? "").toLowerCase() === (other ?? "").toLowerCase();
const readIn = (folder, path) => (existsSync(join(folder, path)) ? readFileSync(join(folder, path), "utf8") : null);
function writeIn(folder, path, content) {
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), content);
}

// What a program printed last, for a step that failed: git and the tests say the reason there.
const endOf = (error) => [error.message, ...lines(`${error.stdout ?? ""}\n${error.stderr ?? ""}`).slice(-25)].join("\n  ");

const npx = (run, folder, ...args) =>
  run("npx", ["-y", "--min-release-age=0", KIT, ...args, "--target", folder], MINUTES).catch((error) => {
    throw new Error(`agentic-lib ${args.join(" ")}: ${endOf(error)}`);
  });

// The answer of GitHub, null for 404. Every other failure is an error, because "not there" and "not read" are not the same.
async function ask(run, path) {
  try {
    return JSON.parse(await run("gh", ["api", path], { seconds: 60 }));
  } catch (error) {
    if (/HTTP 404|Not Found/.test(error.message)) return null;
    throw new Error(`GitHub did not answer for ${path}: ${error.message}`);
  }
}

// A file on the default branch at GitHub, or null. For a repository that has no checkout here.
async function fileOnGitHub(run, github, path) {
  const answer = await ask(run, `repos/${github}/contents/${path}`);
  return answer ? Buffer.from(answer.content, "base64").toString("utf8") : null;
}

const isLater = (one, other) => one.localeCompare(other, "en", { numeric: true }) > 0;

// One file of a commit, or null.
const fileAt = (run, folder, commit, path) => textOr(gitIn(run, folder)("show", `${commit}:${path}`), null);

// The tables of a text of repositories.toml.
function tablesOf(text) {
  const folder = mkdtempSync(join(tmpdir(), "facts-"));
  try {
    writeFileSync(join(folder, FACTS), text);
    return readRepositories(join(folder, FACTS));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
const tableFor = (text, github) => Object.values(tablesOf(text ?? "")).find((table) => table.name !== "supervisor" && same(table.github, github));

const isRunning = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return error.code === "EPERM";
  }
};

// The worktrees of a run that was killed. Each one can hold a board.
async function removeOldTrees(git) {
  const all = lines(await git("worktree", "list", "--porcelain")).filter((line) => line.startsWith("worktree ")).map((line) => line.slice("worktree ".length));
  for (const tree of all) {
    const [, pid] = basename(dirname(tree)).match(/^spawn-(\d+)-/) ?? [];
    if (!pid || isRunning(Number(pid))) continue;
    await textOr(git("worktree", "remove", "--force", tree));
    rmSync(dirname(tree), { recursive: true, force: true });
  }
}

// Brings the checkout of a person to `main` of origin, when it is on main. Answers why it did not go, or null. A session can have
// written there in the meantime, and its work stays.
async function follow(run, folder) {
  const git = gitIn(run, folder, MINUTES);
  await fetchOrigin(run, folder);
  if ((await git("branch", "--show-current")).trim() !== "main") return null;
  return git("merge", "-q", "--ff-only", MAIN).then(() => null, (error) => `${folder} is behind its main on origin, because another session wrote there (${error.message}). Look at git status and git log origin/main..main there. A row or a plan among it goes to the supervisor by hand`);
}

// Changes one branch of a repository with one commit on `base`. `write(tree)` gets a worktree of it, and `prove(tree)` runs before the
// commit. Answers false when nothing was to change. Another session of this computer can move `main` of origin while this runs, so a
// commit that was made from the documents of one commit has that one as its base: the push then fails, and nothing is lost.
async function commitOn(run, folder, { branch = "main", base = MAIN, message, write, prove = async () => {}, env }) {
  const git = gitIn(run, folder, MINUTES);
  const box = mkdtempSync(join(tmpdir(), `spawn-${process.pid}-`));
  const tree = join(box, basename(folder));
  await git("worktree", "add", "-q", "--detach", tree, base);
  try {
    const inTree = gitIn(run, tree, MINUTES);
    await write(tree);
    await inTree("add", "-A");
    if ((await inTree("status", "--porcelain")) === "") return false;
    await prove(tree);
    await inTree("commit", "-q", "-m", message);
    await gitIn(run, tree, { ...MINUTES, env })("push", "-q", "origin", `HEAD:refs/heads/${branch}`).catch((error) => {
      throw new Error(`the push to ${branch} of ${basename(folder)} failed, and no checkout changed: ${endOf(error)}`);
    });
  } finally {
    await textOr(git("worktree", "remove", "--force", tree));
    rmSync(box, { recursive: true, force: true });
  }
  await fetchOrigin(run, folder);
  return true;
}

// The documents have their form, and no file of the kit changed.
const proveIn = (run) => async (tree) => {
  await npx(run, tree, "check");
  for (const name of ["plans", "next-shape"]) {
    const file = `test/kit/${name}.test.mjs`;
    if (!existsSync(join(tree, file))) continue;
    await run(process.execPath, ["--test", join(tree, file)], MINUTES).catch((error) => {
      throw new Error(`${file} fails on the new documents: ${endOf(error)}`);
    });
  }
};

// The reasons not to take the board away from a repository that works on it now.
async function inMotion(run, { here, own, repositories }) {
  const reasons = [];
  const git = gitIn(run, here);
  if ((await git("status", "--porcelain")) !== "") reasons.push("there is work that is not committed. Commit it, or take it away: git status shows it");
  if ((await git("branch", "--show-current")).trim() !== "main") reasons.push("the checkout is not on main. The board moves from main: git switch main");
  else if ((await git("rev-parse", "HEAD")) !== (await git("rev-parse", MAIN))) reasons.push("main here is not main on origin. Run git pull --ff-only, or push what is not there yet");

  const files = filesIn(await git("ls-tree", "-z", "--name-only", MAIN)).filter((name) => /^WAVE_SET_.*\.md$/.test(name));
  const branches = parseBranches(await git("for-each-ref", `--format=${BRANCH_FORMAT}`, "refs/heads", "refs/remotes/origin"));
  const pulls = [];
  for (let page = 1; ; page++) {
    const found = await ask(run, `repos/${own.github}/pulls?state=open&per_page=100&page=${page}`);
    pulls.push(...(found ?? []));
    if ((found ?? []).length < 100) break;
  }
  for (const file of files) {
    const set = parseWaveSet(file, await fileAt(run, here, MAIN, file));
    const start = `claude/${file.slice("WAVE_SET_".length, -".md".length).toLowerCase().replaceAll("_", "-")}-`;
    const end = "Land the set, or stop it, and run this again";
    for (const { number, head } of pulls.filter(({ head: { ref } }) => ref.startsWith(start))) reasons.push(`${file} is in motion: pull request ${number} of ${head.ref} is open. ${end}`);
    for (const branch of branches.filter(({ name, ahead }) => ahead > 0 && name.replace(/^origin\//, "").startsWith(start))) {
      const ref = `refs/${branch.onOrigin ? "remotes" : "heads"}/${branch.name}`;
      if ((await textOr(contentOn(git, ref, MAIN), "no")) === "no") reasons.push(`${file} is in motion: the branch ${branch.name} has work that is not on main. ${end}`);
    }
    if (!/^on main/i.test(set.status ?? "")) for (const { wave, state } of set.waves.filter(({ state: now }) => /^(building|landed|gated)/.test(now ?? ""))) reasons.push(`${file} is in motion: ${wave} is "${state}". ${end}`);
  }

  for (const [name, pool] of Object.entries(readPools(here, repositories))) {
    const workers = await readWorkers(run, { here, repository: { worker_setup: "", ...repositories[name] }, pool, fetched: {} }, new Date());
    for (const [worker, { value, unknown }] of Object.entries(workers)) {
      const open = (value?.tasks ?? []).filter(({ status }) => status !== "done").map(({ task }) => task);
      if (!value) reasons.push(`the cloud worker ${worker} was not read: ${unknown.cause}`);
      else if (open.length) reasons.push(`the cloud worker ${worker} has a task: ${open.join(", ")}. Wait for its report, land it, and release the worker`);
      else if (value.lease) reasons.push(`the cloud worker ${worker} is leased to ${value.lease.coordinator}. Land its work, and release it`);
    }
  }
  return reasons;
}

// Makes the object that the program uses. `options` are those of the command line.
export async function makeSpawn(run, here, options) {
  const { direction, github: target, visibility, about, short: given, made } = options;
  const toSupervisor = direction === "supervisor";
  const git = gitIn(run, here);
  const name = target.split("/")[1];
  const folder = join(dirname(here), name);
  const inFolder = gitIn(run, folder, MINUTES);
  const origin = (await textOr(git("remote", "get-url", "origin"), "")).trim();
  const own = readRepositories(join(here, FACTS)).supervisor;
  const at = basename(here);
  const short = given ?? (toSupervisor ? at : name).toLowerCase().replace(/[^a-z0-9]/g, "");
  const record = join((await git("rev-parse", "--path-format=absolute", "--git-common-dir")).trim(), "spawn-repository.json");
  if (!originOf(here)) throw new Refused("this repository has no remote origin on GitHub, and the move ends with a push to it");
  const ownOnGitHub = await ask(run, `repos/${originOf(here)}`);
  if (!ownOnGitHub) throw new Refused(`GitHub has no ${originOf(here)}, which is origin here, or this sign-in cannot see it. Look with: gh auth status`);
  // A copy of a template has the facts of the template until somebody corrects them, and the move writes them in both repositories. A
  // repository with a new name has the old one in origin, and GitHub answers for the two with one name.
  if (![originOf(here), ownOnGitHub.full_name].some((one) => same(one, own.github))) {
    throw new Refused(`${FACTS} here names ${own.github}, and this repository is ${ownOnGitHub.full_name}. Correct that first, and bring it to main: npx -y --min-release-age=0 ${KIT} update --here`);
  }
  // repositories.toml starts with "public", also in a private repository, until somebody corrects it. So what GitHub says counts too.
  const isPrivate = ownOnGitHub.private || own.visibility !== "public";
  const ofProduct = { ...own, visibility: isPrivate ? "private" : "public" };
  // A repository that was made from a template gets its supervisor, or its build repository, from the same one.
  const template = options.template ?? ownOnGitHub.template_repository?.full_name;
  if (!template) throw new Refused("GitHub names no template that this repository was made from. Give one with --template <owner/name>. The README of agentic-lib names the one of the kit, under \"The six levels\": https://www.npmjs.com/package/@polycode-public/agentic-lib");
  // The same way to GitHub as this repository: https, ssh or the proxy of a cloud session.
  const address = origin.replace(/[^/:]+\/[^/]+?(\.git)?\/?$/, `${target}$1`);
  const build = toSupervisor ? { github: own.github, path: here, folder: at } : { github: target, path: folder, folder: name };
  const branch = `claude/spawn-${short}`;
  await fetchOrigin(run, here);

  const isThere = () => existsSync(folder);
  const started = () => (existsSync(record) ? JSON.parse(readFileSync(record, "utf8")) : {});
  const isOurs = () => same(started().github, target);

  // Where the work is: `first` is the half that gives the new repository all that it needs, and `second` the other repository.
  async function read() {
    const [next, facts] = await Promise.all([fileAt(run, here, MAIN, "NEXT.md"), fileAt(run, here, MAIN, FACTS)]);
    const board = boardElsewhere(next ?? "");
    const tables = tablesOf(facts ?? "");
    const is = { board, tables, alone: Object.keys(tables).every((table) => table === "supervisor"), first: false, second: false, waits: false };
    is.second = toSupervisor ? same(board?.github, target) : tableFor(facts, target) !== undefined;
    if (!toSupervisor && !is.second) is.waits = (await git("ls-remote", "origin", `refs/heads/${branch}`)) !== "";
    const isCloned = isThere() && same(originOf(folder), target);
    if (isCloned) await fetchOrigin(run, folder);
    // With no checkout here, GitHub says what is in the new repository: the folder can be gone, or on another computer.
    const there = (path) => (isCloned ? fileAt(run, folder, MAIN, path) : fileOnGitHub(run, target, path));
    // The line of a move that has not ended: another supervisor can have a table of this repository too, and no board of it.
    const isHalf = async () => tableFor(await there(FACTS), own.github) !== undefined && hasNotYet((await there("NEXT.md")) ?? "", at);
    is.first = toSupervisor ? await isHalf() : same(boardElsewhere((await there("NEXT.md")) ?? "")?.github, own.github);
    return is;
  }

  // What moves, from `main` of origin.
  let moving;
  async function documents() {
    if (moving) return moving;
    const from = (await git("rev-parse", MAIN)).trim();
    const files = filesIn(await git("ls-tree", "-r", "-z", "--name-only", from));
    const texts = {};
    for (const path of files.filter(isTracking)) texts[path] = await run("git", ["-C", here, "show", `${from}:${path}`], { encoding: "buffer" });
    const pin = JSON.parse((await fileAt(run, here, MAIN, PIN)) ?? "{}").files ?? {};
    const ofKit = new Set(Object.keys(pin).filter((path) => pin[path].kind === undefined && ["kit", "estate", "github-settings"].includes(pin[path].set)));
    const isKit = (path) => {
      if (ofKit.has(path)) return true;
      const inside = files.filter((file) => file.startsWith(`${path.replace(/\/$/, "")}/`));
      return inside.length > 0 && inside.every((file) => ofKit.has(file));
    };
    const exists = (path) => existsSync(join(here, path));
    moving = { from, files, ofKit, ...moveDocuments(texts, { short, folder: at, isKit, has: exists, exists }) };
    return moving;
  }

  async function refusals() {
    const is = await read();
    const reasons = [];
    const no = (...text) => reasons.push(text.join(" "));
    if (!/^[a-z][a-z0-9]*$/.test(short) || short === "supervisor") no(`"${short}" is no short name: give one of small letters and digits with --short`);
    if (is.second) return { is, reasons };
    if (is.board) no(`this repository has a supervisor already: its board is in ${is.board.github}`);
    else if (toSupervisor && !is.alone) no(`this repository is a supervisor already: ${FACTS} has ${Object.keys(is.tables).filter((table) => table !== "supervisor").join(", ")}. A supervisor gets a build repository: bin/spawn-repository plan build ...`);
    else if (!toSupervisor && is.alone) no(`this repository stands alone. Give it a supervisor first (bin/spawn-repository plan supervisor ...), and make the build repository there`);
    if (!toSupervisor && Object.hasOwn(is.tables, short)) no(`${FACTS} has a table [${short}] already: give another name with --short`);
    if (toSupervisor && isPrivate && visibility === "public") no(`this repository is private${own.visibility === "public" ? ` on GitHub, whatever ${FACTS} says` : ""}, and a public supervisor would show its board and its plans to everybody. Make the supervisor private`);
    if (toSupervisor && !is.board && is.alone) reasons.push(...(await inMotion(run, { here, own, repositories: is.tables })));
    const found = await ask(run, `repos/${target}`);
    is.onGitHub = found !== null;
    // GitHub answers for an old name with the repository that has a new one.
    if (found && !same(found.full_name, target)) {
      no(`${target} is the old name of ${found.full_name} on GitHub, and a new repository of that name would take its links away. Take another name`);
      return { is, reasons };
    }
    if (found && found.private !== (visibility === "private")) no(`${found.full_name} is ${found.private ? "private" : "public"} on GitHub, and the command says ${visibility}`);
    if (isThere() && !(found && same(originOf(folder), target))) no(`the folder ${folder} exists, and the checkout goes there. Move it away, or take another name`);
    if (is.first) return { is, reasons };

    const recent = found && Date.parse(found.created_at) >= Date.parse(started().at ?? 0) - 10 * 60 * 1000;
    if (found && !made && !(isOurs() && recent && same(found.template_repository?.full_name, template))) {
      no(`${found.full_name} exists on GitHub. Take another name. When you made it from the template for this, and nothing is in it yet, give --made`);
    }
    if (!found && made) no(`${target} is not on GitHub, or this sign-in cannot see it. Make it from the template first: https://github.com/${template}`);
    if (isThere() && found && same(originOf(folder), target)) reasons.push(...(await notEmpty()));
    if (!found) await refuseTemplate(no);
    // The last ones, because they take the longest: what fails here fails after GitHub made the repository.
    if (reasons.length === 0) await proveIn(run)(here).catch((error) => no(`the checks of this repository fail, and they run again on what moves. Correct this first: ${error.message}`));
    return { is, reasons };
  }

  // A copy of this template would not do, and GitHub makes it before anybody sees that.
  async function refuseTemplate(no) {
    const found = await ask(run, `repos/${template}`);
    if (!found) return no(`the template ${template} is not on GitHub, or this sign-in cannot see it. Give another one with --template`);
    if (found.is_template === false) return no(`${template} is no template on GitHub: its owner sets "Template repository" on its page of settings. Or give another one with --template`);
    const pin = JSON.parse((await fileOnGitHub(run, template, PIN)) ?? "null");
    if (!pin) return no(`the template ${template} has no ${PIN}, so it is no template of the kit. Give another one with --template`);
    if (isLater(pin.version, VERSION)) no(`the template ${template} has the kit at ${pin.version}, and this repository is at ${VERSION}. Bring this one there first: npx -y --min-release-age=0 ${KIT.replace(VERSION, pin.version)} update`);
  }

  // A repository that is no fresh copy of the template is the work of a person.
  async function notEmpty() {
    const names = lines(await textOr(inFolder("ls-tree", "--name-only", MAIN), ""));
    if (names.length === 0) return [`${folder} has no main of origin. A clone stopped there: delete the folder and run this again`];
    const facts = await fileAt(run, folder, MAIN, FACTS);
    if (!facts || !names.includes(".agentic-lib")) return [`${target} is no copy of a template of the kit: it has no ${FACTS} or no .agentic-lib/`];
    const rows = parseBoard((await fileAt(run, folder, MAIN, "NEXT.md")) ?? "").rows.length;
    const plans = names.filter((path) => /^(PLAN|WAVE_SET)_.*\.md$/.test(path)).length;
    return rows || plans || Object.keys(tablesOf(facts)).length > 1 ? [`${target} has work of its own on main: ${rows} rows, ${plans} plans. Take another name`] : [];
  }

  const supervisor = toSupervisor ? { folder: name, github: target } : { folder: at, github: own.github };

  // What each step writes, as lines for the person.
  async function describe({ is }) {
    const out = [];
    const block = (title, ...text) => out.push("", title, ...text.flat().map((line) => `  ${line}`));
    if (!is.first) {
      if (!is.onGitHub) block("On GitHub", `make ${target}, ${visibility}, from the template ${template}`);
      if (!isThere()) block("On this computer", `clone it to ${folder}`);
      const common = ["the facts of the repository and the files of the kit at version {{kit_version}}", "the part github-settings"];
      if (toSupervisor) {
        const { documents: list, rows } = await documents();
        block(
          `In ${target}, one commit on main`,
          "NEXT.md says at its top that the board here counts, until the last step. Then a second commit takes that line away",
          common,
          "the part estate",
          `${SETTINGS}: the settings of a repository that deploys nothing`,
          `${FACTS}: this table`,
          tableOf(short, ofProduct, at).trimEnd().split("\n").map((line) => `  ${line}`),
          `.claude/skills/orient-${short}/SKILL.md`,
          "CLAUDE.md: its section on the project says that it supervises",
          `INTENT.md: one line that names ../${at}/INTENT.md`,
          list.map(({ from, to, changed }) => `${from}${from === to ? "" : ` -> ${to}`}${changed ? `, ${changed} lines changed` : ""}`),
          `the board has ${rows.length} open rows, with the same labels in the same order${rows.length ? ":" : ""}`,
          rows.map((row) => `  ${row}`),
        );
      } else block(`In ${target}, one commit on main`, common, `NEXT.md: one line that names the board of ${own.github}`, "CLAUDE.md: the same line", isPrivate && visibility === "public" ? `both lines show the name ${own.github} to everybody, and nothing else of it` : []);
    }
    if (!toSupervisor && !is.second && !isPrivate && visibility === "private") block("Everybody can read this repository", `it is public, and ${target} is private. Its table and its skill show the name ${target} and the sentence on what it is. Each row and each plan for it that you write here is public too. To keep them private, build it under a private supervisor`);
    if (toSupervisor && !is.second) {
      const { documents: list } = await documents();
      block(`In ${own.github}, one commit on main, after that`, `NEXT.md: one line that names the board of ${target}, and no row`, "CLAUDE.md: the same line", !isPrivate && visibility === "private" ? `both lines show the name ${target} to everybody, and nothing else of it` : [], list.filter(({ from }) => from !== "NEXT.md").map(({ from }) => `delete ${from}. git keeps its history`));
    }
    if (!toSupervisor && !is.second && !is.waits) {
      block(`In ${own.github}, one commit on ${own.direct_to_main === "all" ? "main" : `the branch ${branch}`}, after that`, `${FACTS}: this table`, (await buildTable()).trimEnd().split("\n").map((line) => `  ${line}`), `.claude/skills/orient-${short}/SKILL.md`);
    }
    block("On GitHub, at the end", `the settings of ${target} by bin/github-settings, from its ${SETTINGS}`);
    if (toSupervisor && !is.second) await describeWhatStays(block, is);
    return out;
  }

  async function describeWhatStays(block, { tables }) {
    const { problems, files, ofKit, documents: list } = await documents();
    const count = (folderName) => files.filter((file) => file.startsWith(folderName)).length;
    const names = [...new Set(list.filter(({ from, to }) => from !== to || /^WAVE_SET_/.test(from)).map(({ from }) => basename(from)))];
    const grep = names.length ? lines(await textOr(git("grep", "-l", "-F", ...names.flatMap((one) => ["-e", one]), MAIN), "")) : [];
    const naming = grep.map((line) => line.slice(MAIN.length + 1)).filter((file) => !isTracking(file) && !ofKit.has(file));
    const pin = JSON.parse((await fileAt(run, here, MAIN, PIN)) ?? "{}");
    const ofBoard = (pin.parts ?? []).filter((part) => ["cloud-workers", "tick", "board-page", "relay"].includes(part));
    const path = handoverPath(tables.supervisor);
    const handover = path.startsWith("private/") ? readIn(here, path) : null;
    block(
      `Stays in ${own.github}`,
      "INTENT.md: it is the intent of the product. The supervisor reads it there",
      `measures/, ${count("measures/")} files: they measure this repository until the move. The supervisor starts its own`,
      "the product, its settings, its history, and the rules of your own in CLAUDE.md",
      existsSync(join(here, "private")) ? `private/, ${readdirSync(join(here, "private"), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length} files: git ignores it, so this program reads no more than the count, and copies nothing. What the supervisor needs of it, you copy by hand` : [],
      handover && !parseHandover(handover).empty ? `${path} is one of them, and it is not empty. Run /handover here first: it writes what is open in the rows and the plans` : [],
      own.board_page || ofBoard.includes("board-page") ? "the page of the board, at its address: it shows this board, which is then empty. /board makes the page of the supervisor" : "a page that /board published before: the supervisor makes its own with /board",
    );
    if (ofBoard.length) block("Yours afterwards", `add to the supervisor the parts that work on the board: ${ofBoard.join(", ")}. Until then they find an empty board here`);
    if (problems.length) block(`${problems.length} references do not work from the supervisor. They stay as they are`, problems.map(({ file, line, path: to, why }) => `${file}:${line} ${to}: ${why}`));
    if (naming.length) block(`${naming.length} files of the product name a document that moves. They stay as they are`, naming);
  }

  // The table of a new build repository, from what its template says.
  async function buildTable() {
    const facts = isThere() ? await fileAt(run, folder, MAIN, FACTS) : null;
    const values = facts ? tablesOf(facts).supervisor : { folder: name, direct_to_main: "docs", check: "npm run test:kit" };
    return tableOf(short, { ...values, github: target, visibility }, name);
  }

  async function makeRepository(say) {
    if (!(await ask(run, `repos/${target}`))) {
      writeFileSync(record, JSON.stringify({ github: target, direction, at: new Date().toISOString() }));
      const [owner] = target.split("/");
      await run("gh", ["api", "--method", "POST", `repos/${template}/generate`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `private=${visibility === "private"}`, "-F", "include_all_branches=false"], { seconds: 120 }).catch((error) => {
        throw new Error(`GitHub did not make ${target}: ${error.message}. Make it by hand at https://github.com/${template}/generate, and run this again with --made`);
      });
      say(`made ${target} on GitHub`);
    }
  }

  // A clone that is cut off leaves no folder with the name of the checkout.
  async function cloneIt(say) {
    if (isThere()) return;
    const part = join(dirname(folder), `.${name}.clone`);
    rmSync(part, { recursive: true, force: true });
    // GitHub answers before the copy has its first commit.
    for (let tries = 0; (await textOr(run("git", ["ls-remote", address, "refs/heads/main"], { seconds: 60 }), "")) === ""; tries++) {
      if (tries === 30) throw new Error(`${withoutToken(address)} has no main after a minute. Run this again`);
      await wait(2000);
    }
    await run("git", ["clone", "-q", address, part], MINUTES);
    await gitIn(run, part)("config", "core.hooksPath", ".githooks");
    renameSync(part, folder);
    say(`cloned it to ${folder}`);
  }

  // The facts, the kit at this version and the parts, in a worktree of the new repository.
  async function layKit(tree, ...parts) {
    await npx(run, tree, "update", "--here", "--folder");
    const facts = tablesOf(readIn(tree, FACTS)).supervisor;
    if (facts.visibility !== visibility) throw new Error(`GitHub did not say that ${target} is ${visibility}. Run this again`);
    await npx(run, tree, "add", ...parts);
  }
  const orient = (tree) => run(process.execPath, [join(tree, "bin/orient"), short, "--about", about], { seconds: 60 });

  async function writeSupervisor(tree) {
    const { documents: list } = await documents();
    await layKit(tree, "estate", "github-settings");
    const facts = readIn(tree, FACTS);
    if (!tableFor(facts, own.github)) writeIn(tree, FACTS, withTable(facts, tableOf(short, ofProduct, at)));
    writeIn(tree, SETTINGS, readIn(tree, SETTINGS).replace(/\{\s*"prod": \{[^{}]*\}\s*\}/, "{}"));
    const skill = `.claude/skills/orient-${short}/SKILL.md`;
    if (!existsSync(join(tree, skill))) await orient(tree);
    // NEXT.md is the last document of the list, and it still has the rows when the skill is written.
    writeIn(tree, skill, readIn(tree, skill).replace(/^\d+\. `[^`]*\/NEXT\.md`: .*\n/m, ""));
    writeIn(tree, "CLAUDE.md", asSupervisor(readIn(tree, "CLAUDE.md") ?? ""));
    if (!/^\*\*The intent is in\*\*/m.test(readIn(tree, "INTENT.md") ?? "")) writeIn(tree, "INTENT.md", intentIsIn(at));
    for (const { to, bytes } of list) writeIn(tree, to, bytes);
    writeIn(tree, "NEXT.md", withNotYet(readIn(tree, "NEXT.md"), at));
  }

  // From here on the board of the supervisor counts, and this takes away the line that said the opposite.
  async function endMove(say) {
    if (!isThere()) return;
    await fetchOrigin(run, folder);
    const next = (await fileAt(run, folder, MAIN, "NEXT.md")) ?? "";
    if (!hasNotYet(next, at)) return;
    await commitOn(run, folder, { message: `The board of ${own.github} counts here now`, write: (tree) => writeIn(tree, "NEXT.md", withoutNotYet(readIn(tree, "NEXT.md"), at)) });
    say(`the board in ${target} is the one that counts`);
  }

  // What a session wrote in this repository after its board went away, as one that worked here at the same time does.
  async function cameLater() {
    const files = filesIn(await git("ls-tree", "-r", "-z", "--name-only", MAIN)).filter((path) => isTracking(path) && !["NEXT.md", "sessions/HANDOVER.md"].includes(path));
    const rows = parseBoard((await fileAt(run, here, MAIN, "NEXT.md")) ?? "").rows.map(({ label }) => `the row ${label}`);
    const all = [...rows, ...files];
    return all.length ? [`${own.github} got ${all.join(", ")} after its board went to ${target}. Move that there by hand, and take it away here`] : [];
  }

  // The documents of this repository can change between the two halves. The supervisor gets them again while nobody worked there.
  async function followChanges(say) {
    const { from } = await documents();
    const before = (await inFolder("log", "-1", `--format=%(trailers:key=${FROM},valueonly)`, `--grep=^${FROM}: `, MAIN)).trim();
    if (!before) throw new Refused(`${target} has the table of this repository, and no commit of this program. Move the board by hand`);
    const changed = filesIn(await git("diff", "-z", "--name-only", "--no-renames", before, from)).filter(isTracking);
    if (changed.length === 0) return;
    const commit = (await inFolder("log", "-1", "--format=%H", `--grep=^${FROM}: `, MAIN)).trim();
    const there = filesIn(await inFolder("diff", "-z", "--name-only", "--no-renames", commit, MAIN)).filter(isTracking);
    if (there.length) throw new Refused(`both repositories changed their documents since the first half: here ${changed.join(", ")}, and in ${target} ${there.join(", ")}. Write the change of this repository in ${target} by hand, take it back here, and run this again`);
    await commitOn(run, folder, {
      message: `The documents of ${own.github}, which changed since the move began\n\n${FROM}: ${from}`,
      prove: proveIn(run),
      write: async (tree) => {
        for (const path of filesIn(await inFolder("ls-tree", "-r", "-z", "--name-only", MAIN)).filter(isTracking)) rmSync(join(tree, path));
        // With no board here, the supervisor keeps its own.
        writeIn(tree, "NEXT.md", withoutNotYet((await fileAt(run, folder, MAIN, "NEXT.md")) ?? "", at));
        await writeSupervisor(tree);
      },
    });
    say(`the supervisor has the documents that changed here: ${changed.join(", ")}`);
  }

  async function writeOld(tree) {
    const { documents: list } = await documents();
    for (const { from } of list) rmSync(join(tree, from));
    writeIn(tree, "NEXT.md", boardIsIn(supervisor));
    const rules = readIn(tree, "CLAUDE.md");
    if (rules !== null) writeIn(tree, "CLAUDE.md", withBoardLine(rules, supervisor));
  }

  async function writeBuild(tree) {
    await layKit(tree, "github-settings");
    writeIn(tree, "NEXT.md", boardIsIn(supervisor));
    writeIn(tree, "CLAUDE.md", withBoardLine(readIn(tree, "CLAUDE.md") ?? "", supervisor));
  }

  // Does what `is` says is not done. Answers the steps that are left for a person.
  async function apply({ is }, say) {
    const prove = proveIn(run);
    const left = [];
    await removeOldTrees(git);
    if (isThere()) await removeOldTrees(inFolder);
    const behind = async (checkout) => left.push(...[await follow(run, checkout)].filter(Boolean));
    if (!is.second) {
      if (!is.first) await makeRepository(say);
      await cloneIt(say);
    }
    if (!is.first && !is.second) {
      const reasons = await notEmpty();
      if (reasons.length) throw new Refused(reasons.join("\n"));
      const { from } = toSupervisor ? await documents() : {};
      await commitOn(run, folder, {
        message: toSupervisor ? `The supervisor of ${own.github}, with its board and its plans\n\n${FROM}: ${from}` : `A build repository of ${own.github}`,
        write: toSupervisor ? writeSupervisor : writeBuild,
        prove,
      });
      say(`${target} has everything on main`);
    } else if (toSupervisor && !is.second) await followChanges(say);
    if (!is.second) await behind(folder);

    if (!is.second && toSupervisor) {
      // The pre-push hook would run the check of the product for a picture of plans/, in a worktree with nothing installed. The commit
      // changes no file of the product, and `prove` ran.
      const { from } = await documents();
      await commitOn(run, here, { base: from, message: `The board and the plans are in ${target}`, write: writeOld, prove, env: { SKIP_PUSH_TESTS: "1" } });
      say(`${own.github} names ${target} as the place of its board`);
    } else if (!is.second && !is.waits) {
      const direct = own.direct_to_main === "all";
      const table = await buildTable();
      const write = async (tree) => {
        writeIn(tree, FACTS, withTable(readIn(tree, FACTS), table));
        await orient(tree);
      };
      await commitOn(run, here, { branch: direct ? "main" : branch, message: `The build repository ${target}`, write, prove });
      say(`${own.github} has the table [${short}] on ${direct ? "main" : branch}`);
      is.waits = !direct;
    }
    await behind(here);
    if (toSupervisor) {
      await endMove(say);
      if (isThere()) await behind(folder);
      left.push(...(await cameLater()));
    }
    if (is.waits && !is.second) left.push(`The table [${short}] is on the branch ${branch}, because ${FACTS} goes to main by a pull request: bin/merge open --head ${branch} --title "The build repository ${target}" --body-file <file>, then /auto-merge`);

    if (!existsSync(join(folder, "bin/github-settings"))) {
      left.push(`There is no checkout of ${target} with the part github-settings at ${folder}, so its settings were not read`);
      return left;
    }
    try {
      const text = await run(process.execPath, [join(folder, "bin/github-settings"), "apply", "--yes"], MINUTES);
      say(/^No difference to write/m.test(text) ? "the settings on GitHub are those of the file" : "wrote the settings on GitHub");
    } catch (error) {
      left.push(`The settings of ${target} are not all written (${endOf(error)}). In ${folder}: bin/github-settings plan, then bin/github-settings apply`);
    }
    return left;
  }

  return { refusals, describe, apply, short, build };
}
