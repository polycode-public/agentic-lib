// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026-2027 Polycode Limited

// Runs the shell of transform.yml, step by step, as a runner does: against a local bare repository, with a stand-in for
// `gh` that answers from files, and one for `claude` that changes files.

import { spawnSync } from "child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import yaml from "js-yaml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const { steps, env: JOB_ENV } = yaml.load(readFileSync(join(ROOT, ".github/workflows/transform.yml"), "utf8")).jobs
  .transform;
const stepOf = (name) => steps.find((step) => step.name?.startsWith(name));

const REPOSITORY = "owner/app";
const TOKEN = "the-token-of-the-run";
// A branch name that git accepts, and that a shell line would run.
const BRANCH = "fix/$(touch${IFS}pwned)";
const FAILING =
  'import test from "node:test";\nimport assert from "node:assert";\nimport { two } from "./two.mjs";\ntest("two", () => assert.equal(two, 2));\n';

const GH = `#!/bin/sh
echo "$*" >> "$WORLD/gh-calls"
case "$*" in
  "api repos/${REPOSITORY}/pulls/7") cat "$WORLD/pull.json" ;;
  "pr view 7 "*) cat "$WORLD/comments.json" ;;
  *"/pulls/7/comments") cat "$WORLD/lines.json" ;;
  "issue view 5 "*) cat "$WORLD/issue.json" ;;
  "pr create "*) ;;
  *) echo "gh: Not Found (HTTP 404)" >&2; exit 1 ;;
esac
`;
const CLAUDE = `#!/bin/sh
printf '%s\\n' "$@" > "$WORLD/claude-args"
env > "$WORLD/claude-env"
echo 'export const two = 2;' > two.mjs
[ -z "$DURING" ] || sh -c "$DURING" >&2
echo '{"subtype":"success"}'
`;

let world;
let env;
const at = (...path) => join(world, ...path);

function put(path, content, mode) {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), content);
  if (mode) chmodSync(at(path), mode);
}
function git(folder, ...args) {
  const { status, stdout, stderr } = spawnSync("git", ["-C", at(folder), ...args], { encoding: "utf8", env });
  expect(stderr && status).toBeFalsy();
  return stdout.trim();
}
const pull = (more = {}) => ({
  state: "open",
  head: { ref: BRANCH, sha: git("origin.git", "rev-parse", `refs/heads/${BRANCH}`), repo: { full_name: REPOSITORY } },
  base: { repo: { default_branch: "main" } },
  ...more,
});
const branches = () =>
  Object.fromEntries(
    git("origin.git", "for-each-ref", "--format=%(refname:lstrip=2) %(objectname)")
      .split("\n")
      .map((line) => line.split(" ")),
  );

beforeEach(() => {
  world = mkdtempSync(join(tmpdir(), "transform-"));
  const identity = { NAME: "test", EMAIL: "test@example.com" };
  env = {
    PATH: `${at("bin")}:${process.env.PATH}`,
    HOME: world,
    WORLD: world,
    RUNNER_TEMP: at("temp"),
    GITHUB_REPOSITORY: REPOSITORY,
    ...Object.fromEntries(
      ["AUTHOR", "COMMITTER"].flatMap((who) =>
        Object.entries(identity).map(([key, value]) => [`GIT_${who}_${key}`, value]),
      ),
    ),
  };
  put("bin/gh", GH, 0o755);
  put("bin/claude", CLAUDE, 0o755);
  put("temp/keep", "");
  put("source/two.mjs", "export const two = 1;\n");
  put("source/two.test.mjs", FAILING);
  for (const args of [
    ["init", "-q", "-b", "main"],
    ["add", "-A"],
    ["commit", "-q", "-m", "first"],
  ])
    git("source", ...args);
  git("source", "checkout", "-q", "-b", BRANCH);
  put("source/more.txt", "the pull request\n");
  git("source", "add", "-A");
  git("source", "commit", "-q", "-m", "a change");
  git(".", "clone", "-q", "--bare", at("source"), at("origin.git"));
  const by = (login, association, body) => ({ author: { login }, authorAssociation: association, body });
  put(
    "comments.json",
    JSON.stringify({
      title: "`touch pwned`",
      body: "",
      comments: [by("ann", "MEMBER", '"; touch pwned; $(touch pwned)'), by("eve", "NONE", "eve's comment")],
      reviews: [by("bob", "OWNER", "bob's review"), by("eve", "CONTRIBUTOR", "eve's review")],
    }),
  );
  put(
    "issue.json",
    JSON.stringify({
      title: "An issue",
      body: "of anybody",
      comments: [
        by("ann", "MEMBER", "ann's comment"),
        by("eve", "NONE", "eve's comment"),
        by("app", "NONE", "the App's"),
      ],
    }),
  );
  // gh gives one list for each page.
  const line = (login, association, body) => [
    { user: { login }, author_association: association, path: "two.mjs", line: 1, body },
  ];
  put(
    "lines.json",
    JSON.stringify(line("cat", "COLLABORATOR", "this must be 2")) +
      JSON.stringify(line("eve", "FIRST_TIME_CONTRIBUTOR", "eve's line")),
  );
});
afterEach(() => rmSync(world, { recursive: true, force: true }));

// The workflow with the inputs `type` and `work_item`. `during` is a shell line that runs while claude does.
function transform(type, item, { during = "" } = {}) {
  const outputs = {};
  const fill = (text) =>
    text.replace(/\$\{\{ (.*?) \}\}/g, (_all, name) => (name === "github.token" ? TOKEN : (outputs[name] ?? "")));
  const step = (name, folder) => {
    const { id, run, env: own = {} } = stepOf(name);
    expect(run, `the script of "${name}" holds no expression`).not.toContain("${{");
    writeFileSync(at("output"), "");
    const { status, stdout, stderr } = spawnSync("bash", ["-e", "-c", run], {
      cwd: folder,
      encoding: "utf8",
      env: {
        // Each variable of the job is there, and is empty when its secret or variable is not set.
        ...Object.fromEntries(Object.keys(JOB_ENV).map((key) => [key, ""])),
        ...env,
        ...Object.fromEntries(Object.entries(own).map(([key, value]) => [key, fill(value)])),
        TYPE: type,
        WORK_ITEM: item,
        MAX_TURNS: "20",
        DURING: during,
        GITHUB_OUTPUT: at("output"),
        GITHUB_SERVER_URL: "https://github.com",
      },
    });
    for (const line of readFileSync(at("output"), "utf8").split("\n").filter(Boolean)) {
      const [, key, value] = /^(\w+)=(.*)$/.exec(line);
      outputs[`steps.${id}.outputs.${key}`] = value;
    }
    return { code: status, out: stdout + stderr };
  };

  const read = step("Read the work item", world);
  if (read.code !== 0) return read;
  const checkout = at("checkout");
  git(".", "clone", "-q", at("origin.git"), checkout);
  git("checkout", "checkout", "-q", fill(stepOf("Checkout caller repo").with.ref) || "main");
  cpSync(join(ROOT, "components"), join(checkout, ".engine/components"), { recursive: true });
  let last;
  for (const name of ["Assemble prompt", "Run claude", "Commit the change", "Push"]) {
    if (stepOf(name).if && !outputs["steps.commit.outputs.subject"]) break;
    last = step(name, checkout);
    if (last.code !== 0) break;
  }
  return last;
}

describe("a revision of a pull request", () => {
  it.each([
    ["address-review", "fix: address the review"],
    ["fix-ci", "fix: make the tests pass"],
  ])("%s puts one commit on the same branch, and its failing test passes", (type, subject) => {
    put("pull.json", JSON.stringify(pull()));
    const before = branches();
    const { code, out } = transform(type, "#7");
    expect(code, out).toBe(0);
    const { [BRANCH]: head, ...others } = branches();
    expect(others).toEqual({ main: before.main });
    expect(git("origin.git", "rev-list", `${before[BRANCH]}..${head}`)).toBe(head);
    expect(git("origin.git", "log", "-1", "--format=%s", head)).toBe(subject);
    expect(git("origin.git", "diff", "--name-only", before[BRANCH], head)).toBe("two.mjs");
    git(".", "clone", "-q", "--branch", BRANCH, at("origin.git"), at("after"));
    const suite = spawnSync(process.execPath, ["--test"], { cwd: at("after"), encoding: "utf8", env });
    expect(suite.status, suite.stdout).toBe(0);
    expect(readFileSync(at("gh-calls"), "utf8")).not.toContain("pr create");
  });

  it("gives the review to claude as text, and runs none of it", () => {
    put("pull.json", JSON.stringify(pull()));
    expect(transform("address-review", "7").code).toBe(0);
    const args = readFileSync(at("claude-args"), "utf8");
    expect(args).toContain("$(touch pwned)");
    expect(args).toContain("this must be 2");
    for (const folder of ["", "checkout"]) expect(existsSync(at(folder, "pwned"))).toBe(false);
  });

  it("gives claude the reviews and the comments of owners, members and collaborators, and the number of the others", () => {
    put("pull.json", JSON.stringify(pull()));
    expect(transform("address-review", "7").code).toBe(0);
    const args = readFileSync(at("claude-args"), "utf8");
    for (const text of ["ann", "bob's review", "this must be 2", "\n3 comments are left out"])
      expect(args).toContain(text);
    expect(args).not.toMatch(/eve's|"eve"/);
  });

  it("has the token in no file, in no environment of claude, and beside no hook of the checkout", () => {
    put("pull.json", JSON.stringify(pull()));
    put("hook", '#!/bin/sh\nenv >> "$WORLD/hook-env"\n', 0o755);
    const during = 'for name in pre-commit pre-push; do cp "$WORLD/hook" .git/hooks/$name; done';
    const { code, out } = transform("address-review", "7", { during });
    expect(code, out).toBe(0);
    const basic = Buffer.from(`x-access-token:${TOKEN}`).toString("base64");
    const found = spawnSync("grep", ["-rlE", `${TOKEN}|${basic}`, world], { encoding: "utf8" });
    expect(found.stdout).toBe("");
    // The hook of the commit ran, which has no token. The hook of the push did not.
    expect(readFileSync(at("hook-env"), "utf8").match(/^GITHUB_OUTPUT=/gm)).toHaveLength(1);
  });

  it.each([
    ["moves", (ref) => `git update-ref '${ref}' main`, /moved during this run, from [0-9a-f]{40} to [0-9a-f]{40}/],
    ["is deleted", (ref) => `git update-ref -d '${ref}'`, /to no branch that git can read/],
  ])("pushes nothing when the branch %s during the run", (_name, command, cause) => {
    put("pull.json", JSON.stringify(pull()));
    const during = `GIT_DIR="$WORLD/origin.git" ${command("refs/heads/" + BRANCH)}`;
    const { code, out } = transform("address-review", "7", { during });
    expect(code).toBe(1);
    expect(out).toMatch(cause);
    const after = branches();
    expect(after[BRANCH]).toBe(command("").includes("-d") ? undefined : after.main);
  });

  it.each([
    ["a fork", { head: { ref: "x", sha: "1", repo: { full_name: "stranger/app" } } }, /comes from a fork/],
    ["a deleted fork", { head: { ref: "x", sha: "1", repo: null } }, /comes from a fork/],
    ["a closed one", { state: "closed" }, /is closed/],
    ["the head main", { head: { ref: "main", sha: "1", repo: { full_name: REPOSITORY } } }, /is the default branch/],
    [
      "the head of another default branch",
      {
        head: { ref: "trunk", sha: "1", repo: { full_name: REPOSITORY } },
        base: { repo: { default_branch: "trunk" } },
      },
      /is the default branch/,
    ],
  ])("refuses %s before the checkout", (_name, more, cause) => {
    put("pull.json", JSON.stringify(pull(more)));
    const { code, out } = transform("fix-ci", "7");
    expect(code).toBe(1);
    expect(out).toMatch(cause);
    expect(existsSync(at("checkout"))).toBe(false);
  });

  it.each(["5", "0", "", "INTENT.md", "7; touch pwned"])(
    "refuses the work item %j, which is no pull request",
    (item) => {
      const { code, out } = transform("address-review", item);
      expect(code).toBe(1);
      expect(out).toMatch(/takes a pull request, and not an issue|needs the number of a pull request/);
    },
  );
});

describe("a delivery", () => {
  it.each(["deliver-intent", "tend"])(
    "%s gives claude the comments of members, and the number of the others",
    (type) => {
      expect(transform(type, "5").code).toBe(0);
      const args = readFileSync(at("claude-args"), "utf8");
      for (const text of ["An issue", "of anybody", "ann's comment", "\n2 comments are left out"])
        expect(args).toContain(text);
      expect(args).not.toMatch(/eve's|the App's/);
      expect(args).not.toContain("comments_on_lines");
    },
  );

  it.each([
    ["INTENT.md", "deliver the current INTENT.md"],
    ["0", "deliver the current INTENT.md"],
    ["9", "no work item #9 found"],
  ])("of the work item %s says so in the prompt", (item, text) => {
    expect(transform("deliver-intent", item).code).toBe(0);
    expect(readFileSync(at("claude-args"), "utf8")).toContain(text);
  });

  it("goes to a branch of its own, with a draft pull request and the trailer", () => {
    const before = branches();
    const { code, out } = transform("deliver-intent", "5");
    expect(code, out).toBe(0);
    const { "agentic-lib/deliver-intent-5": made, ...others } = branches();
    expect(others).toEqual(before);
    expect(git("origin.git", "log", "-1", "--format=%b", made)).toContain("fixes #5");
    expect(readFileSync(at("gh-calls"), "utf8")).toContain("pr create --draft --head agentic-lib/deliver-intent-5");
  });

  it.each([
    ["deliver-intent", "5/x"],
    ["../x", "5"],
  ])("refuses the type %j with the work item %j", (type, item) => {
    expect(transform(type, item).code).toBe(1);
  });
});

describe("what claude may do", () => {
  const match = (rule, command) => {
    const pattern = /^Bash\((.*)\)$/
      .exec(rule)[1]
      .split("*")
      .map((part) => part.replace(/[.\\+?^${}()|[\]/]/g, "\\$&"));
    return new RegExp(`^${pattern.join(".*")}$`).test(command);
  };
  let allowed;
  let denied;
  beforeEach(() => {
    transform("deliver-intent", "5");
    const args = readFileSync(at("claude-args"), "utf8").split("\n");
    const rules = (flag) => args[args.indexOf(flag) + 1].split(",").filter((rule) => rule.startsWith("Bash("));
    allowed = rules("--allowedTools");
    denied = rules("--disallowedTools");
  });
  const may = (command) => allowed.some((rule) => match(rule, command)) && !denied.some((rule) => match(rule, command));

  it("node runs a file of the checkout, and no code of the command line", () => {
    for (const command of ["node ./src/main.js", "node ./try.mjs --count 3", "npm test"])
      expect(may(command)).toBe(true);
    for (const command of [
      "node",
      "node -e 1",
      "node --eval 1",
      "node /tmp/x.js",
      "node ../x.js",
      "node ./../x.js",
      "nodejs x",
      "npx x",
    ])
      expect(may(command), command).toBe(false);
  });

  it("the prompt names each allowed command", () => {
    const prompt = readFileSync(at("claude-args"), "utf8");
    for (const rule of allowed) {
      const command = rule.slice(5, -1).replace("*", "<file>");
      expect(prompt).toContain(`\`${command}\``);
    }
  });

  it("the token of GitHub is in no environment of claude", () => {
    expect(stepOf("Run claude").env?.GH_TOKEN).toBeUndefined();
    expect(JOB_ENV.GH_TOKEN).toBeUndefined();
  });
});

describe("the prompts", () => {
  const prompt = (name) => readFileSync(join(ROOT, `components/prompts/${name}.md`), "utf8");

  it("deliver-intent says how to test well-formed output, void elements and counts", () => {
    for (const text of [/well-formed output/i, /void elements/, /`<img>`/, /counts in metadata/i])
      expect(prompt("deliver-intent")).toMatch(text);
  });

  it.each(["address-review", "fix-ci", "deliver-intent"])(
    "%s asks for no push and no pull request of claude",
    (name) => {
      expect(prompt(name)).not.toMatch(/^\d\. (?:Push|Commit|Open)\b/m);
    },
  );
});
