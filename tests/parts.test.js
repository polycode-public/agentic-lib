// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The parts: their manifests, their catalogue, and `list`, `add` and `remove`.

import { readFileSync, rmSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CATALOGUE_FILE, packageCatalogue } from "../src/catalogue.mjs";
import { partNames, readPart } from "../src/sets.mjs";
import { newFolder, newPackage, read, readJson, removeFolders, ROOT, run, tree, write } from "./kit-world.js";

const PIN = ".agentic-lib/kit.json";

afterAll(removeFolders);

describe("the manifest of each part of this package", () => {
  // Each key that a part must have, with what is wrong with its value, if anything.
  const isLabelled = (secret) => /^[A-Z][A-Z0-9_]*: \S/.test(secret);
  const RULES = [
    ["summary", ({ summary }) => !summary && "is missing: one sentence that says what the part gives"],
    ["suits", ({ suits }) => suits.length === 0 && "is missing: the signs in an intent that the part suits"],
    ["proof", ({ proof }) => !proof && "is missing: one sentence that says how a person sees that the part works"],
    ["needs.cost", ({ needs }) => !needs.cost && "is missing: the cost of a month in words, or None."],
    [
      "needs.cost",
      ({ needs }) => needs.cost && !/(^None\b)|(\bmonth\b)/.test(needs.cost) && "has no unit: say it for a month",
    ],
    [
      "needs.secrets",
      ({ needs }) => !(needs.secrets ?? []).every(isLabelled) && "must have the form NAME: what it is for",
    ],
    ["requires", ({ requires }) => !requires.every((name) => partNames().includes(name)) && "names an unknown part"],
  ];

  const faultsOf = (name, part) =>
    RULES.map(([key, fault]) => [key, fault(part)])
      .filter(([, text]) => text)
      .map(([key, text]) => `parts/${name}/part.toml: ${key} ${text}`);

  it.each(partNames())("%s has every key that a session needs to choose it", (name) => {
    expect(faultsOf(name, readPart(name))).toEqual([]);
  });

  it("is named with the key that is missing or wrong", () => {
    const part = { ...readPart("engine"), proof: undefined, needs: { cost: "9 USD", secrets: ["the key"] } };
    expect(faultsOf("x", part)).toEqual([
      "parts/x/part.toml: proof is missing: one sentence that says how a person sees that the part works",
      "parts/x/part.toml: needs.cost has no unit: say it for a month",
      "parts/x/part.toml: needs.secrets must have the form NAME: what it is for",
    ]);
  });

  it("is in parts/README.md as it is now", () => {
    const now = readFileSync(join(ROOT, "parts/README.md"), "utf8");
    expect(now === packageCatalogue(), "parts/README.md is behind: run npm run catalogue").toBe(true);
  });
});

const manifest = (name, more = "") => `summary = "Gives ${name}."\n${more}`;
const PARTS = {
  base: { "part.toml": manifest("base"), "files/base.txt": "base\n" },
  page: {
    "part.toml": manifest(
      "page",
      `suits = ["a page.", "a form"]
proof = "The page answers."
requires = ["base"]
[needs]
secrets = ["PAGE_KEY: the key of the page"]
cost = "None."
`,
    ),
    "files/.claude/skills/look/SKILL.md": "---\nname: look\ndescription: Looks.\n---\n",
  },
  scan: { "part.toml": manifest("scan", 'requires = ["page"]\n'), "files/scan.txt": "scan\n" },
};

describe("a part that requires another", () => {
  let lib;
  let repo;
  const at = (command, ...args) => run(lib, command, ...args, "--target", repo);
  const pinned = () => readJson(repo, PIN).parts;
  function expectRefusal({ code, out }, before, ...texts) {
    expect(code).toBe(1);
    for (const text of texts) expect(out).toContain(text);
    expect(tree(repo)).toEqual(before);
  }

  beforeAll(() => {
    lib = newPackage({ parts: PARTS });
  });
  beforeEach(() => {
    repo = newFolder();
    at("init");
  });

  it("brings it, before itself, and says so", () => {
    const { code, lines } = at("add", "scan");
    expect(code).toBe(0);
    expect(lines.at(-1)).toBe("With them, because they are required: base, page.");
    expect(pinned()).toEqual(["base", "page", "scan"]);
    expect(at("check").code).toBe(0);
  });

  it("keeps it from a remove, and the message names who needs it", () => {
    at("add", "scan");
    const before = tree(repo);
    expectRefusal(at("remove", "base"), before, "page requires base", "scan requires base");
    expectRefusal(at("remove", "base", "page"), before, "scan requires page");
  });

  it("goes with it in one command, and the tree is the same as before", () => {
    const before = tree(repo);
    at("add", "scan", "extra");
    expect(at("remove", "scan", "base", "extra", "page").code).toBe(0);
    expect(tree(repo)).toEqual(before);
  });

  it("goes alone, and the command says what stays", () => {
    at("add", "scan");
    const { lines } = at("remove", "scan", "page");
    expect(lines.at(-1)).toBe("base stays, and no other part requires it.");
    expect(pinned()).toEqual(["base"]);
    expect(at("remove", "base").code).toBe(0);
  });

  it("comes with an update, when a new version requires it", () => {
    const older = newPackage({ parts: { ...PARTS, scan: { ...PARTS.scan, "part.toml": manifest("scan") } } });
    run(older, "add", "scan", "--target", repo);
    expect(pinned()).toEqual(["scan"]);
    expect(at("check").out).toContain("a part here requires base, page. Run update");
    expect(at("update").code).toBe(0);
    expect(pinned()).toEqual(["base", "page", "scan"]);
    expect(at("check").code).toBe(0);
  });

  it("changes nothing on a dry run of add and of remove", () => {
    const before = tree(repo);
    expect(at("add", "page", "--dry-run").lines).toContain("would add base.txt");
    expect(tree(repo)).toEqual(before);
    at("add", "page");
    const added = tree(repo);
    expect(at("remove", "page", "--dry-run").lines).toContain("would delete .claude/skills/look/SKILL.md");
    expect(tree(repo)).toEqual(added);
  });

  it("is not removed when it is not there, is unknown, is changed, or has no pin", () => {
    at("add", "base");
    let before = tree(repo);
    expectRefusal(at("remove", "page"), before, "Not added here: page. The parts here are: base.");
    expectRefusal(at("remove", "nope"), before, "Not added here: nope");
    write(repo, { "base.txt": "mine\n" });
    before = tree(repo);
    expectRefusal(at("remove", "base"), before, "base.txt");
    rmSync(join(repo, PIN));
    before = tree(repo);
    expectRefusal(at("remove", "base"), before, "Run init first");
    expectRefusal(at("remove", "engine"), before, 'nothing records what "add engine" laid here');
    expect(at("remove").code).toBe(2);
  });

  it("keeps a once file that a second part also names, until that part goes too", () => {
    const once = (name) => ({
      "part.toml": manifest(name, 'once = ["shared.toml"]\n'),
      "files/shared.toml": "a = 1\n",
    });
    const from = newPackage({ parts: { one: once("one"), two: once("two") } });
    repo = newFolder();
    const step = (...args) => expect(run(from, ...args, "--target", repo).code).toBe(0);
    step("init");
    const before = tree(repo);
    step("add", "one");
    step("add", "two");
    step("remove", "one");
    expect(read(repo, "shared.toml")).toBe("a = 1\n");
    step("remove", "two");
    expect(tree(repo)).toEqual(before);
  });

  it("is listed with the others, one line for each", () => {
    at("add", "page");
    expect(at("list").lines).toEqual([
      "base    added  Gives base.",
      expect.stringMatching(/^engine {2}- {6}\S/),
      "extra   -      Extra.",
      "page    added  Gives page. Requires base.",
      "scan    -      Gives scan. Requires page.",
    ]);
  });

  it("is in the catalogue of the repository from the first day, and moves when it is added", () => {
    const parts = () =>
      read(repo, CATALOGUE_FILE)
        .split(/^## /m)
        .slice(1)
        .map((text) => [text.split("\n")[0], [...text.matchAll(/^### (.*)$/gm)].map(([, name]) => name)]);
    expect(parts()).toEqual([
      ["Added here", []],
      ["On offer", ["base", "engine", "extra", "page", "scan"]],
    ]);
    at("add", "page");
    expect(parts()).toEqual([
      ["Added here", ["base", "page"]],
      ["On offer", ["engine", "extra", "scan"]],
    ]);
    expect(read(repo, CATALOGUE_FILE)).toContain(
      [
        "### page\n\nGives page.\n",
        "- **Suits an intent with:** a page; a form.",
        "- **Adds the parts:** `base`.",
        "- **Skills:** `/look`.",
        "- **Secrets:** `PAGE_KEY`: the key of the page.",
        "- **Cost:** None.",
        "- **Proof:** The page answers.",
      ].join("\n"),
    );
    write(repo, { [CATALOGUE_FILE]: "changed\n" });
    expect(at("check").out).toContain(`${CATALOGUE_FILE}: changed since the kit laid it`);
  });
});

describe("a defect in a manifest", () => {
  it.each([
    ["an unknown key", 'sumary = "a"\n', "unknown keys sumary"],
    ["an unknown need", '[needs]\nmoney = "a"\n', "[needs]: unknown keys money"],
    ["a text in place of a list", 'suits = "a"\n', "suits must be a list of texts"],
    ["a list in place of a text", 'summary = ["a"]\n', "summary must be a text"],
    ["an empty text", '[needs]\ncost = ""\n', "cost must be a text, and none is empty"],
    ["a part that does not exist", 'requires = ["nope"]\n', 'There is no part "nope"'],
  ])("stops the command at %s", (_name, text, cause) => {
    const lib = newPackage({ parts: { bad: { "part.toml": text } } });
    const repo = newFolder();
    run(newPackage(), "init", "--target", repo);
    const { code, out } = run(lib, "add", "bad", "--target", repo);
    expect(code).toBe(1);
    expect(out).toContain(cause);
  });
});
