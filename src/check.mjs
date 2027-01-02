// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Compares a target with its pin and with the running package. Each cause is one line that starts with a path.

import { desiredFiles } from "./desired.mjs";
import { readState } from "./disk.mjs";
import { FACTS_FILE } from "./facts.mjs";
import { MERGES } from "./merge/index.mjs";
import { VERSION } from "./package.mjs";
import { withRequired } from "./parts.mjs";
import { PIN_FILE } from "./pin.mjs";
import { isAsLaid } from "./versions.mjs";

function causeOf(target, path, laid) {
  if (laid.kind === "once") return [];
  const disk = readState(target, path);
  if (disk.blocked) return [`${path}: ${disk.blocked}`];
  if (disk.absent) return [`${path}: missing`];
  if (laid.kind === "merge")
    return MERGES[laid.by].missing(disk.bytes.toString("utf8"), laid.claims, path).map((cause) => `${path}: ${cause}`);
  if (!isAsLaid(path, disk, laid)) return [`${path}: changed since the kit laid it`];
  return disk.executable === (laid.executable ?? false) ? [] : [`${path}: its executable bit changed`];
}

const isSame = (want, laid) => {
  if (want.kind === "once") return true;
  if (want.kind === "merge")
    return laid?.kind === "merge" && JSON.stringify(want.claims) === JSON.stringify(laid.claims);
  return laid?.sha256 === want.sha256 && (laid.executable ?? false) === want.executable;
};

export function check(target, pin) {
  const causes = Object.entries(pin.files).flatMap(([path, laid]) => causeOf(target, path, laid));
  if (pin.version !== VERSION)
    return [
      `${PIN_FILE}: it pins ${pin.version}, and this command is ${VERSION}. Run update, or run the pinned version`,
      ...causes,
    ];
  const absent = withRequired(pin.parts).filter((name) => !pin.parts.includes(name));
  if (absent.length > 0) causes.push(`${PIN_FILE}: a part here requires ${absent.join(", ")}. Run update`);
  const { desired, missingFacts } = desiredFiles({ target, parts: pin.parts, pin });
  causes.push(...missingFacts);
  if (missingFacts.length > 0) return causes;
  const paths = new Set([...desired.keys(), ...Object.keys(pin.files)]);
  for (const path of paths) {
    const want = desired.get(path);
    const laid = pin.files[path];
    if (want ? !isSame(want, laid) : laid.kind !== "once")
      causes.push(`${path}: the pin differs from the package, or from a fact of ${FACTS_FILE}. Run update`);
  }
  return causes;
}
