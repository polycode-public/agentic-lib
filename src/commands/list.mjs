// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import { readOptions } from "../options.mjs";
import { readPin } from "../pin.mjs";
import { partNames, readPart } from "../sets.mjs";

export const help = [["list", "List the parts, and say which are added"]];

export function run(args) {
  const { target } = readOptions(args);
  const added = readPin(target)?.parts ?? [];
  const names = partNames();
  const width = Math.max(0, ...names.map((name) => name.length));
  for (const name of names) {
    const { summary = "", requires } = readPart(name);
    const also = requires.length > 0 ? ` Requires ${requires.join(", ")}.` : "";
    console.log(`${name.padEnd(width)}  ${added.includes(name) ? "added" : "-    "}  ${summary}${also}`);
  }
}
