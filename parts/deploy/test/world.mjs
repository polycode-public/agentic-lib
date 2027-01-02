// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// A repository with the kit and the part deploy, as `agentic-lib add deploy` lays it, with its git history. AWS and the CDK are
// the stand-ins of the part aws. The address of the world is a server on this machine that runs the function which the last
// deploy put live, so a journey in a real browser sees what a person would see.

import "../../../kit/test/kit/own-env.mjs";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// The browsers are in the home of the person who runs the tests.
const BROWSERS = process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), process.platform === "darwin" ? "Library/Caches" : ".cache", "ms-playwright");
const PACKAGE = fileURLToPath(new URL("../../..", import.meta.url));
export const PARAMETER = "/app/prod/last-good";

const HELLO = (body) => `export const handler = async () => (${body});\n`;
export const GOOD = (word) => HELLO(`{ statusCode: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ hello: "${word}" }) }`);
// It passes the question of the stack, which reads JSON and no more, and a person sees a fault.
export const BAD = GOOD("Traceback (most recent call last)");

// These are the facts of a repository that a person set up with a browser alone. It has no aws_profile, which is a fact of a laptop, and a workflow
// needs none. HOME is an empty folder, so that a step which reads a file of a person fails.
//
// `part` is the part to add, and `s3` is a program that answers `aws s3api`. `serve(base, read)` gives the listener of the address
// for a part that serves in another way than the function of hello.
export async function makeRepository(t, { part = "deploy", s3, serve } = {}) {
  const base = mkdtempSync(join(tmpdir(), "deploy-world-"));
  const root = join(base, "app");
  const programs = join(base, "programs");
  const file = join(base, "world.json");
  mkdirSync(root);
  mkdirSync(join(base, "home"));
  mkdirSync(programs);

  const env = { ...process.env, AWS_WORLD: file, AWS_ACCESS_KEY_ID: "main", AWS_SECRET_ACCESS_KEY: "main", HOME: join(base, "home"), PLAYWRIGHT_BROWSERS_PATH: BROWSERS, DEPLOY_PAUSE: "1", PATH: `${programs}${delimiter}${process.env.PATH}` };
  for (const name of ["NODE_TEST_CONTEXT", "AWS_PROFILE", "DEPLOY_STAGE", "DEPLOY_HOLDING", "GITHUB_ACTIONS", "GITHUB_STEP_SUMMARY", "CI"]) delete env[name];
  const git = (...words) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...words], { cwd: root, encoding: "utf8" }).trim();
  const lay = (...words) => execFileSync(process.execPath, [join(PACKAGE, "bin/agentic-lib.js"), ...words], { cwd: root, encoding: "utf8" });

  git("init", "-q", "-b", "main");
  lay("init");
  writeFileSync(join(root, "repositories.toml"), readFileSync(join(root, "repositories.toml"), "utf8").replace(/^github = .*$/m, 'github = "owner/app"\naws_account = "111122223333"\naws_region = "eu-west-2"'));
  lay("add", part);
  const standIn = join(root, "test/kit/aws-world.mjs");
  const script = (name, body) => {
    writeFileSync(join(programs, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(programs, name), 0o755);
  };
  const modules = join(PACKAGE, "node_modules");
  const real = (name) => execFileSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8" }).trim();
  for (const name of ["aws", "gh"]) script(name, `${s3 && name === "aws" ? `[ "$1" != s3api ] || { shift; exec "${process.execPath}" "${s3}" "${base}" "$@"; }\n` : ""}exec "${process.execPath}" "${standIn}" ${name} "$@"`);
  script("npx", `case "$*" in
  *"cdk deploy"*) shift 2; exec "${process.execPath}" "${standIn}" cdk "$@" ;;
  "playwright install"*) exit "$([ -z "$NO_BROWSER" ] && echo 0 || echo 1)" ;;
esac
exec "${real("npx")}" "$@"`);
  // The packages of the earlier version, with no network.
  script("npm", `if [ "$1" = ci ] && [ -n "$NO_PACKAGES" ]; then exit 1; fi\n[ "$1" != ci ] || exec ln -s "${modules}" node_modules\nexec "${real("npm")}" "$@"`);
  symlinkSync(modules, join(root, "node_modules"));

  const read = () => JSON.parse(readFileSync(file, "utf8"));
  const set = (change) => writeFileSync(file, JSON.stringify({ ...(existsSync(file) ? read() : {}), ...change }));

  const hello = async (_request, response) => {
    try {
      const { stacks } = read();
      const { functions } = stacks.find(({ StackName }) => StackName === "app-hello");
      const { handler } = await import(pathToFileURL(join(base, "functions", functions[0], "index.mjs")));
      const { statusCode, headers, body } = await handler();
      response.writeHead(statusCode, headers).end(body);
    } catch (error) {
      response.writeHead(502).end(error.message);
    }
  };
  const server = createServer(serve ? serve(base, read, root) : hello);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = `http://127.0.0.1:${server.address().port}`;
  process.env.NAME = "app-hello";
  set({ address, caller: "111122223333", roles: {}, variables: {}, stacks: [], parameters: {}, closed: [], stuck: [], calls: [] });
  t.after(() => {
    server.close();
    server.closeAllConnections();
    rmSync(base, { recursive: true, force: true });
  });

  return {
    base,
    root,
    env,
    lay,
    address,
    read,
    set,
    git,
    write: (path, text) => writeFileSync(join(root, path), text),
    commit(message) {
      git("add", "-A");
      git("commit", "-q", "--allow-empty", "-m", message);
      return git("rev-parse", "HEAD");
    },
    fact: () => JSON.parse(read().parameters[PARAMETER] ?? "null"),
    serves: async () => (await fetch(address)).text(),
    // Runs bin/deploy: { status, text, writes }. It is a child that does not block, because this process is the live address.
    async deploy(words, more = {}) {
      const before = read().calls.length;
      const child = spawn(join(root, "bin/deploy"), words, { cwd: root, env: { ...env, ...more } });
      let text = "";
      for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (text += data));
      const status = await new Promise((resolve) => child.on("close", resolve));
      return { status, text, writes: read().calls.slice(before).filter(({ write }) => write).map(({ call }) => call) };
    },
  };
}
