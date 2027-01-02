// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// A tool of the repository raises the packages of package.json and the actions of the workflows. After that, `check` passes and
// `update` goes on and keeps what was raised.

import { rmSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { reaches } from "../src/versions.mjs";
import { newPackage, newRepository, read, readJson, removeFolders, ROOT, run, tree, write } from "./kit-world.js";

const PIN = ".agentic-lib/kit.json";
const FLOW = ".github/workflows/flow.yml";
const sha = (letter) => letter.repeat(40);
const flow = ({
  checkout = `${sha("a")} # v7`,
  node = `${sha("b")} # v7.1.0`,
  own = "v9",
  more = "",
} = {}) => `name: flow
jobs:
  call:
    uses: some/lib/.github/workflows/x.yml@${own}
  work:
    steps:
      - uses: actions/checkout@${checkout}
      - name: Node
        uses: "actions/setup-node@${node.replace(" ", '" ')}
      - uses: actions/checkout@${checkout}
      - run: echo {{folder}}
${more}`;
const packages = (one = "^2.1.0") => ({ scripts: { tools: "x" }, devDependencies: { one, "@two/three": "^1.0.0" } });
const part = (flowText, versions) => ({
  "part.toml": 'summary = "Tools."\n',
  [`files/${FLOW}`]: flowText,
  "files/package.json": versions,
});

let lib;
let next;
let moved;
let repo;
beforeAll(() => {
  lib = newPackage({ parts: { tools: part(flow(), packages()) } });
  const later = flow({ checkout: `${sha("c")} # v8`, node: `${sha("d")} # v7.2.0`, more: "      - run: new\n" });
  next = newPackage({ version: "9.1.0", parts: { tools: part(later, packages("^3.0.0")) } });
  const { scripts, devDependencies } = packages();
  const { one, ...others } = devDependencies;
  const tables = { scripts, dependencies: { one }, devDependencies: others };
  moved = newPackage({ version: "9.1.0", parts: { tools: part(flow(), tables) } });
});
beforeEach(() => {
  repo = newRepository();
  for (const args of [["init"], ["add", "tools"]]) expect(at(lib, ...args).code).toBe(0);
});
afterAll(removeFolders);

const at = (from, ...args) => run(from, ...args, "--target", repo);
const setPackages = (edit) => {
  const doc = readJson(repo, "package.json");
  edit(doc);
  write(repo, { "package.json": doc });
};
const filled = (text) => text.replace("{{folder}}", readJsonFact());
const readJsonFact = () => /folder = "(.*)"/.exec(read(repo, "repositories.toml"))[1];
function expectHeld(from = lib) {
  const before = tree(repo);
  expect(at(from, "check")).toMatchObject({ code: 0 });
  expect(at(from, "update").out).toContain(" 0 writes");
  expect(tree(repo)).toEqual(before);
}

describe("a version of a package", () => {
  it.each([
    ["^2.1.0", "^2.1.0", true],
    ["^2.1151.0", "^2.0.0", true],
    ["2.1151.0", "^2.0.0", true],
    ["~2.0.0", "^2.0.0", true],
    [">=2.5 <4", "^2.0.0", true],
    ["2.5 - 4", "^2.0.0", true],
    ["3.x", "^2.0.0", true],
    ["3", "^2.0.0", true],
    ["v10.0.0", "^9.9.9", true],
    ["2.0.10", "^2.0.9", true],
    ["2.1.0-rc.1", "^2.0.0", true],
    ["^1.9.9", "^2.0.0", false],
    ["2.0.0-rc.1", "^2.0.0", false],
    ["2", "^2.1.0", false],
    ["^1.0.0 || ^2.0.0", "^2.0.0", false],
    ["latest", "^2.0.0", true],
    ["*", "^2.0.0", true],
    ["", "^2.0.0", true],
    ["file:../one", "^2.0.0", true],
    ["github:some/one#v1", "^2.0.0", true],
    ["https://example.com/one-1.0.0.tgz", "^2.0.0", true],
    ["workspace:^1.0.0", "^2.0.0", true],
    ["npm:other@1.0.0", "^2.0.0", true],
    [2, "^2.0.0", false],
    [null, "^2.0.0", false],
  ])("%j for %s: %s", (have, want, expected) => expect(reaches(have, want)).toBe(expected));

  it.each(["^2.9.0", "2.1.0", "3.0.0", "file:../one", "*"])("%s holds, and update and --adopt keep it", (version) => {
    setPackages((doc) => (doc.devDependencies.one = version));
    expectHeld();
    expect(at(lib, "update", "--adopt").out).toContain(" 0 writes");
  });

  it("holds in the other table too, and nothing is written in the first one", () => {
    setPackages((doc) => {
      doc.dependencies = { one: "2.2.0" };
      delete doc.devDependencies.one;
    });
    expectHeld();
  });

  it("that is lower is named, and a package that is gone comes again", () => {
    setPackages((doc) => (doc.devDependencies.one = "2.0.9"));
    expect(at(lib, "check").out).toContain('the kit\'s value is gone: devDependencies.one is "^2.1.0"');
    expect(at(lib, "update").out).toContain('devDependencies.one is "2.0.9", and the kit has "^2.1.0"');
    setPackages((doc) => delete doc.devDependencies.one);
    expect(at(lib, "check").code).toBe(1);
    expect(at(lib, "update").out).toMatch(/^Before the next push, run: npm install$/m);
    expect(readJson(repo, "package.json").devDependencies.one).toBe("^2.1.0");
  });

  it("of another key stays a value that the kit has alone", () => {
    setPackages((doc) => (doc.scripts.tools = "y"));
    expect(at(lib, "check").code).toBe(1);
  });

  it("gives way to a later one that the package asks for, and is named with the way back", () => {
    setPackages((doc) => (doc.devDependencies.one = "2.9.0"));
    const { code, out } = at(next, "update");
    expect(code, out).toBe(0);
    expect(out).toContain('yours: package.json: devDependencies.one is "2.9.0", and the kit has "^3.0.0"');
    expect(out).toMatch(/^yours: .*package\.json/m);
    expect(out).toMatch(/^Before the next push, run: npm install$/m);
    expect(readJson(repo, "package.json").devDependencies).toEqual({ "one": "^3.0.0", "@two/three": "^1.0.0" });
    expect(at(next, "check").code).toBe(0);
  });

  it("stays when it is later than what the next package asks for, and then no install is asked for", () => {
    setPackages((doc) => (doc.devDependencies.one = "^3.4.0"));
    const { code, out } = at(next, "update");
    expect([code, out]).toEqual([0, expect.not.stringMatching(/npm install|yours:/)]);
    expect(readJson(repo, "package.json").devDependencies.one).toBe("^3.4.0");
  });

  it("that was moved goes with its part, and a choice that is no version stays", () => {
    setPackages((doc) => Object.assign(doc.devDependencies, { "one": "^2.9.0", "@two/three": "file:../three" }));
    expect(at(lib, "remove", "tools").code).toBe(0);
    expect(readJson(repo, "package.json").devDependencies).toEqual({ "@two/three": "file:../three" });
  });

  it("that the repository had before the part is never replaced without --adopt", () => {
    repo = newRepository();
    write(repo, { "package.json": { devDependencies: { one: "2.5.0" } } });
    for (const args of [["init"], ["add", "tools"]]) expect(at(lib, ...args).code).toBe(0);
    const before = tree(repo);
    const { code, out } = at(next, "update");
    expect(code).toBe(1);
    expect(out).toContain('package.json: devDependencies.one is "2.5.0", and the kit has "^3.0.0"');
    expect(out).toMatch(/run: npx .*@9\.1\.0 update --adopt/);
    expect(tree(repo)).toEqual(before);
    expect(at(next, "update", "--adopt").out).toContain('yours: package.json: devDependencies.one is "2.5.0"');
    expect(readJson(repo, "package.json").devDependencies.one).toBe("^3.0.0");
  });

  it("that the person gave by update --adopt is the kit's in a later update, and stays when the part goes", () => {
    repo = newRepository();
    write(repo, { "package.json": { devDependencies: { one: "2.5.0" } } });
    for (const args of [["init"], ["add", "tools"]]) expect(at(lib, ...args).code).toBe(0);
    expect(at(next, "update", "--adopt").code).toBe(0);
    expectHeld(next);
    const last = newPackage({ version: "9.2.0", parts: { tools: part(flow(), packages("^4.0.0")) } });
    const { code, out } = at(last, "update");
    expect(code, out).toBe(0);
    expect(readJson(repo, "package.json").devDependencies.one).toBe("^4.0.0");
    expectHeld(last);
    expect(at(last, "remove", "tools").code).toBe(0);
    expect(readJson(repo, "package.json").devDependencies).toEqual({ one: "^4.0.0" });
  });

  it.each([
    ["2.9.0", "2.9.0"],
    ["file:../one", "file:../one"],
    ["^2.1.0", "^2.1.0"],
  ])("%s goes to dependencies with the kit, and stays %s", (version, expected) => {
    setPackages((doc) => (doc.devDependencies.one = version));
    const { code, out } = at(moved, "update");
    expect([code, out]).toEqual([0, expect.not.stringContaining("yours:")]);
    const { dependencies, devDependencies } = readJson(repo, "package.json");
    expect([dependencies, devDependencies]).toEqual([{ one: expected }, { "@two/three": "^1.0.0" }]);
    expectHeld(moved);
    // A version goes with the part, and another choice of a person stays.
    expect(at(moved, "remove", "tools").code).toBe(0);
    expect(readJson(repo, "package.json").dependencies).toEqual(
      expected.startsWith("file:") ? { one: expected } : undefined,
    );
  });

  it("that the person had first stays in its table when the kit moves it", () => {
    repo = newRepository();
    write(repo, { "package.json": { devDependencies: { one: "2.5.0" } } });
    for (const args of [["init"], ["add", "tools"]]) at(lib, ...args);
    expect(at(moved, "update").code).toBe(0);
    expect(readJson(repo, "package.json")).toMatchObject({ devDependencies: { one: "2.5.0" } });
    expect(readJson(repo, "package.json").dependencies).toBeUndefined();
    expectHeld(moved);
    expect(at(moved, "remove", "tools").code).toBe(0);
    expect(readJson(repo, "package.json").devDependencies).toEqual({ one: "2.5.0" });
  });

  it("that the repository had before the part is no question, and stays when the part goes, also after an update", () => {
    repo = newRepository();
    write(repo, { "package.json": { devDependencies: { one: "3.3.0" } } });
    at(lib, "init");
    expect(at(lib, "add", "tools").code).toBe(0);
    expect(at(next, "update").code).toBe(0);
    expect(at(next, "remove", "tools").code).toBe(0);
    expect(readJson(repo, "package.json").devDependencies).toEqual({ one: "3.3.0" });
  });
});

describe("an action of a laid workflow", () => {
  const bump = { checkout: `${sha("e")} # v7.3.0`, node: `${sha("f")} # v9.0.0`, own: "v10" };

  it("holds at another commit or version, and update keeps it", () => {
    write(repo, { [FLOW]: filled(flow(bump)) });
    expectHeld();
    // An earlier one is the choice of a person, and the package did not move.
    write(repo, { [FLOW]: filled(flow({ checkout: `${sha("e")} # v6` })) });
    expectHeld();
  });

  it("holds when the comment goes or stays as it was", () => {
    for (const checkout of [sha("e"), `${sha("e")} # v7`]) {
      write(repo, { [FLOW]: filled(flow({ checkout })) });
      expectHeld();
    }
  });

  it.each([
    ["another line", (text) => text.replace("name: flow", "name: other")],
    ["another action", (text) => text.replace("actions/setup-node", "other/setup-node")],
    ["a branch in place of a commit", (text) => text.replace(`${sha("e")} # v7.3.0`, "main")],
    ["a tag in place of a commit", (text) => text.replace(`${sha("e")} # v7.3.0`, "v7")],
    ["one action less", (text) => text.replace(/ {6}- uses: actions\/checkout.*\n/, "")],
  ])("is a changed file with %s", (_name, edit) => {
    write(repo, { [FLOW]: edit(filled(flow(bump))) });
    expect(at(lib, "check").out).toContain(`${FLOW}: changed since the kit laid it`);
    const before = tree(repo);
    expect(at(lib, "update").code).toBe(1);
    expect(tree(repo)).toEqual(before);
  });

  it("gets the new text with the later ref of the two, and the next update is quiet", () => {
    write(repo, { [FLOW]: filled(flow(bump)) });
    expect(at(next, "update").code).toBe(0);
    // checkout: the package has v8. setup-node and the workflow: the repository has v9.0.0 and v10.
    const expected = flow({ ...bump, checkout: `${sha("c")} # v8`, more: "      - run: new\n" });
    expect(read(repo, FLOW)).toBe(filled(expected));
    expectHeld(next);
  });

  it("at two commits in one workflow keeps both, and a third place takes the ref of the package", () => {
    const two = (first, second, more = "") =>
      filled(flow({ more }))
        .replace(`actions/checkout@${sha("a")} # v7`, `actions/checkout@${first}`)
        .replace(`actions/checkout@${sha("a")} # v7`, `actions/checkout@${second}`);
    const [first, second, kits] = [`${sha("e")} # v7.3.0`, `${sha("f")} # v8`, `${sha("a")} # v7`];
    const third = "      - uses: actions/checkout@";
    const wider = newPackage({
      version: "9.1.0",
      parts: { tools: part(flow({ more: `${third}${kits}\n` }), packages()) },
    });
    write(repo, { [FLOW]: two(first, second) });
    expectHeld();
    expect(at(wider, "update").code).toBe(0);
    expect(read(repo, FLOW)).toBe(two(first, second, `${third}${kits}\n`));
    expectHeld(wider);
  });

  it("at one place alone keeps the other place, and one ref at each place goes to a new place too", () => {
    const wider = (ref) => filled(flow({ checkout: ref, more: `      - uses: actions/checkout@${ref}\n` }));
    const from = newPackage({
      version: "9.1.0",
      parts: { tools: part(flow({ more: `      - uses: actions/checkout@${sha("a")} # v7\n` }), packages()) },
    });
    const one = filled(flow()).replace(`${sha("a")} # v7`, `${sha("e")} # v7.3.0`);
    write(repo, { [FLOW]: one });
    expect(at(from, "update").code).toBe(0);
    expect(read(repo, FLOW).match(/checkout@\S+/g)).toEqual(["e", "a", "a"].map((letter) => `checkout@${sha(letter)}`));
    repo = newRepository();
    for (const args of [["init"], ["add", "tools"]]) at(lib, ...args);
    write(repo, { [FLOW]: filled(flow({ checkout: `${sha("e")} # v7.3.0` })) });
    expect(at(from, "update").code).toBe(0);
    expect(read(repo, FLOW)).toBe(wider(`${sha("e")} # v7.3.0`));
  });

  it("three times keeps the ref of each job, also when the package changes their order or takes one out", () => {
    const kits = `${sha("a")} # v7`;
    const jobOf = (job, ref) => `  ${job}:\n    steps:\n      - uses: actions/checkout@${ref}\n      - run: ${job}\n`;
    const text = (jobs, refs = {}) => ["jobs:\n", ...jobs.map((job) => jobOf(job, refs[job] ?? kits))].join("");
    const packageOf = (version, jobs) => newPackage({ version, parts: { tools: part(text(jobs), packages()) } });
    const first = packageOf("9.1.0", ["one", "two", "three"]);
    const refs = { two: `${sha("e")} # v6`, three: `${sha("f")} # v8` };
    for (const names of ["three one two", "one three", "two new three"]) {
      const jobs = names.split(" ");
      repo = newRepository();
      for (const args of [["init"], ["add", "tools"]]) expect(at(first, ...args).code).toBe(0);
      write(repo, { [FLOW]: text(["one", "two", "three"], refs) });
      const then = packageOf("9.2.0", jobs);
      expect(at(then, "update").code).toBe(0);
      expect(read(repo, FLOW)).toBe(text(jobs, refs));
      expectHeld(then);
    }
  });

  it("two times in one job keeps the ref of each step", () => {
    const line = (ref, path) => `      - uses: actions/checkout@${ref}\n        with:\n          path: ${path}\n`;
    const text = (...steps) => `jobs:\n  one:\n    steps:\n${steps.join("")}`;
    const kits = `${sha("a")} # v7`;
    const mine = `${sha("e")} # v8`;
    const [first, then] = [
      ["9.1.0", text(line(kits, "a"), line(kits, "b"))],
      ["9.2.0", text(line(kits, "b"), line(kits, "a"), line(kits, "c"))],
    ].map(([version, own]) => newPackage({ version, parts: { tools: part(own, packages()) } }));
    repo = newRepository();
    for (const args of [["init"], ["add", "tools"]]) expect(at(first, ...args).code).toBe(0);
    write(repo, { [FLOW]: text(line(mine, "a"), line(kits, "b")) });
    expect(at(then, "update").code).toBe(0);
    expect(read(repo, FLOW)).toBe(text(line(kits, "b"), line(mine, "a"), line(kits, "c")));
    expectHeld(then);
  });

  it("is not seen as moved with a pin that has no refs, when the new text has the same actions", () => {
    const pin = readJson(repo, PIN);
    delete pin.files[FLOW].uses;
    write(repo, { [PIN]: pin, [FLOW]: filled(flow(bump)) });
    expect(at(lib, "update").code).toBe(0);
    expect(read(repo, FLOW)).toBe(filled(flow(bump)));
    expectHeld();
  });

  it("goes with its part", () => {
    write(repo, { [FLOW]: filled(flow(bump)) });
    expect(at(lib, "remove", "tools").code).toBe(0);
    expect(tree(repo)[FLOW]).toBeUndefined();
  });
});

describe("the engine with no pin, after the pull requests of Dependabot", () => {
  const TEST = ".github/workflows/test.yml";
  const engine = (...args) => at(ROOT, "add", "engine", ...args);

  it("keeps the packages and the actions that were raised, and asks nothing", () => {
    repo = newRepository();
    expect(engine().code).toBe(0);
    setPackages((doc) => (doc.devDependencies.vitest = "99.0.0"));
    write(repo, { [TEST]: read(repo, TEST).replace(/(actions\/checkout@)\S+ # v\d+/, `$1${sha("e")} # v99`) });
    const before = tree(repo);
    expect(engine().code).toBe(0);
    expect(tree(repo)).toEqual(before);
    rmSync(join(repo, "package.json"));
    setPackagesTo({ devDependencies: { vitest: "0.1.0" } });
    expect(engine().out).toContain('devDependencies.vitest is "0.1.0"');
  });

  const setPackagesTo = (doc) => write(repo, { "package.json": doc });
});
