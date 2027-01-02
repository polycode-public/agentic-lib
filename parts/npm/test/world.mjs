// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// A repository with a small package, a registry of npm on this machine, and a program `npm` in front of the real one. The
// real npm packs and installs. Publishing and reading provenance need the live npm, so the stand-in does both.

import "../../../kit/test/kit/own-env.mjs";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const FILES = fileURLToPath(new URL("../files/", import.meta.url));
export const COMMIT = "c".repeat(40);
export const REPOSITORY = "owner/app";

export const manifest = (more = {}) => ({
  name: "@owner/app",
  version: "1.2.3",
  type: "module",
  license: "MIT",
  bin: { app: "app.mjs" },
  exports: "./index.mjs",
  files: ["app.mjs", "index.mjs"],
  repository: { type: "git", url: "git+https://github.com/owner/app.git" },
  ...more,
});

export const SOURCE = { "app.mjs": '#!/usr/bin/env node\nimport { hello } from "./index.mjs";\nconsole.log(hello());\n', "index.mjs": 'export const hello = () => "hello";\n' };

// The answer of npm for the provenance of a version.
export function audit({ version = "1.2.3", repository = REPOSITORY, ref = `refs/tags/v${version}`, commit = COMMIT } = {}) {
  const workflow = { repository: `https://github.com/${repository}`, ref, path: ".github/workflows/npm-release.yml" };
  const statement = { predicate: { buildDefinition: { externalParameters: { workflow }, resolvedDependencies: [{ digest: { gitCommit: commit } }] } } };
  const payload = Buffer.from(JSON.stringify(statement)).toString("base64");
  const attestationBundles = [{ predicateType: "https://slsa.dev/provenance/v1", bundle: { dsseEnvelope: { payload } } }];
  return { invalid: [], missing: [], verified: [{ name: "@owner/app", version, attestationBundles }] };
}

const SHIM = `#!/usr/bin/env node
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const args = process.argv.slice(2);
const { calls, registry, answers, npm } = JSON.parse(readFileSync(new URL("./world.json", import.meta.url), "utf8"));
appendFileSync(calls, JSON.stringify(args) + "\\n");
if (args[0] === "publish") {
  const answer = await fetch(registry, { method: "PUT", body: readFileSync(args[1]) });
  process.exit(answer.ok ? 0 : 1);
}
if (args[0] === "audit") {
  const [answer, ...rest] = JSON.parse(readFileSync(answers, "utf8"));
  if (rest.length > 0) writeFileSync(answers, JSON.stringify(rest));
  console.log(JSON.stringify(answer));
  process.exit(0);
}
process.exit(spawnSync(npm, args, { stdio: "inherit" }).status);
`;

// The environment of GitHub that the setup makes, as GitHub answers it, and one answer for each path.
const AT = `repos/${REPOSITORY}/environments/npm`;
export const environmentOf = (rules, policy = { protected_branches: false, custom_branch_policies: true }) => ({
  [AT]: { name: "npm", deployment_branch_policy: policy },
  [`${AT}/deployment-branch-policies?per_page=100`]: { total_count: rules.length, branch_policies: rules.map((rule, index) => ({ id: index + 1, ...rule })) },
});
export const TAG_RULE = { name: "v*", type: "tag" };

const GH = `#!/usr/bin/env node
import { readFileSync } from "node:fs";
const answer = JSON.parse(readFileSync(new URL("./github.json", import.meta.url), "utf8"))[process.argv[3]];
if (typeof answer === "object") console.log(JSON.stringify(answer));
else {
  console.error("gh: no (HTTP " + (answer ?? 404) + ")");
  process.exitCode = 1;
}
`;

export async function world({ github = environmentOf([TAG_RULE]), pkg = manifest(), source = SOURCE, published = [], audits = [audit()], hidden = 0, onMain = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "npm-part-"));
  const repo = join(root, "repo");
  const versions = new Map();
  let known = published !== null;
  let hide = 0;
  const put = (version, file) => versions.set(version, file);
  for (const version of published ?? []) put(version, Buffer.from(""));

  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    if (request.method === "PUT") {
      put(pkg.version, Buffer.concat(chunks));
      hide = hidden;
      return response.end("{}");
    }
    if (request.url.endsWith(".tgz")) return response.end(versions.get(request.url.slice(1, -4)));
    if (!known) return response.writeHead(404).end("{}");
    // After the publication the registry hides the version for some requests, as npm does.
    const shown = [...versions].filter(() => hide === 0);
    if (hide > 0) hide -= 1;
    const entries = shown.map(([version, file]) => {
      const integrity = `sha512-${createHash("sha512").update(file).digest("base64")}`;
      return [version, { name: pkg.name, version, bin: pkg.bin, dist: { integrity, tarball: `${registry}/${version}.tgz` } }];
    });
    return response.end(JSON.stringify({ name: pkg.name, "dist-tags": shown.length ? { latest: shown.at(-1)[0] } : {}, versions: Object.fromEntries(entries) }));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  // A step below that fails gives no world that a test can close. So the server holds no process: one that runs does.
  server.unref();
  const registry = `http://127.0.0.1:${server.address().port}`;

  const write = (file, content, mode) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
    if (mode) chmodSync(join(root, file), mode);
  };
  write("repo/package.json", JSON.stringify({ ...pkg, publishConfig: { registry, ...pkg.publishConfig } }));
  for (const [file, text] of Object.entries(source)) write(`repo/${file}`, text);
  // The checkout of a workflow: one commit, which is on main with a later one after it, or beside main.
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root, stdio: "pipe" });
  const upstream = join(root, "source");
  git("init", "-q", "-b", "main", upstream);
  git("-C", upstream, "commit", "-q", "--allow-empty", "-m", "first");
  if (!onMain) git("-C", upstream, "switch", "-q", "-c", "other");
  git("-C", upstream, "commit", "-q", "--allow-empty", "-m", "the release");
  git("-C", upstream, "tag", "release");
  git("-C", upstream, "switch", "-q", "main");
  git("-C", upstream, "commit", "-q", "--allow-empty", "-m", "later");
  git("clone", "-q", "--depth", "1", "--branch", "release", `file://${upstream}`, join(root, "checkout"));
  renameSync(join(root, "checkout/.git"), join(repo, ".git"));
  write("bin/package.json", '{ "type": "module" }');
  write("bin/npm", SHIM, 0o755);
  write("bin/gh", GH, 0o755);
  write("bin/github.json", JSON.stringify(github));
  const npm = join(dirname(process.execPath), "npm");
  write("bin/world.json", JSON.stringify({ calls: join(root, "calls"), registry, answers: join(root, "answers"), npm }));
  write("answers", JSON.stringify(audits));
  write("calls", "");

  const env = { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}`, npm_config_cache: join(root, "cache"), npm_config_registry: registry, NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1" };
  for (const name of Object.keys(env)) if (/^(GITHUB_|NODE_TEST_CONTEXT|NODE_USE_ENV_PROXY|https?_proxy$)/i.test(name)) delete env[name];

  return {
    repo,
    versions,
    calls: (command) => readFileSync(join(root, "calls"), "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter(([first]) => first === command),
    // Not spawnSync: the registry answers from this process.
    run: (args, more = {}) =>
      new Promise((done) => {
        const child = spawn(process.execPath, [join(FILES, "bin/npm-release"), ...args], { cwd: repo, env: { ...env, ...more } });
        let out = "";
        for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (out += data));
        child.on("close", (code) => done({ code, out }));
      }),
    forget: () => (known = false),
    close: () => {
      server.close();
      server.closeAllConnections();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

export const RUN = { GITHUB_REPOSITORY: REPOSITORY, GITHUB_REF_NAME: "v1.2.3", GITHUB_SHA: COMMIT };
