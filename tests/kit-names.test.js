// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The kit and the parts go to repositories of other people, and this package is public. So no file of them holds a name
// or a number of the estate that they come from. The shapes are patterns. The names are hashes, so that this file does
// not give them.
//
// Never add a number: a short number is quick to find from its hash. To add a name, add the output of: printf %s "the name in small letters" | shasum -a 256 | cut -c1-16

import { createHash } from "crypto";
import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { COMMAND } from "../src/package.mjs";
import { ROOT, tree } from "./kit-world.js";
import { MAJOR } from "./major.js";

// The account numbers of the AWS documentation.
const EXAMPLE_ACCOUNTS = ["000000000000", "111122223333", "123456789012"];

// The part of an email address from its "@": a domain that is no service that the tools call, and no example.
const PUBLIC_DOMAINS = ["anthropic.com", "github.com", "claude.ai"];
function isAddress(found) {
  const labels = found.slice(1).split(".").filter(Boolean);
  if (labels.length < 2 || !/^[a-z]{2,}$/.test(labels.at(-1))) return false;
  return !PUBLIC_DOMAINS.includes(labels.join(".")) && !labels.slice(-2).includes("example");
}

const SHAPES = [
  ["an account number", /\b\d{12}\b/g, (found) => !EXAMPLE_ACCOUNTS.includes(found)],
  ["a session id", /\b(?:session|cse)_[A-Za-z0-9]{10,}/g],
  ["an environment id", /\benv_[A-Za-z0-9]{10,}/g],
  // The console of AWS has /servicequotas/home/services in an address.
  ["a path of one machine", /(?<!\bservicequotas)\/(?:Users|home)\/(?!user\b|runner\b)[a-z][\w.-]*/g],
  ["an email address", /(?<=\w)@[A-Za-z][\w.-]*/g, isAddress],
];

// Each hash is of a name in small letters.
const NAMES = new Set([
  "059d79c6a9597f65",
  "035b6aec29dd802f",
  "115a7bec64b9eaec",
  "214ceea0c3d021a2",
  "2438ec1b751d0719",
  "2b4179ddaa3e5bf6",
  "351796f82f9c78ef",
  "3a237b3784a8847b",
  "46e6cf8020143ec4",
  "4eca8c950c51ff9e",
  "5c9ed032571d48bd",
  "675e16d4078a4aab",
  "7d46abe789facc59",
  "7e16b9f87b8ce77b",
  "82115125760d6a4c",
  "afd55f41ce6b449d",
  "c84e1f3e420f2190",
  "d0bb3677f86fff51",
  "da9660c38bcd7f40",
  "e38d6ba055f7b614",
]);

// These are also plain words. They are names after bin/in and --repo, and alone in backticks.
const SHORT_NAMES = new Set([
  "2b4179ddaa3e5bf6",
  "53d8ba9090b329f4",
  "5cde0f1298f41f7d",
  "75490bd7b93e6fa7",
  "784a2ddf5d4d61b6",
  "9877f886f03e5e1c",
  "c247e9808f5e81b8",
]);

// The holder of the licence, the public name of this package, and the settings of the engine.
const ALLOWED = [/^.*Copyright \(C\).*$/gm, /@?polycode-public\/agentic-lib/g, /\bMARGINALIA_[A-Z_]+/g];

const hash = (text) => createHash("sha256").update(text.toLowerCase()).digest("hex").slice(0, 16);

// Each word, and each run of up to four words that a hyphen, a full stop or a space joins.
function* runsOf(line) {
  const words = [...line.matchAll(/[\p{L}\p{N}]+/gu)];
  for (const [index, { 0: first, index: start }] of words.entries()) {
    yield [first, start];
    let run = first;
    for (const { 0: word, index: at } of words.slice(index + 1, index + 4)) {
      const from = start + run.length;
      if (!/^(?:--?|\.| )$/.test(line.slice(from, at))) break;
      run = line.slice(start, at + word.length);
      yield [run, start];
    }
  }
}

function shortNamesOf(line) {
  const places = [/\bbin\/(?:in|worktree-add) ([a-z]+)/g, /--repo ([a-z]+)/g, /`([a-z]+)`/g];
  return places.flatMap((place) => [...line.matchAll(place)].map(([, word]) => word));
}

// The text of this skill is not ours, and NOTICE names its source.
const THEIRS = "parts/design/files/.claude/skills/ui-ux-pro-max/";

// The one exception: the address of the published template, which holds the name and the account of its bucket. It counts as
// that exact address, in that one file. The operator agreed to it on 2027-01-02.
const PUBLISHED = { path: "parts/aws/files/lib/onboard/published.json", address: "750776ee2e4deaae" };
const withoutPublished = (path, text) =>
  path === PUBLISHED.path
    ? text.replace(/"(https:[^"]+)"/g, (found, address) => (hash(address) === PUBLISHED.address ? '""' : found))
    : text;

function problemsIn(text, names = NAMES, shortNames = SHORT_NAMES) {
  const own = ALLOWED.reduce((rest, allowed) => rest.replace(allowed, ""), text);
  return own.split("\n").flatMap((line, index) => {
    const shapes = SHAPES.flatMap(([what, shape, counts = () => true]) =>
      [...line.matchAll(shape)].filter(([found]) => counts(found)).map(([found]) => `${what}: ${found}`),
    );
    const named = [...runsOf(line)].filter(([run]) => names.has(hash(run))).map(([run]) => `a name: ${run}`);
    const short = shortNamesOf(line)
      .filter((word) => shortNames.has(hash(word)))
      .map((word) => `a short name: ${word}`);
    return [...shapes, ...named, ...short].map((problem) => `${index + 1} has ${problem}`);
  });
}

describe("the names of the estate that the kit comes from", () => {
  it.each(["kit", "parts", "seeds", "components", "missions"])("are in no file of %s/, and in no path", (folder) => {
    const ours = Object.keys(tree(join(ROOT, folder))).filter((path) => !`${folder}/${path}`.startsWith(THEIRS));
    const textOf = (path) => withoutPublished(`${folder}/${path}`, readFileSync(join(ROOT, folder, path), "utf8"));
    const problems = ours.flatMap((path) =>
      problemsIn(`${path}\n${textOf(path)}`).map(
        (problem) =>
          `${folder}/${path}, line ${problem.replace(/^\d+/, (line) => (line === "1" ? "0 (its path)" : line - 1))}`,
      ),
    );
    expect(problems).toEqual([]);
  });

  // `add engine` lays the seeds, and a run reads the components. Both speak to a person who knows agentic-lib alone.
  it("and the words of its own work are in no seed and in no component", () => {
    const inside = /\b(?:fleet|supervisor|orchestrator|operator|benchmark)\b/i;
    const found = ["seeds", "components"].flatMap((folder) =>
      Object.entries(tree(join(ROOT, folder)))
        .filter(([, { text }]) => inside.test(text))
        .map(([path]) => `${folder}/${path}`),
    );
    expect(found).toEqual([]);
  });

  // Each example is in two halves, so that no scan of this repository takes it for a real one.
  it.each([
    ["account ", "4321", "00000001"],
    ["https://claude.ai/code/ses", "sion_01", "ABCDEFGHJK"],
    ["the id env", "_01", "ABCDEFGHJKLM"],
    ["cd /Us", "ers/som", "eone/projects"],
    ["mail someone", "@company", ".co.uk now"],
  ])("a line with %s... is found", (...halves) => {
    expect(problemsIn(halves.join(""))).toHaveLength(1);
  });

  // A template that changed has no address until it is published, and then there is none to pass.
  const published = readFileSync(join(ROOT, PUBLISHED.path), "utf8");
  const title = "the address of the published template passes in its own file alone, and no other address does";
  it.skipIf(published.includes('"templateUrl": ""'))(title, () => {
    const text = published;
    const other = text.replace("/aws-access/", "/other/");
    expect(other).not.toBe(text);
    const found = (path, content) => problemsIn(withoutPublished(path, content)).length;
    expect(found(PUBLISHED.path, text)).toBe(0);
    expect(found(PUBLISHED.path, other)).toBeGreaterThan(0);
    expect(found(PUBLISHED.path, text.replace("https:", "http:"))).toBeGreaterThan(0);
    expect(found("parts/aws/part.toml", text)).toBeGreaterThan(0);
  });

  it("a name is found in a longer word with hyphens, in another case, and with a space", () => {
    const names = new Set([hash("walled-garden"), hash("walled garden"), hash("orchard")]);
    for (const line of ["../worktrees-walled-garden/x", "Walled-Garden's", "the Walled Garden", "`orchard/tool`"])
      expect(problemsIn(line, names)).toHaveLength(1);
    expect(problemsIn("a garden, walled", names)).toEqual([]);
  });

  it("a short name is found only where a command or a document names a repository", () => {
    const short = new Set([hash("barn")]);
    for (const line of ["bin/in barn npm test", "bin/state workers --repo barn", "the repository `barn`"])
      expect(problemsIn(line, NAMES, short)).toHaveLength(1);
    expect(problemsIn("a barn", NAMES, short)).toEqual([]);
  });

  it("an example and the holder of the licence pass", () => {
    const right = [
      "Copyright (C) 2026 Polycode Limited",
      `${COMMAND} check`,
      "t@example.com, x@y.example and git@github.com:owner/app.git",
      `arn:aws:iam::${EXAMPLE_ACCOUNTS[2]}:role/x`,
      "session_anvil",
    ];
    expect(problemsIn(right.join("\n"))).toEqual([]);
  });
});

// package.json has the version. A file of the kit has {{kit_version}}, src/ has COMMAND, and README.md has the version itself.
// src/README.md says why the command has --min-release-age=0.
describe("the command that names the package", () => {
  const BY_HAND = /agentic-lib(?:@|#v)\d+\.\d+\.\d+/;
  const NAMED = /npx (?:-\S+ )*(?:github:|@)polycode-public\/agentic-lib[^\s`"]*/g;
  const FORM = "npx -y --min-release-age=0 @polycode-public/agentic-lib@";
  // The engine follows a major version, in these two files alone.
  const ENGINE = ["parts/engine/files/package.json", "seeds/package.json"];
  const wrongIn = (text, right) =>
    text.split("\n").flatMap((line, index) => {
      const commands = [...line.matchAll(NAMED)].map(([command]) => command);
      const isWrong =
        commands.some((command) => !right.includes(command)) || (!right.includes(COMMAND) && BY_HAND.test(line));
      return isWrong ? [index + 1] : [];
    });
  const KIT = [`${FORM}{{kit_version}}`];

  it.each([
    ["kit", KIT],
    ["parts", KIT],
    ["seeds", KIT],
    ["src", [...KIT, `${FORM}\${VERSION}`, `${FORM}<version>`]],
  ])("has the one form in each file of %s/", (folder, right) => {
    const found = Object.keys(tree(join(ROOT, folder))).flatMap((path) => {
      const file = `${folder}/${path}`;
      return wrongIn(readFileSync(join(ROOT, file), "utf8"), ENGINE.includes(file) ? [`${FORM}${MAJOR}`] : right).map(
        (line) => `${file}:${line}`,
      );
    });
    expect(found).toEqual([]);
  });

  it("has the one form and the version of today in README.md", () => {
    expect(COMMAND.startsWith(FORM)).toBe(true);
    expect(wrongIn(readFileSync(join(ROOT, "README.md"), "utf8"), [COMMAND])).toEqual([]);
  });

  it("is found when it has no flag, a version by hand or none, or comes from git", () => {
    const name = "polycode-public/agentic-lib";
    expect(wrongIn(`run \`${KIT[0]} index\` or \`${KIT[0]}\``, KIT)).toEqual([]);
    for (const wrong of [
      `npx -y @${name}@{{kit_version}} check`,
      `npx --min-release-age=0 -y @${name}@{{kit_version}} check`,
      `npx -y --min-release-age=0 @${name}@9.0.0 check`,
      `npx -y --min-release-age=0 @${name} check`,
      `npx -y --min-release-age=0 @${name}@${MAJOR} check`,
      `npx -y github:${name}#v9 check`,
      `${KIT[0]} check && npx @${name} check`,
    ])
      expect({ wrong, lines: wrongIn(wrong, KIT) }).toEqual({ wrong, lines: [1] });
  });
});
