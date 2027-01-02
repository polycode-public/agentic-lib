// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The kit as npm delivers it: `npm pack`, unpack, and run the command from there.

import "../kit/test/kit/own-env.mjs";
import { execFileSync, spawnSync } from "child_process";
import { cpSync, mkdirSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { partNames } from "../src/sets.mjs";
import { newFolder, newPackage, newRepository, readJson, removeFolders, ROOT, run, tree, write } from "./kit-world.js";

const PARTS = partNames();
const filesUnder = (folder) => Object.keys(tree(folder)).filter((path) => !path.endsWith(".DS_Store"));

// Gives the folder of the unpacked package, with its one runtime dependency beside it.
function packed(folder) {
  const place = newFolder("agentic-lib-packed-");
  const answer = execFileSync("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", place], {
    cwd: folder,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  execFileSync("tar", ["-xzf", join(place, JSON.parse(answer)[0].filename), "-C", place]);
  mkdirSync(join(place, "node_modules"));
  cpSync(join(ROOT, "node_modules/smol-toml"), join(place, "node_modules/smol-toml"), { recursive: true });
  return join(place, "package");
}

afterAll(removeFolders);

describe("the package with the fixture kit", () => {
  let from;
  let laid;
  beforeAll(() => {
    const source = newPackage();
    from = packed(source);
    laid = [source, from].map((folder) => {
      const repo = join(newFolder(), "same-name");
      mkdirSync(repo);
      spawnSync("git", ["init", "-q", repo]);
      expect(run(folder, "init", "--target", repo).code).toBe(0);
      expect(run(folder, "add", "extra", "--target", repo).code).toBe(0);
      expect(run(from, "check", "--target", repo).code).toBe(0);
      return tree(repo);
    });
  });

  it("lays the same files with the same modes as the source folder", () => {
    expect(laid[1]).toEqual(laid[0]);
  });

  it("lays the names that npm leaves out", () => {
    expect(Object.keys(laid[1])).toEqual(expect.arrayContaining([".gitignore", ".npmrc"]));
  });
});

describe("this package", () => {
  let from;
  beforeAll(() => {
    from = packed(ROOT);
  });

  it.each(["src", "kit"])("has every file of %s/", (folder) => {
    expect(filesUnder(join(from, folder))).toEqual(filesUnder(join(ROOT, folder)));
  });

  // The tests that a part lays are in its files/, so they are in the package.
  it("has every file of parts/, but for the tests that run here alone", () => {
    const isTestHere = (path) => PARTS.some((name) => path.startsWith(join(name, "test/")));
    expect(filesUnder(join(from, "parts"))).toEqual(
      filesUnder(join(ROOT, "parts")).filter((path) => !isTestHere(path)),
    );
  });

  const pinned = (repo) => readJson(repo, ".agentic-lib/kit.json").parts;
  const OWN = {
    "package.json": { name: "mine", scripts: { mine: "mine" }, devDependencies: { mine: "1.0.0" } },
    ".gitignore": "/mine\n",
    ".claude/settings.json": { permissions: { allow: ["Bash(mine:*)"], deny: ["Bash(mine:*)"] } },
  };

  describe.each([
    ["the source folder", () => ROOT],
    ["the packed tarball", () => from],
  ])("from %s", (_name, folder) => {
    it.each(PARTS)("adds and removes the part %s, and the tree is the same as before", (name) => {
      const repo = newRepository();
      write(repo, OWN);
      const step = (...args) => {
        const { code, out } = run(folder(), ...args, "--target", repo);
        expect({ code, out: code === 0 ? "" : out }).toEqual({ code: 0, out: "" });
      };
      step("init", "--adopt");
      const before = tree(repo);
      step("add", name);
      step("check");
      expect(pinned(repo)).toContain(name);
      step("remove", ...pinned(repo));
      expect(tree(repo)).toEqual(before);
      step("check");
    });
  });

  it("lays the kit in an empty repository, then each part, and check passes", () => {
    const repo = newRepository();
    expect(run(from, "init", "--target", repo).out).not.toContain("Defect");
    expect(run(from, "check", "--target", repo).code).toBe(0);
    for (const name of PARTS) {
      expect(run(from, "add", name, "--target", repo).out).toContain("agentic-lib ");
      expect(run(from, "check", "--target", repo).out).toContain("hold");
      expect(pinned(repo)).toContain(name);
    }
  });

  it("has no file in kit/ or parts/ that git ignores", () => {
    const paths = ["kit", "parts"].flatMap((folder) =>
      filesUnder(join(ROOT, folder)).map((path) => join(folder, path)),
    );
    const { status, stdout } = spawnSync("git", ["-C", ROOT, "check-ignore", "--no-index", ...paths], {
      encoding: "utf8",
    });
    expect({ status, stdout }).toEqual({ status: 1, stdout: "" });
  });
});
