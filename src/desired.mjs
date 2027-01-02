// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// What the running package lays in one target: the files of the kit and of the parts, with the facts filled.

import { readFileSync } from "node:fs";
import { CATALOGUE_FILE, repositoryCatalogue } from "./catalogue.mjs";
import { readState, sha256 } from "./disk.mjs";
import { FACTS_FILE, Filler, firstFacts, parseFacts } from "./facts.mjs";
import { MERGES } from "./merge/index.mjs";
import { Refusal } from "./refusal.mjs";
import { combine, KIT, readKit, readPart } from "./sets.mjs";

// The facts come from the target. A target that never had the file gets the kit's template of it, and its facts are
// those of the filled template.
function factsFor(target, entries, pin, factsText) {
  if (factsText !== undefined) return parseFacts(factsText);
  const state = readState(target, FACTS_FILE);
  if (state.bytes) return parseFacts(state.bytes.toString("utf8"));
  const template = entries.get(FACTS_FILE);
  if (state.blocked || !template || pin?.files[FACTS_FILE]) return new Map();
  const first = new Filler(firstFacts(target));
  const text = first.fill(readFileSync(template.source), FACTS_FILE).toString("utf8");
  return new Map([...first.values, ...parseFacts(text)]);
}

function claimsOf({ path, by, fragments }, filler) {
  const { claims, clash, show } = MERGES[by];
  const all = fragments.flatMap((file) => claims(contentOf(file, filler).toString("utf8"), path));
  const wrong = clash(all);
  if (wrong)
    throw new Refusal(`Defect in the package: two fragments of ${path} differ on one key. The second: ${show(wrong)}`);
  const seen = new Set();
  return all.filter((claim) => {
    const text = JSON.stringify(claim);
    return !seen.has(text) && seen.add(text);
  });
}

function contentOf({ source, path, verbatim }, filler) {
  const bytes = readFileSync(source);
  return verbatim ? bytes : filler.fill(bytes, path);
}

// A map from each path to { path, kind, set, ... }: a whole file has its bytes, a merged file its claims. A `once` file
// that will not be laid is not read, so that it asks for no fact. `factsText` takes the place of the target's facts.
export function desiredFiles({ target, parts, pin, factsText }) {
  const entries = combine([readKit(), ...parts.map(readPart)]);
  const filler = new Filler(factsFor(target, entries, pin, factsText));
  const desired = new Map();
  for (const [path, entry] of entries) {
    if (entry.kind === "merge") {
      desired.set(path, {
        path,
        kind: "merge",
        by: entry.by,
        sets: entry.fragments.map(({ set }) => set),
        claims: claimsOf(entry, filler),
      });
      continue;
    }
    const { kind, set, executable } = entry;
    if (kind === "once" && (pin?.files[path]?.kind === "once" || !readState(target, path).absent)) {
      desired.set(path, { path, kind, set });
      continue;
    }
    const bytes = contentOf(entry, filler);
    desired.set(path, { path, kind, set, executable, bytes, sha256: sha256(bytes) });
  }
  const bytes = Buffer.from(repositoryCatalogue(parts));
  const catalogue = { path: CATALOGUE_FILE, kind: "whole", set: KIT, executable: false, bytes, sha256: sha256(bytes) };
  desired.set(CATALOGUE_FILE, catalogue);
  return { desired, missingFacts: filler.causes(), facts: filler.values };
}
