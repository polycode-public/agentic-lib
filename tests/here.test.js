// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// `update --here`, with a stand-in for gh that answers from a file, in a copy of a template and in a repository that got
// another name.

import "../kit/test/kit/own-env.mjs";
import { spawnSync } from "child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { originOf } from "../src/git.mjs";
import { NAMED_BY_FOLDER } from "../src/here.mjs";
import { originOf as originInKit } from "../kit/lib/repositories.mjs";
import { newFolder, newPackage, newRepository, read, readJson, removeFolders, ROOT, tree, write } from "./kit-world.js";

const PARTS = Object.fromEntries(
  Object.keys(NAMED_BY_FOLDER).map((name) => [name, { "part.toml": `summary = "${name}"\n` }]),
);
// The facts of a template, with comments, another order and keys of its own.
const FACTS = `# The facts.
[supervisor]
# who can see it
visibility = "public" # as GitHub says
github = "maker/template"
  folder = 'template'
# github = "an/example"
check = "npm test"

[app]
folder = "app"
github = "maker/app"
visibility = "private"
`;

let lib;
let repo;
let programs;
beforeAll(() => {
  lib = newPackage({ parts: PARTS });
});
beforeEach(() => {
  programs = newFolder();
  repo = newRepository();
  writeFileSync(
    join(programs, "gh"),
    `#!/bin/sh\ncd "${programs}"\necho "$*" >> calls\n[ -f answer ] && cat answer\n`,
    { mode: 0o755 },
  );
});
afterAll(removeFolders);

const git = (...args) => spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
const gitHubSays = (...lines) => writeFileSync(join(programs, "answer"), `${lines.join("\n")}\n`);
function command(from, ...args) {
  const env = { ...process.env, PATH: `${programs}:${process.env.PATH}` };
  const all = [join(from, "bin/agentic-lib.js"), ...args, "--target", repo];
  const { status, stdout, stderr } = spawnSync(process.execPath, all, { encoding: "utf8", env });
  return { code: status, out: stdout + stderr };
}
const here = (...args) => command(lib, "update", "--here", ...args);

// A repository as the template is, and then as GitHub copies it: with its files, and another origin.
function copyOfTemplate({ from = lib, parts = [], origin = "https://github.com/person/shop.git" } = {}) {
  write(repo, { "repositories.toml": FACTS });
  expect(command(from, "init").code).toBe(0);
  if (parts.length) expect(command(from, "add", ...parts).code).toBe(0);
  git("init", "-q");
  if (origin) git("remote", "add", "origin", origin);
}
const fact = (name) => new RegExp(`^\\s*${name} = ["'](.*?)["']`, "m").exec(read(repo, "repositories.toml"))?.[1];

describe("update --here in a copy of a template", () => {
  it("takes the owner, the name and the visibility, fills each file, and check passes", () => {
    copyOfTemplate();
    gitHubSays("person/shop", "private");
    const { code, out } = here();
    expect(code, out).toBe(0);
    expect(out).toContain("github is person/shop, and was maker/template");
    expect(read(repo, "repositories.toml")).toBe(
      FACTS.replace('"public" #', '"private" #')
        .replace('"maker/template"', '"person/shop"')
        .replace("'template'", '"shop"'),
    );
    expect(read(repo, ".github/workflows/x.yml")).toContain("# person/shop ");
    expect(command(lib, "check").code).toBe(0);
  });

  it("changes nothing at the second run", () => {
    copyOfTemplate();
    gitHubSays("person/shop", "private");
    here();
    const before = tree(repo);
    const { code, out } = here();
    expect(code).toBe(0);
    expect(out).toContain(", 0 writes");
    expect(out.trim().split("\n")).toHaveLength(1);
    expect(tree(repo)).toEqual(before);
  });

  it("writes nothing with --dry-run, and says what it would do", () => {
    copyOfTemplate();
    gitHubSays("person/shop", "private");
    const before = tree(repo);
    const { code, out } = here("--dry-run");
    expect(code).toBe(0);
    expect(out).toContain("would replace repositories.toml");
    expect(out).toContain("would replace .github/workflows/x.yml");
    expect(tree(repo)).toEqual(before);
  });

  it("moves an older pin to this version in the same run", () => {
    copyOfTemplate({ from: newPackage({ version: "8.9.0", kit: { "lib/a.mjs": "export const a = 0;\n" } }) });
    gitHubSays("person/shop", "public");
    const { code, out } = here();
    expect(code, out).toBe(0);
    expect(out).toContain("8.9.0 to 9.0.0");
    expect(readJson(repo, ".agentic-lib/kit.json").version).toBe("9.0.0");
    expect(read(repo, "lib/a.mjs")).toContain("a = 1");
    expect(fact("github")).toBe("person/shop");
    expect(command(lib, "check").code).toBe(0);
  });

  it("writes nothing when the person changed a file that holds a fact", () => {
    copyOfTemplate();
    gitHubSays("person/shop", "private");
    write(repo, { ".github/workflows/x.yml": "name: mine\n" });
    const before = tree(repo);
    const { code, out } = here();
    expect(code).toBe(1);
    expect(out).toContain(".github/workflows/x.yml");
    expect(out).not.toContain("github is person/shop");
    expect(tree(repo)).toEqual(before);
  });

  it("changes the table of this repository alone, also when another one is first", () => {
    copyOfTemplate();
    const [own, app] = FACTS.split("\n[app]\n");
    write(repo, { "repositories.toml": `[app]\n${app}\n${own}` });
    gitHubSays("person/shop", "public");
    expect(here().code).toBe(0);
    expect(read(repo, "repositories.toml")).toContain(`[app]\n${app}`);
    expect(read(repo, "repositories.toml")).toContain('github = "person/shop"');
  });

  it("adds a key that is absent, in the table of this repository", () => {
    copyOfTemplate();
    write(repo, { "repositories.toml": FACTS.replace(/^visibility = "public".*\n/m, "") });
    gitHubSays("person/shop", "private");
    expect(here().code).toBe(0);
    expect(read(repo, "repositories.toml")).toContain('[supervisor]\nvisibility = "private"\n');
  });
});

describe("what GitHub says", () => {
  it.each([
    ["public", "public"],
    ["private", "private"],
    ["internal", "private"],
  ])("%s is %s here", (answer, expected) => {
    copyOfTemplate();
    gitHubSays("person/shop", answer);
    expect(here().code).toBe(0);
    expect(fact("visibility")).toBe(expected);
    expect(readFileSync(join(programs, "calls"), "utf8")).toContain("api repos/person/shop ");
  });

  it("gives the name of today to a repository whose remote has the old one", () => {
    copyOfTemplate();
    gitHubSays("Person/new.shop", "public");
    expect(here().code).toBe(0);
    expect([fact("github"), fact("folder")]).toEqual(["Person/new.shop", "new.shop"]);
  });

  it("is public for another repository when nobody answers, and stays as it was for the same one", () => {
    copyOfTemplate();
    write(repo, { "repositories.toml": FACTS.replace('visibility = "public"', 'visibility = "private"') });
    const { code, out } = here();
    expect(code).toBe(0);
    expect(out).toContain("GitHub did not say who can see person/shop, so visibility is public");
    expect(fact("visibility")).toBe("public");
    const own = read(repo, "repositories.toml").replace('visibility = "public"', 'visibility = "private"');
    write(repo, { "repositories.toml": own });
    expect(here().out).toContain("so visibility is private");
    expect(fact("visibility")).toBe("private");
  });
});

describe("the remote", () => {
  it("is necessary, and with none nothing is written", () => {
    copyOfTemplate({ origin: null });
    const before = tree(repo);
    const { code, out } = here();
    expect(code).toBe(1);
    expect(out).toContain('no remote "origin"');
    expect(tree(repo)).toEqual(before);
  });

  it.each([
    ["https://github.com/person/shop.git", "person/shop"],
    ["https://github.com/person/shop", "person/shop"],
    ["https://github.com/person/shop/", "person/shop"],
    ["https://user@example.com:8443/person/shop.git", "person/shop"],
    ["git@github.com:person/shop.git", "person/shop"],
    ["ssh://git@ssh.github.com:443/person/shop.git", "person/shop"],
    // The proxy of a cloud session.
    ["http://local_proxy@127.0.0.1:41729/git/person/shop", "person/shop"],
    ["https://github.com/person/the.shop.v2", "person/the.shop.v2"],
    ["/srv/git/person/shop.git", "person/shop"],
    ["https://github.com/shop.git", undefined],
    ["git@github.com:shop.git", undefined],
    ["../shop.git", undefined],
  ])("%s is %s, for the command and for the kit", (address, expected) => {
    git("init", "-q");
    expect([originOf(repo), originInKit(repo)]).toEqual([undefined, undefined]);
    git("remote", "add", "origin", address);
    expect([originOf(repo), originInKit(repo)]).toEqual([expected, expected]);
  });
});

describe("the folder", () => {
  it("stays when a part names things after it, and each such part is named", () => {
    copyOfTemplate({ parts: ["aws", "extra", "relay"] });
    gitHubSays("person/shop", "private");
    const { code, out } = here();
    expect(code, out).toBe(0);
    expect([fact("folder"), fact("github")]).toEqual(["template", "person/shop"]);
    expect(out).toContain("folder stays template");
    expect(out).toContain(`  aws: ${NAMED_BY_FOLDER.aws}\n  relay: ${NAMED_BY_FOLDER.relay}\n`);
    expect(out).not.toMatch(/^ {2}(?:extra|cloud-workers):/m);
    expect(read(repo, "extra/run")).toContain("echo template");
    expect(command(lib, "check").code).toBe(0);
  });

  it("changes there with --folder, and then there is nothing more to say", () => {
    copyOfTemplate({ parts: ["aws"] });
    gitHubSays("person/shop", "private");
    expect(here("--folder").code).toBe(0);
    expect(fact("folder")).toBe("shop");
    expect(here().out).not.toContain("folder stays");
    expect(command(lib, "check").code).toBe(0);
  });

  it("says that the deploy role of the part aws trusts the old name, when that one changed", () => {
    copyOfTemplate({ parts: ["aws"] });
    gitHubSays("person/shop", "private");
    const { code, out } = here();
    expect(code, out).toBe(0);
    expect(out).toContain("trusts maker/template, so AWS refuses a deploy of person/shop");
    expect(out).toContain("--tags Key=repository,Value=person/shop");
    expect(out).toMatch(/run bin\/aws-setup or \/onboard for a role of its own/);
    // The second run changes no name, and a repository with no such part has no such role.
    expect(here().out).not.toContain("the deploy role");
  });

  it("says nothing of a role with no part aws", () => {
    copyOfTemplate({ parts: ["relay"] });
    gitHubSays("person/shop", "private");
    expect(here().out).not.toContain("the deploy role");
  });

  it("needs --here for --folder", () => {
    copyOfTemplate();
    expect(command(lib, "update", "--folder").code).toBe(2);
  });

  // A part that reads the fact in its files gives a name to something, so the command must know it.
  it("is the start of a name in each part of the list, and in no other part", () => {
    // namesOf of the part aws, and $PROJECT of its lib/aws.sh, hold the name that projectOf makes of the folder.
    const uses =
      /\{\{folder\}\}|supervisor\.folder|projectOf\(|namesOf\(|\$\{?PROJECT\b|repository_value supervisor folder/;
    const files = (part) => {
      const folder = join(ROOT, "parts", part, "files");
      if (!existsSync(folder)) return [];
      const all = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
      return all.map((entry) => join(entry.parentPath, entry.name)).filter((file) => !/\/test\//.test(file));
    };
    const parts = readdirSync(join(ROOT, "parts")).filter((part) => existsSync(join(ROOT, "parts", part, "part.toml")));
    const found = parts.filter((part) => files(part).some((file) => uses.test(readFileSync(file, "utf8"))));
    expect(found).toEqual(Object.keys(NAMED_BY_FOLDER).sort());
  });
});
