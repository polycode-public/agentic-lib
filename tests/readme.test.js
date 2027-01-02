// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// README.md is the page of this package on npm. Its table of the parts has one line for each part. A line of a part that is
// not in parts/ is no fault, because the lines can come before the files of a part.

import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { partNames } from "../src/sets.mjs";

const README = readFileSync(join(import.meta.dirname, "../README.md"), "utf8");

// The names in the first column of the table under the heading "The parts".
function partsIn(text) {
  const [, section = ""] = /^## The parts\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(text) ?? [];
  return [...section.matchAll(/^\| `([^`]+)`/gm)].map(([, name]) => name);
}

describe("the table of the parts in README.md", () => {
  it.each(partNames())("has a line for %s", (name) => {
    expect(partsIn(README)).toContain(name);
  });

  it("has each part one time, in the order of the alphabet", () => {
    const names = partsIn(README);
    expect(names).toEqual([...new Set(names)].sort());
  });

  it("misses a part that stands in another section alone", () => {
    const text = "## The parts\n\n| `a` | x |\n\n## Other\n\n| `b` | x |\n";
    expect(partsIn(text)).toEqual(["a"]);
  });
});
