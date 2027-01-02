// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Moves a target from what its pin says to what the running package lays. `init`, `update`, `add` and `remove` are this
// one step with other lists of parts. The whole plan is made first, and a refusal writes nothing.

import { applyWrites, readState } from "./disk.mjs";
import { desiredFiles } from "./desired.mjs";
import { FACTS_FILE } from "./facts.mjs";
import { useHooks } from "./git.mjs";
import { MERGES } from "./merge/index.mjs";
import { VERSION } from "./package.mjs";
import { withRequired } from "./parts.mjs";
import { PIN_FILE, pinBytes } from "./pin.mjs";
import { Refusal } from "./refusal.mjs";

const plural = (number, word) => `${number} ${word}${number === 1 ? "" : "s"}`;

const recordOf = ({ kind, set, sha256, executable }) => ({
  ...(kind === "once" && { kind }),
  set,
  sha256,
  ...(executable && { executable }),
});

class Plan {
  writes = [];
  files = new Map();
  blocked = [];
  own = [];
  changed = [];

  constructor({ target, pin, adopt }) {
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
    if (!want.bytes) return;
    this.writes.push({ path, action: "add", bytes: want.bytes, executable: want.executable });
    this.files.set(path, recordOf(want));
  }

  whole(want, disk) {
    const { path, bytes, executable } = want;
    const laid = this.before.get(path);
    const old = laid?.kind === "merge" ? undefined : laid;
    this.files.set(path, recordOf(want));
    if (disk.absent) this.writes.push({ path, action: "add", bytes, executable });
    else if (disk.sha256 === want.sha256) {
      if (disk.executable !== executable) this.writes.push({ path, action: "replace", bytes, executable });
    } else if (old?.sha256 === disk.sha256 || (this.adopt && !old))
      this.writes.push({ path, action: "replace", bytes, executable });
    else if (old) this.changed.push(path);
    else this.own.push(path);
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
    this.changed.push(...result.changed.map((line) => `${path}: ${line}`));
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
    } else if (disk.sha256 === old.sha256) this.writes.push({ path, action: "delete" });
    else this.changed.push(path);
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
        "Nothing is written: the kit did not lay these. Move them, or give --adopt to replace them.",
        this.own,
      );
  }
}

// Gives the writes, in order, the new pin's files, and the parts with those that they require. With `dryRun` it writes
// nothing. `factsText` is a new text of the facts.
export function change({ target, pin, parts: asked, adopt = false, dryRun = false, factsText }) {
  const parts = withRequired(asked);
  const { desired, missingFacts, facts } = desiredFiles({ target, parts, pin, factsText });
  const plan = new Plan({ target, pin, adopt });
  plan.facts(factsText);
  for (const want of desired.values()) {
    if (want.kind === "once") {
      plan.once(want);
      continue;
    }
    const disk = plan.read(want.path);
    if (!disk.blocked) plan[want.kind](want, disk);
  }
  const partsThatGo = (pin?.parts ?? []).filter((name) => !parts.includes(name));
  for (const [path, old] of plan.before) {
    if (desired.has(path)) continue;
    const disk = plan.read(path);
    if (!disk.blocked) plan.gone(path, old, disk, partsThatGo.includes(old.set));
  }
  plan.refuse(missingFacts);
  const bytes = pinBytes({ version: VERSION, parts, files: plan.files });
  const disk = readState(target, PIN_FILE);
  if (!disk.bytes?.equals(bytes))
    plan.writes.push({ path: PIN_FILE, action: disk.absent ? "add" : "replace", bytes, executable: false });
  if (!dryRun) applyWrites(target, plan.writes);
  return { writes: plan.writes, files: plan.files, parts, facts, hooks: useHooks(target, plan.files, dryRun) };
}

export function printChange({ writes, files, hooks }, { dryRun, before }) {
  for (const { action, path, note } of writes) {
    const detail = note ? ` (${note})` : "";
    console.log(`${dryRun ? "would " : ""}${action} ${path}${detail}`);
  }
  if (hooks) console.log(hooks);
  const step = before && before !== VERSION ? `${before} to ${VERSION}` : VERSION;
  console.log(
    `agentic-lib ${step}: ${plural(files.size, "file")}, ${plural(writes.length, "write")}${dryRun ? " (dry run, nothing is written)" : ""}`,
  );
}
