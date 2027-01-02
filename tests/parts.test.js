// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The parts: their manifests, their catalogue, and `list`, `add` and `remove`.

import "../kit/test/kit/own-env.mjs";
import { spawnSync } from "child_process";
import { existsSync, readFileSync, rmSync, symlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CATALOGUE_FILE, packageCatalogue } from "../src/catalogue.mjs";
import { Filler } from "../src/facts.mjs";
import { partNames, readKit, readPart } from "../src/sets.mjs";
import {
  newFolder,
  newPackage,
  newRepository,
  read,
  readJson,
  removeFolders,
  ROOT,
  run,
  tree,
  write,
} from "./kit-world.js";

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
    repo = newRepository();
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
    repo = newRepository();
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

// The command fills a once file one time. The remote can come later, and then nobody corrects the name in the file.
it("no once file names the repository on GitHub, but for the facts themselves", () => {
  const files = [readKit(), ...partNames().map(readPart)].flatMap((set) => [...set.files.values()]);
  const wrong = files.filter(({ once, source }) => once && readFileSync(source, "utf8").includes("{{github}}"));
  expect(wrong.map(({ path }) => path)).toEqual(["repositories.toml"]);
});

it("the record of the AWS account asks for no name of another project", () => {
  expect(readFileSync(join(ROOT, "parts/aws/files/AWS_ACCOUNT.md"), "utf8")).not.toMatch(/^\|.*other projects.*\|/m);
});

// Node gives a module its real path, and keeps a symbolic link in argv. So a comparison of the two needs realpathSync, or a
// program that is started by a link does nothing and ends with 0.
describe("a program that asks whether it was started", () => {
  const FORM = 'existsSync(process.argv[1] ?? "") && import.meta.filename === realpathSync(process.argv[1])';
  const wrongIn = (text) =>
    text.split("\n").flatMap((line, index) => {
      const compares = line.includes("process.argv[1]") && line.includes("import.meta.");
      return compares && !line.includes(FORM) ? [index + 1] : [];
    });

  it.each(["kit", ...partNames().map((name) => `parts/${name}`)])("has the one form in %s", (folder) => {
    const found = Object.entries(tree(join(ROOT, folder)))
      .map(([path]) => path)
      .filter((path) => /\.(m?js|sh)$/.test(path) || !path.includes("."))
      .flatMap((path) => wrongIn(read(ROOT, join(folder, path))).map((line) => `${folder}/${path}:${line}`));
    expect(found).toEqual([]);
  });

  it("is found in another form", () => {
    expect(wrongIn(`if (${FORM}) {`)).toEqual([]);
    for (const wrong of [
      "if (process.argv[1] === import.meta.filename) {",
      "if (process.argv[1] === fileURLToPath(import.meta.url)) {",
      "if (import.meta.url === pathToFileURL(process.argv[1]).href) {",
    ])
      expect(wrongIn(wrong)).toEqual([1]);
  });
});

// What a person set for their own git and shell does not reach a test that imports own-env.mjs. A kit repository runs its tests
// before each push, so without it that person's push is refused.
describe("a test that starts a program", () => {
  const OWN = "test/kit/own-env.mjs";
  const LAID = ["kit", ...partNames().map((name) => `parts/${name}/files`)];
  const IMPORTS = /(?:^(?:import|export)\b(?:[^"';]*?\bfrom)?\s*"([^"]+)")|(?:\bimport\("([^"]+)"\))/gm;

  // The file that an import names, in this repository or, for a file that is laid, at its path there.
  function resolved(from, name) {
    const path = join(from, "..", name);
    if (existsSync(join(ROOT, path))) return path;
    const own = LAID.find((folder) => path.startsWith(`${folder}/`));
    const place = own && LAID.find((folder) => existsSync(join(ROOT, folder, path.slice(own.length + 1))));
    return place && join(place, path.slice(own.length + 1));
  }
  // Each file and each module of Node that a file reaches by its imports. `text` is for a file that is not there.
  function reached(path, text = read(ROOT, path), seen = new Set([path])) {
    for (const [, name, later] of text.matchAll(IMPORTS)) {
      const spec = name ?? later;
      const next = spec.startsWith(".") ? resolved(path, spec) : spec.replace(/^node:/, "");
      if (!next || seen.has(next)) continue;
      seen.add(next);
      if (/\.m?js$/.test(next) && spec.startsWith(".")) reached(next, read(ROOT, next), seen);
    }
    return seen;
  }
  const isOpen = (found) => found.has("child_process") && !found.has(`kit/${OWN}`);
  const TESTS = ["kit", "parts", "tests"].flatMap((folder) =>
    Object.keys(tree(join(ROOT, folder)))
      .map((path) => `${folder}/${path}`)
      .filter((path) => /\.test\.m?js$/.test(path) || ["tests/laid.mjs", "tests/installed.mjs"].includes(path)),
  );

  it("does not get the settings of the person: it imports own-env.mjs, or a file that does", () => {
    expect(TESTS.length).toBeGreaterThan(100);
    expect(TESTS.filter((path) => isOpen(reached(path)))).toEqual([]);
  });

  it("sees the same in the cloud, on a laptop and on a runner of GitHub, and a stand-in keeps what its test gave it", () => {
    const place = {
      AWS_ACCESS_KEY_ID: "a",
      AWS_PROFILE: "b",
      CLAUDE_CODE_REMOTE: "true",
      CLAUDECODE: "1",
      GITHUB_ACTIONS: "true",
      GH_TOKEN: "c",
      UV_NATIVE_TLS: "1",
      ANTHROPIC_BASE_URL: "d",
      GIT_DIR: "e",
    };
    const own = JSON.stringify(join(ROOT, "kit", OWN));
    const names = (more) => {
      const script = `await import(${own}); console.log(JSON.stringify(Object.keys(process.env)))`;
      const env = { PATH: process.env.PATH, PLAYWRIGHT_BROWSERS_PATH: "/browsers", ...place, ...more };
      return JSON.parse(
        spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", env }).stdout,
      );
    };
    const test = names();
    expect(Object.keys(place).filter((name) => test.includes(name))).toEqual([]);
    expect(test).toEqual(expect.arrayContaining(["PATH", "PLAYWRIGHT_BROWSERS_PATH", "OWN_ENV"]));
    const standIn = names({ OWN_ENV: "1" });
    expect(Object.keys(place).filter((name) => !standIn.includes(name))).toEqual(["GIT_DIR"]);
  });

  it("is found when it starts git by itself, by a file beside it or by a file of the kit", () => {
    const open = (path, ...names) =>
      isOpen(reached(path, names.map((name) => `import { x } from "${name}";\n`).join("")));
    expect(open("parts/film/test/new.test.mjs", "node:child_process")).toBe(true);
    expect(open("parts/film/test/new.test.mjs", "node:child_process", `../../../kit/${OWN}`)).toBe(false);
    expect(open("parts/film/test/new.test.mjs", "node:child_process", "./world.mjs")).toBe(false);
    expect(open("parts/tick/files/test/kit/new.test.mjs", "../../lib/state/run.mjs")).toBe(true);
    expect(open("parts/tick/files/test/kit/new.test.mjs", "../../lib/state/run.mjs", "./own-env.mjs")).toBe(false);
    expect(open("tests/new.test.js", "child_process")).toBe(true);
    expect(open("tests/new.test.js", "node:fs")).toBe(false);
  });
});

// Each one keeps its own licence and its own words. NOTICE names its source.
describe("a skill of a part that is not ours", () => {
  const SKILLS = "parts/design/files/.claude/skills";
  const wouldFill = (bytes) => {
    const filler = new Filler(new Map());
    return !filler.fill(bytes, "x").equals(bytes) || filler.causes().length > 0;
  };

  it.each(["frontend-design", "ui-ux-pro-max"])(
    "%s has its licence, and no {{name}} that the kit would fill",
    (name) => {
      const folder = join(ROOT, SKILLS, name);
      const paths = Object.keys(tree(folder));
      expect(paths).toContain("LICENSE.txt");
      expect(paths.filter((path) => wouldFill(readFileSync(join(folder, path))))).toEqual([]);
      expect(read(ROOT, "NOTICE")).toContain(`${SKILLS}/${name}/`);
    },
  );

  it("a name in double braces is found, and one with spaces inside is not", () => {
    expect(wouldFill(Buffer.from("a {{title}} b"))).toBe(true);
    expect(wouldFill(Buffer.from("a {{kit_version}} b"))).toBe(true);
    expect(wouldFill(Buffer.from("a {{ title }} b"))).toBe(false);
  });
});

describe("remove-examples", () => {
  const more = 'once = ["page.js", "server.js", "own.toml"]\nexamples = ["page.js", "server.js"]\n';
  const shop = {
    "part.toml": manifest("shop", more),
    "files/page.js": "page\n",
    "files/server.js": "server\n",
    "files/own.toml": "a = 1\n",
    "files/lib.js": "lib\n",
  };
  let lib;
  let repo;
  const at = (command, ...args) => run(lib, command, ...args, "--target", repo);
  beforeAll(() => {
    lib = newPackage({ parts: { shop } });
  });
  beforeEach(() => {
    repo = newRepository();
    at("init");
    at("add", "shop");
  });

  it("takes the examples, leaves the part, and neither check nor update brings them back", () => {
    const before = tree(repo);
    const { code, lines } = at("remove-examples");
    expect(code).toBe(0);
    expect(lines).toEqual(["delete page.js", "delete server.js", "Examples: 2 removed, 0 left."]);
    const rest = { ...before };
    for (const path of ["page.js", "server.js"]) delete rest[path];
    expect(tree(repo)).toEqual(rest);
    expect(at("check").code).toBe(0);
    at("update");
    expect(tree(repo)).toEqual(rest);
    expect(at("remove-examples").lines).toEqual(["Examples: 0 removed, 0 left."]);
  });

  it("leaves an example that the person changed, and names it", () => {
    write(repo, { "page.js": "mine\n" });
    const { code, lines } = at("remove-examples");
    expect(code).toBe(0);
    expect(lines).toContain("page.js: you changed it, so it stays");
    expect(read(repo, "page.js")).toBe("mine\n");
    expect(existsSync(join(repo, "server.js"))).toBe(false);
    expect(at("check").code).toBe(0);
  });

  it("writes nothing on a dry run", () => {
    const before = tree(repo);
    expect(at("remove-examples", "--dry-run").out).toContain("would delete page.js");
    expect(tree(repo)).toEqual(before);
  });

  // Each import of a file that is not there, in the folders of the journeys and the films.
  const lostImports = (here) =>
    Object.keys(tree(here))
      .filter((path) => /^(films|behaviour|site)\/.*\.m?js$/.test(path))
      .flatMap((path) => [...read(here, path).matchAll(/from "(\.[^"]+)"/g)].map(([, file]) => join(path, "..", file)))
      .filter((file) => !existsSync(join(here, file)));

  it("leaves the smoke journey of the part deploy whole when it takes the journey contact", () => {
    const here = newRepository();
    for (const args of [["init"], ["add", "deploy"]]) run(ROOT, ...args, "--target", here);
    const { lines } = run(ROOT, "remove-examples", "--target", here);
    expect(lines).toContain("delete behaviour/steps/contact.js");
    for (const path of ["behaviour/smoke.behaviour.js", "behaviour/steps/smoke.js"])
      expect(existsSync(join(here, path))).toBe(true);
    expect(lostImports(here)).toEqual([]);
    expect(run(ROOT, "check", "--target", here).out).toContain("hold");
  });

  // films/contact.js imports the steps of the part behaviour, so neither example can go without the other.
  it("takes the example film with the steps that it uses, and no file left imports one that went", () => {
    const here = newRepository();
    for (const args of [["init"], ["add", "film"]]) run(ROOT, ...args, "--target", here);
    const steps = "behaviour/steps/contact.js";
    expect(read(here, "films/contact.js")).toContain(`from "../${steps}"`);
    const { lines } = run(ROOT, "remove-examples", "--target", here);
    expect(lines).toEqual(expect.arrayContaining(["delete films/contact.js", `delete ${steps}`]));
    expect(lines.at(-1)).toBe("Examples: 5 removed, 0 left.");
    expect(existsSync(join(here, "films/settings.js"))).toBe(true);
    expect(lostImports(here)).toEqual([]);
    expect(run(ROOT, "check", "--target", here).out).toContain("hold");
  });

  // The stack of the part site reads these files, so the person writes over them and no command takes them away.
  it("leaves the first pages and the API of the part site, and bin/deploy makes its stack", () => {
    const here = newRepository();
    for (const args of [["init"], ["add", "site"]]) run(ROOT, ...args, "--target", here);
    run(ROOT, "remove-examples", "--target", here);
    for (const path of ["site/public/index.html", "site/public/404.html", "infra/functions/site-api/index.mjs"])
      expect(existsSync(join(here, path))).toBe(true);
    const facts = 'aws_account = "111122223333"\naws_profile = "sandbox"\naws_region = "eu-west-2"\n';
    write(here, {
      "repositories.toml": read(here, "repositories.toml").replace("\n[supervisor]\n", (table) => table + facts),
    });
    symlinkSync(join(ROOT, "node_modules"), join(here, "node_modules"));
    const { status, stdout, stderr } = spawnSync("bin/deploy", ["synth"], { cwd: here, encoding: "utf8" });
    expect({ status, out: status === 0 ? "" : stdout + stderr }).toEqual({ status: 0, out: "" });
    const made = Object.keys(tree(here)).filter((path) => path.endsWith(".template.json"));
    expect(made.some((path) => path.endsWith("-site.template.json"))).toBe(true);
  }, 60000);

  it("leaves the parts aws and behaviour whole: check and the test of the stacks pass in a clone", () => {
    const git = (...args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args]);
    const here = newRepository();
    git("init", "-q", here);
    for (const args of [["init"], ["add", "aws", "behaviour"]]) run(ROOT, ...args, "--target", here);
    const { lines } = run(ROOT, "remove-examples", "--target", here);
    expect(lines.at(-1)).toBe("Examples: 6 removed, 0 left.");
    git("-C", here, "add", "-A");
    git("-C", here, "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", "commit", "-q", "-m", "x");
    const clone = join(newFolder(), "clone");
    expect(git("clone", "-q", here, clone).status).toBe(0);
    expect(run(ROOT, "check", "--target", clone).out).toContain("hold");
    symlinkSync(join(ROOT, "node_modules"), join(clone, "node_modules"));
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const stacks = spawnSync(process.execPath, ["--test", "test/kit/aws-stacks.test.mjs"], {
      cwd: clone,
      encoding: "utf8",
      env,
    });
    // The count of the failed tests is 0 also when a hook fails and each test is cancelled.
    expect(stacks.status, stacks.stdout + stacks.stderr).toBe(0);
  }, 60000);
});

describe("a defect in a manifest", () => {
  it.each([
    ["an unknown key", 'sumary = "a"\n', "unknown keys sumary"],
    ["an unknown need", '[needs]\nmoney = "a"\n', "[needs]: unknown keys money"],
    ["a text in place of a list", 'suits = "a"\n', "suits must be a list of texts"],
    ["a list in place of a text", 'summary = ["a"]\n', "summary must be a text"],
    ["an empty text", '[needs]\ncost = ""\n', "cost must be a text, and none is empty"],
    ["an example that update lays again", 'examples = ["a.js"]\n', "the example a.js is not in `once`"],
    ["a part that does not exist", 'requires = ["nope"]\n', 'There is no part "nope"'],
  ])("stops the command at %s", (_name, text, cause) => {
    const lib = newPackage({ parts: { bad: { "part.toml": text } } });
    const repo = newRepository();
    run(newPackage(), "init", "--target", repo);
    const { code, out } = run(lib, "add", "bad", "--target", repo);
    expect(code).toBe(1);
    expect(out).toContain(cause);
  });
});
