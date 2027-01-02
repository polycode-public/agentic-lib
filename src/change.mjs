// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Moves a target from what its pin says to what the running package lays. `init`, `update`, `add` and `remove` are this
// one step with other lists of parts. The whole plan is made first, and a refusal writes nothing.

import { isDeepStrictEqual } from "node:util";
import { applyWrites, readState, sha256 } from "./disk.mjs";
import { desiredFiles } from "./desired.mjs";
import { FACTS_FILE } from "./facts.mjs";
import { planHooks, setHooks } from "./git.mjs";
import { keepOwn } from "./keep.mjs";
import { MERGES } from "./merge/index.mjs";
import { adoptCommand, VERSION } from "./package.mjs";
import { withRequired } from "./parts.mjs";
import { PIN_FILE, pinBytes } from "./pin.mjs";
import { Refusal } from "./refusal.mjs";
import { stoppedByModules } from "./module-type.mjs";
import { KIT } from "./sets.mjs";
import { differsInUses, isAsLaid, keepUses, usesOf } from "./versions.mjs";

const plural = (number, word) => `${number} ${word}${number === 1 ? "" : "s"}`;

// `found` says that the repository had this text before the command came. It stays when the part goes.
// `uses` is the refs of the actions of a workflow as the package has them: a tool moves those in the file.
const recordOf = ({ path, kind, set, sha256, executable, bytes }, found = false) => ({
  ...(kind === "once" && { kind }),
  set,
  sha256,
  ...(executable && { executable }),
  ...(kind !== "once" && usesOf(path, bytes) && { uses: usesOf(path, bytes) }),
  ...(found && { found }),
});

class Plan {
  writes = [];
  files = new Map();
  blocked = [];
  own = [];
  changed = [];
  kept = [];
  // What --adopt replaces: [{ path, line }].
  adopted = [];

  constructor({ target, pin, adopt, again }) {
    this.again = again;
    this.sets = pin ? [KIT, ...pin.parts] : [];
    this.target = target;
    this.before = new Map(Object.entries(pin?.files ?? {}));
    this.adopt = adopt;
  }

  // A new text of the facts is the first write, so that a run that stops part-way can go on with an update.
  facts(text) {
    if (text === undefined) return;
    const bytes = Buffer.from(text);
    if (!this.read(FACTS_FILE).bytes?.equals(bytes)) this.writes.push({ path: FACTS_FILE, action: "replace", bytes });
  }

  once(want) {
    const { path } = want;
    const old = this.before.get(path);
    // The set is the one that has the file now: the set that laid it can have gone, and another part can name it too.
    if (old?.kind === "once") this.files.set(path, { ...old, set: want.set });
    if (!want.bytes) {
      // The set is new here, and the repository had the file first.
      if (!old && !this.sets.includes(want.set)) this.kept.push(path);
      return;
    }
    this.writes.push({ path, action: "add", bytes: want.bytes, executable: want.executable });
    this.files.set(path, recordOf(want));
  }

  // `text` is given for a file that the person asked for by name.
  lay(want, text) {
    if (want.kind === "once" && !text) {
      this.once(want);
      return;
    }
    const disk = this.read(want.path);
    if (disk.blocked) return;
    if (text) this.given(want, text, disk);
    else this[want.kind](want, disk);
  }

  // A text that the person asked for by name, for a file that is theirs once it is laid.
  given({ path, set }, bytes, disk) {
    const hash = sha256(bytes);
    this.files.set(path, { kind: "once", set, sha256: hash });
    if (disk.sha256 === hash) return;
    const isTheirs = !disk.absent && this.before.get(path)?.sha256 !== disk.sha256;
    if (isTheirs && this.adopt) this.adopted.push({ path });
    if (isTheirs && !this.adopt) this.own.push(path);
    else this.writes.push({ path, action: disk.absent ? "add" : "replace", bytes });
  }

  // Whether a laid workflow changed in the refs of its actions alone. A pin of 9.0.0 has no refs, so the new text stands for the old.
  isMoved({ path, bytes }, disk, old) {
    if (!old || disk.absent || disk.sha256 === old.sha256) return false;
    return old.uses ? isAsLaid(path, disk, old) : differsInUses(path, disk.bytes, bytes);
  }

  whole(want, disk) {
    const { path, executable } = want;
    const laid = this.before.get(path);
    const old = laid?.kind === "merge" ? undefined : laid;
    const isMoved = this.isMoved(want, disk, old);
    const bytes = isMoved ? keepUses(want.bytes, disk.bytes, old.uses) : want.bytes;
    const isSame = disk.bytes?.equals(bytes) ?? false;
    // After a new text the file is the kit's. A run that broke off before the pin also leaves files that count as found.
    const isFound = isSame && (laid ? laid.found === true : true);
    this.files.set(path, recordOf(want, isFound));
    if (disk.absent) this.writes.push({ path, action: "add", bytes, executable });
    else if (isSame) {
      if (disk.executable !== executable) this.writes.push({ path, action: "replace", bytes, executable });
    } else if (isMoved || old?.sha256 === disk.sha256 || (this.adopt && !old)) {
      if (!old) this.adopted.push({ path });
      this.writes.push({ path, action: "replace", bytes, executable });
    } else if (old) this.changed.push(path);
    else this.own.push(path);
  }

  // The line that names the person's files that stop when package.json gets the type "module" from the claims, if there is one.
  stoppedByType(claims, before = [], text = "{}") {
    const isType = ({ key, value }) => key.join() === "type" && value === "module";
    const isNew = claims.some(isType) && !before.some(isType) && !Object.hasOwn(JSON.parse(text), "type");
    return isNew ? stoppedByModules(this.target, Object.fromEntries(this.before)) : undefined;
  }

  merge(want, disk) {
    const { path, by, claims, sets } = want;
    const old = this.before.get(path);
    // A file that was the kit's whole file, and is still as laid, starts again from nothing.
    const text = disk.absent || (old?.sha256 && old.sha256 === disk.sha256) ? undefined : disk.bytes.toString("utf8");
    const base = old?.kind === "merge" ? old : {};
    const result = MERGES[by].merge(text, {
      want: claims,
      base: base.claims,
      found: base.found,
      adopt: this.adopt,
      path,
    });
    this.own.push(...result.own.map((line) => `${path}: ${line}`));
    this.adopted.push(...(result.replaced ?? []).map((line) => ({ path, line: `${path}: ${line}` })));
    this.changed.push(...result.changed.map((line) => `${path}: ${line}`));
    const stopped = path === "package.json" && this.stoppedByType(claims, base.claims, text);
    if (stopped && this.adopt) this.adopted.push({ path, line: stopped });
    else if (stopped) this.own.push(stopped);
    const created = base.created ?? text === undefined;
    this.files.set(path, {
      kind: "merge",
      by,
      sets,
      ...(created && { created }),
      claims,
      ...(result.found.length > 0 && { found: result.found }),
    });
    if (result.count > 0 || text === undefined) {
      this.writes.push({
        path,
        action: disk.absent ? "add" : "merge",
        bytes: Buffer.from(result.text),
        note: plural(result.count, "value"),
      });
    }
  }

  // A path of the old pin that the package no longer lays.
  gone(path, old, disk, partGoes) {
    if (disk.absent) return;
    if (old.kind === "merge") {
      const { text, empty, count } = MERGES[old.by].merge(disk.bytes.toString("utf8"), {
        want: [],
        base: old.claims,
        found: old.found,
        path,
      });
      if (empty && old.created) this.writes.push({ path, action: "delete" });
      else if (count > 0)
        this.writes.push({ path, action: "merge", bytes: Buffer.from(text), note: plural(count, "value") });
    } else if (old.kind === "once") {
      if (partGoes && disk.sha256 === old.sha256) this.writes.push({ path, action: "delete" });
    } else if (!isAsLaid(path, disk, old)) this.changed.push(path);
    else if (!old.found) this.writes.push({ path, action: "delete" });
  }

  read(path) {
    const disk = readState(this.target, path);
    if (disk.blocked) this.blocked.push(`${path}: ${disk.blocked}`);
    return disk;
  }

  refuse(missingFacts) {
    if (missingFacts.length > 0) throw new Refusal("Nothing is written: a fact is missing.", missingFacts);
    if (this.blocked.length > 0) throw new Refusal("Nothing is written: a path is not free.", this.blocked);
    if (this.changed.length > 0) {
      throw new Refusal(
        "Nothing is written: these changed after the kit laid them. Move each change to a file of your own. Then restore or delete the kit's copy, and run the command again.",
        this.changed,
      );
    }
    if (this.own.length > 0)
      throw new Refusal(
        "Nothing is written: these are yours, because the kit did not lay them. Move them, or replace them by --adopt.",
        [...this.own, ...(this.again ? [`To replace them, run: ${adoptCommand(this.target, this.again)}`] : [])],
      );
  }
}

// Whether the writes change what `npm install` brings, so that package-lock.json is behind.
function movesPackages(target, writes) {
  const write = writes.find(({ path }) => path === "package.json");
  if (!write?.bytes) return false;
  const tables = (bytes) => {
    const { dependencies = {}, devDependencies = {} } = JSON.parse(bytes ?? "{}");
    return [dependencies, devDependencies];
  };
  return !isDeepStrictEqual(tables(readState(target, write.path).bytes), tables(write.bytes));
}

// Gives the writes, in order, the new pin's files, and the parts with those that they require. With `dryRun` it writes
// nothing. `factsText` is a new text of the facts. With `asksForHooks`, hooks of the person stop it as their files do.
export function change({
  target,
  pin,
  parts: asked,
  adopt = false,
  dryRun = false,
  factsText,
  given = new Map(),
  again,
  asksForHooks = false,
}) {
  const parts = withRequired(asked);
  const { desired, missingFacts, facts } = desiredFiles({ target, parts, pin, factsText });
  const plan = new Plan({ target, pin, adopt, again });
  plan.facts(factsText);
  for (const want of desired.values()) plan.lay(want, given.get(want.path));
  const partsThatGo = (pin?.parts ?? []).filter((name) => !parts.includes(name));
  for (const [path, old] of plan.before) {
    if (desired.has(path)) continue;
    const disk = plan.read(path);
    if (!disk.blocked) plan.gone(path, old, disk, partsThatGo.includes(old.set));
  }
  const hooks = planHooks(target, plan.files, { adopt, asks: asksForHooks, dryRun });
  if (hooks.own) plan.own.push(hooks.own);
  plan.refuse(missingFacts);
  const bytes = pinBytes({ version: VERSION, parts, files: plan.files });
  const disk = readState(target, PIN_FILE);
  if (!disk.bytes?.equals(bytes))
    plan.writes.push({ path: PIN_FILE, action: disk.absent ? "add" : "replace", bytes, executable: false });
  const newPackages = movesPackages(target, plan.writes);
  const copies = keepOwn(target, plan.adopted, { dryRun });
  if (!dryRun) applyWrites(target, plan.writes);
  return {
    writes: plan.writes,
    kept: plan.kept,
    copies,
    files: plan.files,
    parts,
    facts,
    newPackages,
    hooks: [...hooks.lines, ...(hooks.set && !dryRun ? [setHooks(target)] : [])],
  };
}

export function printChange({ writes, kept, copies, files, hooks }, { dryRun, before }) {
  for (const { action, path, note } of writes) {
    const detail = note ? ` (${note})` : "";
    console.log(`${dryRun ? "would " : ""}${action} ${path}${detail}`);
  }
  for (const path of kept) console.log(`keep ${path}: it was here first, so the text of the kit is not in it`);
  for (const line of copies) console.log(line);
  for (const line of hooks) console.log(line);
  const step = before && before !== VERSION ? `${before} to ${VERSION}` : VERSION;
  console.log(
    `agentic-lib ${step}: ${plural(files.size, "file")}, ${plural(writes.length, "write")}${dryRun ? " (dry run, nothing is written)" : ""}`,
  );
}
