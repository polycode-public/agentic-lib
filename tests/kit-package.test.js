// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The kit as npm delivers it: `npm pack`, unpack, and run the command from there.

import { execFileSync, spawnSync } from "child_process";
import { cpSync, mkdirSync, readdirSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newFolder, newPackage, readJson, removeFolders, ROOT, run, tree } from "./kit-world.js";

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

  it.each(["src", "kit", "parts"])("has every file of %s/", (folder) => {
    expect(filesUnder(join(from, folder))).toEqual(filesUnder(join(ROOT, folder)));
  });

  it("lays the kit in an empty repository, then each part, and check passes", () => {
    const repo = newFolder();
    expect(run(from, "init", "--target", repo).out).not.toContain("Defect");
    expect(run(from, "check", "--target", repo).code).toBe(0);
    for (const name of readdirSync(join(from, "parts")).filter((entry) => !entry.includes("."))) {
      expect(run(from, "add", name, "--target", repo).out).toContain("agentic-lib ");
      expect(run(from, "check", "--target", repo).out).toContain("hold");
      expect(readJson(repo, ".agentic-lib/kit.json").parts).toContain(name);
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
