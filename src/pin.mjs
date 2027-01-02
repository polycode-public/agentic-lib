// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The pin .agentic-lib/kit.json is the record of what the command laid in a repository.

import { isAbsolute } from "node:path";
import { readState } from "./disk.mjs";
import { VERSION } from "./package.mjs";
import { Refusal } from "./refusal.mjs";

export const PIN_FILE = ".agentic-lib/kit.json";

const isInside = (path) =>
  !isAbsolute(path) && !path.includes("\\") && path.split("/").every((step) => !["", ".", ".."].includes(step));

export function readPin(target) {
  const state = readState(target, PIN_FILE);
  if (state.absent) return undefined;
  if (state.blocked) throw new Refusal(`${PIN_FILE}: ${state.blocked}`);
  let pin;
  try {
    pin = JSON.parse(state.bytes.toString("utf8"));
  } catch (error) {
    throw new Refusal(`${PIN_FILE} is not valid JSON: ${error.message}`);
  }
  if (
    typeof pin?.version !== "string" ||
    !Array.isArray(pin.parts) ||
    typeof pin.files !== "object" ||
    pin.files === null
  ) {
    throw new Refusal(`${PIN_FILE} must hold "version", "parts" and "files".`);
  }
  const outside = Object.keys(pin.files).filter((path) => !isInside(path));
  if (outside.length > 0) throw new Refusal(`${PIN_FILE} names paths outside the repository.`, outside);
  return pin;
}

export function requirePin(target) {
  const pin = readPin(target);
  if (!pin) throw new Refusal(`${PIN_FILE} is missing: the kit is not laid here. Run init.`);
  return pin;
}

// Whether version `a` comes before `b`. A version with a suffix, such as 9.1.0-rc.1, comes before the one without it.
export function isOlder(a, b) {
  const [left, right] = [a, b].map((version) => {
    const [numbers, suffix] = version.split(/-(.*)/);
    return { numbers, suffix: suffix ?? "~" };
  });
  const order = (one, two) => one.localeCompare(two, "en", { numeric: true });
  return (order(left.numbers, right.numbers) || (left.suffix < right.suffix ? -1 : 1)) < 0 && a !== b;
}

// `add` and `remove` change the parts and nothing else, so the kit must already be at the version that runs.
export function requireCurrentPin(target) {
  const pin = readPin(target);
  if (!pin) throw new Refusal(`${PIN_FILE} is missing: the kit is not laid here. Run init first.`);
  if (isOlder(VERSION, pin.version))
    throw new Refusal(
      `${PIN_FILE} pins ${pin.version}, and this command is ${VERSION}, which is older. Run ${pin.version}.`,
    );
  if (pin.version !== VERSION)
    throw new Refusal(`${PIN_FILE} pins ${pin.version}, and this command is ${VERSION}. Run update first.`);
  return pin;
}

export function pinBytes({ version, parts, files }) {
  const sorted = Object.fromEntries([...files].sort(([a], [b]) => (a < b ? -1 : 1)));
  return Buffer.from(`${JSON.stringify({ version, parts, files: sorted }, null, 2)}\n`);
}
