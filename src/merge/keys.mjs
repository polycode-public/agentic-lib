// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The merge of a JSON file by keys. A fragment claims each scalar value in it, and each item of each list in it. The
// consumer has every other key, and every other item of the same lists.
//
// A claim is { key: ["engines", "node"], value: ">=24" } or { key: ["permissions", "deny"], item: "Bash(rm:*)" }.
// A claim of a package under dependencies or devDependencies holds in each of the two, at its version or a later one.
// An item that is an object must have the kit's keys and values, and a list inside it may hold more items: the consumer
// can add a hook to the list of a matcher that the kit laid.

/* eslint-disable security/detect-object-injection -- each name that is written comes from a fragment of this package */

import { isDeepStrictEqual } from "node:util";
import { Refusal } from "../refusal.mjs";
import { isVersion, reaches } from "../versions.mjs";

export const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isEmpty = (value) => typeof value === "object" && value !== null && Object.keys(value).length === 0;
const nameOf = ({ key }) => key.join(".");
const sameKey = (a, b) => isDeepStrictEqual(a.key, b.key) && "value" in a && "value" in b;

export const show = (claim) =>
  "item" in claim
    ? `${nameOf(claim)} has ${JSON.stringify(claim.item)}`
    : `${nameOf(claim)} is ${JSON.stringify(claim.value)}`;

export function parse(text, path) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (error) {
    throw new Refusal(`${path} is not valid JSON: ${error.message}`);
  }
  if (!isObject(doc)) throw new Refusal(`${path} must hold one JSON object.`);
  return doc;
}

const docOf = (text, path) => (text === undefined ? {} : parse(text, path));

function claimsIn(object, above) {
  return Object.entries(object).flatMap(([name, value]) => {
    const key = [...above, name];
    if (isObject(value)) return claimsIn(value, key);
    return Array.isArray(value) ? value.map((item) => ({ key, item })) : [{ key, value }];
  });
}

export const claims = (text, path) => claimsIn(parse(text, path), []);

// Two fragments that claim one key with two values are a defect of the package.
export const clash = (all) =>
  all.find((claim, index) => all.slice(0, index).some((other) => sameKey(claim, other) && claim.value !== other.value));

function itemMatches(have, want) {
  if (Array.isArray(want))
    return Array.isArray(have) && want.every((item) => have.some((other) => itemMatches(other, item)));
  if (!isObject(want)) return have === want;
  if (!isObject(have) || Object.keys(have).length !== Object.keys(want).length) return false;
  return Object.entries(want).every(([name, value]) => Object.hasOwn(have, name) && itemMatches(have[name], value));
}

const childOf = (value, name) => (isObject(value) && Object.hasOwn(value, name) ? value[name] : undefined);

const valueAt = (doc, { key }) => key.reduce((value, name) => childOf(value, name), doc);
const both = (doc, claim) =>
  `${nameOf(claim)} is ${JSON.stringify(valueAt(doc, claim))}, and the kit has ${JSON.stringify(claim.value ?? [claim.item])}`;

const PACKAGES = ["dependencies", "devDependencies"];
const isPackage = ({ key }) => key.length === 2 && PACKAGES.includes(key[0]);

// The claim of a package at the table where the repository has it.
function placed(doc, claim) {
  if (!isPackage(claim) || valueAt(doc, claim) !== undefined) return claim;
  const other = { ...claim, key: [PACKAGES.find((name) => name !== claim.key[0]), claim.key[1]] };
  return valueAt(doc, other) === undefined ? claim : other;
}

// The claim of one package in the other table: a kit can move it from one to the other.
const samePackage = (a, b) => isPackage(a) && isPackage(b) && a.key[1] === b.key[1];

// "held", "absent", or "other" when the consumer has another value there.
function stateOf(doc, claim) {
  let value = doc;
  for (const name of claim.key) {
    if (value === undefined) return "absent";
    if (!isObject(value)) return "other";
    value = childOf(value, name);
  }
  if (value === undefined) return "absent";
  if (isPackage(claim)) return reaches(value, claim.value) ? "held" : "other";
  if ("value" in claim) return value === claim.value ? "held" : "other";
  if (!Array.isArray(value)) return "other";
  return value.some((item) => itemMatches(item, claim.item)) ? "held" : "absent";
}

function put(doc, claim) {
  let folder = doc;
  for (const name of claim.key.slice(0, -1)) {
    if (!isObject(childOf(folder, name))) folder[name] = {};
    folder = folder[name];
  }
  const last = claim.key.at(-1);
  if ("value" in claim) folder[last] = claim.value;
  else if (Array.isArray(childOf(folder, last))) folder[last].push(claim.item);
  else folder[last] = [claim.item];
}

// Takes the kit's part out of an item. What stays is the consumer's; undefined when nothing stays.
function withoutItem(have, want) {
  if (isDeepStrictEqual(have, want) || !isObject(have)) return undefined;
  const rest = { ...have };
  const lists = Object.keys(want).filter((name) => Array.isArray(want[name]));
  for (const name of lists)
    rest[name] = have[name].filter((item) => !want[name].some((other) => isDeepStrictEqual(item, other)));
  return lists.some((name) => rest[name].length > 0) ? rest : undefined;
}

function take(doc, claim) {
  const folders = [doc];
  for (const name of claim.key.slice(0, -1)) folders.push(folders.at(-1)[name]);
  const last = claim.key.at(-1);
  if ("value" in claim) delete folders.at(-1)[last];
  else {
    const list = folders.at(-1)[last];
    const index = list.findIndex((item) => itemMatches(item, claim.item));
    const rest = withoutItem(list[index], claim.item);
    list.splice(index, 1, ...(rest === undefined ? [] : [rest]));
  }
  // A list or an object that this left empty goes too.
  for (let depth = claim.key.length - 1; depth >= 0; depth--) {
    if (isEmpty(folders[depth][claim.key[depth]])) delete folders[depth][claim.key[depth]];
  }
}

const indentOf = (text) => text.match(/^([ \t]+)"/m)?.[1] ?? 2;

// A document as text, with the indent, the line ends and the last line end of the text that it comes from.
export function textOf(doc, text = "\n") {
  const end = text.endsWith("\n") ? "\n" : "";
  const written = JSON.stringify(doc, null, indentOf(text)) + end;
  return text.includes("\r\n") ? written.replaceAll("\n", "\r\n") : written;
}

const has = (list, claim) => list.some((other) => isDeepStrictEqual(other, claim));
const without = ({ adopted: _adopted, ...claim }) => claim;

// What to do for a claim of the package: "keep" the value, "put" the kit's, or stop because the value is the consumer's
// "own", or is one of the kit that the consumer "changed". `before` is the claim as it was laid. A value that the consumer had
// before the kit came has none: it is their own at each version of the kit.
function verdictOn(doc, claim, before, adopt) {
  const state = stateOf(doc, claim);
  if (state === "held") return "keep";
  if (state === "absent") return "put";
  if (before) return stateOf(doc, { ...before, key: claim.key }) === "held" ? "put" : "changed";
  return adopt ? "put" : "own";
}

// Whether a claim that goes takes its value along. The version of a package goes at each version, because a tool moves it. In the
// other table, or with no version, it is the choice of a person, and stays.
function goesWith(doc, claim) {
  if (stateOf(doc, claim) !== "held") return false;
  return !isPackage(claim) || valueAt(doc, claim) === claim.value || isVersion(valueAt(doc, claim));
}

// The claim that was laid for a wanted one: that of the same key, or of a package that the kit moves to the other table.
const laidAs = (wanted, base, want) =>
  base.find((other) => sameKey(other, wanted)) ??
  base.find((other) => samePackage(other, wanted) && !want.some((one) => sameKey(one, other)));

// Takes a package to the table of the new kit, with the version that the repository has. Gives the number of its changes.
function moveTable(doc, before, wanted) {
  if (!before || sameKey(before, wanted)) return 0;
  const value = valueAt(doc, before);
  if (value === undefined || valueAt(doc, wanted) !== undefined) return 0;
  take(doc, before);
  put(doc, { ...wanted, value });
  return 1;
}

// Whether a list has a claim, or the same package at another version or in the other table.
const isAmong = (list, claim) => has(list, claim) || list.some((other) => samePackage(other, claim));

const thoseThatGo = ({ want, base, found }) =>
  base.filter((claim) => !isAmong(want, claim) && !has(found, claim) && !want.some((other) => sameKey(other, claim)));

// Writes the kit's value, and names the one that it replaces when that is not the one that was laid.
function layValue(doc, claim, laid, result) {
  if (stateOf(doc, claim) === "other" && valueAt(doc, claim) !== laid?.value) result.replaced.push(both(doc, claim));
  put(doc, claim);
  result.count++;
}

// The claims of `want` that the consumer had first, for the pin.
const foundIn = (want, isFound, isGiven) =>
  want.filter(isFound).map((claim) => (isGiven(claim) ? { ...claim, adopted: true } : claim));

// Moves the text from the claims `base` to the claims `want`. `found` is the claims that the consumer had before the
// kit came; they stay when the kit goes. `own` and `changed` name the values that stop the command, and with `adopt`
// the kit's value wins over the consumer's own. `replaced` names it, and a version that was moved and is now too low.
// A package of `found` that the consumer gave by --adopt has `adopted`: the kit moves it from then on, and it stays when the kit goes.
export function merge(text, { want, base = [], found: before = [], adopt = false, path }) {
  const found = before.map(without);
  const doc = docOf(text, path);
  const result = { own: [], changed: [], replaced: [], count: 0 };
  // A package that the consumer had first is theirs also when the kit asks for a later version.
  const isFound = (claim) => isAmong(found, claim);
  const given = before.filter(({ adopted }) => adopted);
  const isGiven = (claim) => isAmong(given, claim);
  for (const claim of thoseThatGo({ want, base, found }).filter((one) => goesWith(doc, one))) {
    take(doc, claim);
    result.count++;
  }
  for (const wanted of want) {
    const isTheirs = isFound(wanted) && !isGiven(wanted);
    const laid = isTheirs ? undefined : laidAs(wanted, base, want);
    result.count += moveTable(doc, laid, wanted);
    const claim = placed(doc, wanted);
    const verdict = verdictOn(doc, claim, laid, adopt);
    if (verdict === "put") {
      if (isTheirs && isPackage(wanted) && stateOf(doc, claim) === "other") given.push(wanted);
      layValue(doc, claim, laid, result);
    } else if (verdict !== "keep") result[verdict].push(both(doc, claim));
    else if (!laid && !isFound(wanted) && !has(base, wanted)) found.push(wanted);
  }
  result.found = foundIn(want, isFound, isGiven);
  const changed = result.count > 0 || text === undefined;
  result.text = changed ? textOf(doc, text) : text;
  result.empty = isEmpty(doc);
  return result;
}

export function missing(text, wanted, path) {
  const doc = parse(text, path);
  return wanted
    .filter((claim) => stateOf(doc, placed(doc, claim)) !== "held")
    .map((claim) => `the kit's value is gone: ${show(claim)}`);
}
