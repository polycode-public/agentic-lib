// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// A part that imports a package names it in its package.json, or a part that it requires does. Else `npm install` in a new
// repository does not bring it, and the tests of that repository fail. tests/laid.mjs does not see it, because it links the
// node_modules of this package.

import { builtinModules } from "module";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { partNames, readPart } from "../src/sets.mjs";
import { ROOT, tree } from "./kit-world.js";

const COMMENT = /^\s*(?:\/\/|\*|\/\*)/;
const IMPORT = /(?:^|[\s;(])(?:import|from|import\()\s*["']([^"'.][^"']*)["']/g;
const nameOf = (specifier) =>
  specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");

function packagesIn(text) {
  const code = text.split("\n").filter((line) => !COMMENT.test(line));
  return code
    .flatMap((line) => [...line.matchAll(IMPORT)].map(([, specifier]) => specifier))
    .filter((specifier) => /^@?[a-z]/.test(specifier) && !/^[a-z]+:/.test(specifier))
    .map(nameOf)
    .filter((name) => !builtinModules.includes(name));
}

const withRequired = (name) => [name, ...readPart(name).requires.flatMap(withRequired)];
function declaredBy(name) {
  const file = join(ROOT, "parts", name, "files/package.json");
  const { dependencies = {}, devDependencies = {} } = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  return { ...dependencies, ...devDependencies };
}

describe("the npm packages of a part", () => {
  it.each(partNames())("%s names each one that its files import", (name) => {
    const files = tree(join(ROOT, "parts", name, "files"));
    const used = Object.entries(files)
      .filter(([path]) => /\.m?js$/.test(path))
      .flatMap(([, { text }]) => packagesIn(text));
    const declared = withRequired(name).flatMap((part) => Object.keys(declaredBy(part)));
    expect([...new Set(used)].filter((one) => !declared.includes(one))).toEqual([]);
  });

  // The .npmrc of the kit lets npm take a version when it is 14 days old. A range that starts at a newer one brings nothing.
  it.each(partNames())("%s takes them from the first version of their major", (name) => {
    const late = Object.entries(declaredBy(name)).filter(([one]) => /^(?:aws-cdk|constructs|@aws-sdk\/)/.test(one));
    for (const [one, range] of late) expect(range, one).toMatch(/^\^\d+\.0\.0$/);
  });

  it("is found in each form of an import, and not in a comment", () => {
    const text = `import a from "aws-cdk-lib/aws-iam";\nexport { b } from '@aws-sdk/lib-dynamodb';\nawait import("dynalite");\nimport "node:fs";\nimport "fs";\nimport c from "./c.mjs";\n// from "elsewhere"`;
    expect(packagesIn(text)).toEqual(["aws-cdk-lib", "@aws-sdk/lib-dynamodb", "dynalite"]);
  });
});
