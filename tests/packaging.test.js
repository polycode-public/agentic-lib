// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2025-2026 Polycode Limited
import "../kit/test/kit/own-env.mjs";
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { dirname, join } from "path";
import { execSync } from "child_process";
import { partNames } from "../src/sets.mjs";

const ROOT = join(import.meta.dirname, "..");
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));

describe("package.json", () => {
  it("is the @polycode-public/agentic-lib package", () => {
    expect(pkg.name).toBe("@polycode-public/agentic-lib");
  });

  it("is version 9.x", () => {
    expect(pkg.version).toMatch(/^9\./);
  });

  it("is dual-licensed AGPL-3.0-only OR MIT", () => {
    expect(pkg.license).toBe("(AGPL-3.0-only OR MIT)");
  });

  it("says on npm what it is for and where its problems go, and has no module to import", () => {
    expect(pkg.keywords.length).toBeGreaterThanOrEqual(5);
    expect(pkg.homepage).toContain("polycode-public/agentic-lib");
    expect(pkg.bugs.url).toContain("polycode-public/agentic-lib/issues");
    expect([pkg.exports, pkg.main]).toEqual([undefined, undefined]);
  });

  it("is an ESM package on Node >= 24", () => {
    expect(pkg.type).toBe("module");
    expect(pkg.engines.node).toMatch(/24/);
  });

  it("no longer depends on the GitHub Copilot SDK", () => {
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    expect(deps["@github/copilot-sdk"]).toBeUndefined();
  });

  it("runtime deps are slimmed to smol-toml", () => {
    expect(Object.keys(pkg.dependencies)).toEqual(["smol-toml"]);
  });

  // The command that the kit names has --min-release-age=0, so a range would let in a version of today.
  it("names each runtime dependency at one exact version", () => {
    for (const [name, version] of Object.entries(pkg.dependencies))
      expect({ name, version }).toEqual({ name, version: expect.stringMatching(/^\d+\.\d+\.\d+$/) });
  });

  it("ships the transform workflow + content via files[]", () => {
    expect(pkg.files).toContain(".github/workflows/transform.yml");
    for (const folder of ["src/", "kit/", "parts/"]) expect(pkg.files).toContain(folder);
    expect(pkg.files).toContain("missions/");
    expect(pkg.files).toContain("seeds/");
    expect(pkg.files).toContain("components/");
  });

  it("exposes the agentic-lib bin", () => {
    expect(pkg.bin["agentic-lib"]).toBe("bin/agentic-lib.js");
  });
});

describe("npm pack --dry-run", () => {
  const packJson = JSON.parse(execSync("npm pack --dry-run --json", { cwd: ROOT, encoding: "utf8" }));
  const filePaths = packJson[0].files.map((f) => f.path);

  it("includes the bill of materials", () => {
    expect(filePaths).toContain("package.json");
    expect(filePaths).toContain("bin/agentic-lib.js");
    expect(filePaths).toContain(".github/workflows/transform.yml");
    expect(filePaths.some((p) => p.startsWith("missions/"))).toBe(true);
    expect(filePaths.some((p) => p.startsWith("seeds/"))).toBe(true);
    expect(filePaths.some((p) => p.startsWith("components/"))).toBe(true);
  });

  it("has no account number but those of the AWS documentation", () => {
    const EXAMPLES = ["000000000000", "111122223333", "123456789012"];
    const found = filePaths.flatMap((path) =>
      [...readFileSync(join(ROOT, path), "utf8").matchAll(/(?<=:)\d{12}(?=:)/g)]
        .filter(([number]) => !EXAMPLES.includes(number))
        .map(() => path),
    );
    expect(found).toEqual([]);
  });

  const textOf = (path) => readFileSync(join(ROOT, path), "utf8");

  // npm shows README.md, and a link to a file that is not in the package goes nowhere on the disk of a user.
  it("has each file that its documents link to", () => {
    const documents = filePaths.filter((path) => /^(?:README|MODELS|src\/README|parts\/README)\.md$/.test(path));
    const missing = documents.flatMap((path) =>
      [...textOf(path).matchAll(/\]\((?!https?:|#)([^)#\s]+)/g)]
        .map(([, link]) => join(dirname(path), link))
        .filter((link) => !filePaths.includes(link))
        .map((link) => `${path}: ${link}`),
    );
    expect(documents).toHaveLength(4);
    expect(missing).toEqual([]);
    expect(textOf("README.md")).not.toMatch(/(?<!\[)`(?:benchmarks\/|CONCEPT\.md)`/);
  });

  it("names in MODELS.md the four models of today", () => {
    const models = textOf("MODELS.md");
    const ids = new Set(models.match(/claude-(?:fable|opus|sonnet|haiku)-\d[\d-]*/g));
    expect([...ids].sort()).toEqual(["claude-fable-5-2", "claude-haiku-5-5", "claude-opus-5-6", "claude-sonnet-5-6"]);
  });

  it("has each part in the table of README.md", () => {
    const rows = [
      ...textOf("README.md")
        .split("## The parts")[1]
        .split("\n## ")[0]
        .matchAll(/^\| `([a-z-]+)`/gm),
    ];
    expect(rows.map(([, name]) => name)).toEqual(partNames());
  });

  it("has the licence of the package, or MIT, in each header", () => {
    const wrong = filePaths.flatMap((path) =>
      [...textOf(path).matchAll(/^(?:#|\/\/|<!--) SPDX-License-Identifier: (.+?)(?: -->)?$/gm)]
        .filter(([, licence]) => !["MIT", pkg.license].includes(licence))
        .map(([, licence]) => `${path}: ${licence}`),
    );
    expect(wrong).toEqual([]);
  });

  it("names in NOTICE each file with public sector information, and the address of its licence", () => {
    const notice = textOf("NOTICE");
    const files = filePaths.filter((path) => path !== "NOTICE" && textOf(path).includes("Open Government Licence"));
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((path) => !notice.includes(`\`${path}\``))).toEqual([]);
    expect(notice).toContain("https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/");
  });

  it("does not ship tests or the deleted engine", () => {
    expect(filePaths.filter((p) => p.startsWith("tests/"))).toEqual([]);
    expect(filePaths.filter((p) => p.startsWith("src/copilot/"))).toEqual([]);
  });
});
