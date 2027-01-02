// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// A small package for the tests of the kit commands: this repository's bin/, src/ and seeds/, with a fixture kit and a
// fixture part. Each test runs the real command line of that package on a temporary repository.

import "../kit/test/kit/own-env.mjs";
import { spawnSync } from "child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";

export const ROOT = join(import.meta.dirname, "..");
const folders = [];

export function newFolder(name = "agentic-lib-kit-") {
  folders.push(mkdtempSync(join(tmpdir(), name)));
  return folders.at(-1);
}

// A folder that is the root of a git repository, as each command that lays files asks for.
export function newRepository() {
  const folder = newFolder();
  spawnSync("git", ["init", "-q", "-b", "main", folder]);
  return folder;
}

export const removeFolders = () =>
  folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true, force: true }));

export function write(folder, files) {
  for (const [path, content] of Object.entries(files)) {
    const file = join(folder, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      typeof content === "string" || Buffer.isBuffer(content) ? content : JSON.stringify(content, null, 2) + "\n",
    );
  }
}

export const read = (folder, path) => readFileSync(join(folder, path), "utf8");
export const readJson = (folder, path) => JSON.parse(read(folder, path));

const contentAt = (file) => {
  const stat = lstatSync(file);
  return stat.isFile() ? { text: readFileSync(file, "utf8"), executable: (stat.mode & 0o100) !== 0 } : "a link";
};

// Every file of a folder with its content and its executable bit, but for those of git.
export function tree(folder) {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory());
  const paths = files
    .map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1))
    .filter((path) => !path.startsWith(".git/"))
    .sort();
  return Object.fromEntries(paths.map((path) => [path, contentAt(join(folder, path))]));
}

export const GUARD = { type: "command", command: "guard.mjs", timeout: 15 };

const KIT_TOML = `
leave = ["README.md", "test/"]
once = ["repositories.toml", "NEXT.md"]
verbatim = ["raw.txt"]
[rename]
"gitignore" = ".gitignore"
"npmrc" = ".npmrc"
[merge]
"settings.json" = "keys"
"package.json" = "keys"
".gitignore" = "lines"
`;

export const KIT = {
  "kit.toml": KIT_TOML,
  "README.md": "about the kit\n",
  "test/tool.test.mjs": "",
  "repositories.toml": '[supervisor]\nfolder = "{{folder}}"\ngithub = "{{github}}"\ncheck = "npm test"\n',
  "NEXT.md": "# The board of {{folder}}\n",
  "bin/tool": "#!/bin/sh\necho {{check}}\n",
  "lib/a.mjs": "export const a = 1;\n",
  ".github/workflows/x.yml": "name: x\n# {{github}} ${{ github.ref }} ${{matrix}}\n",
  "raw.txt": "{{not_a_fact}}\n",
  "npmrc": "ignore-scripts=true\n",
  "gitignore": "node_modules/\n\n# secrets\n.env\n",
  "package.json": { engines: { node: ">=24.0.0" }, scripts: { kit: "bin/tool" } },
  "settings.json": {
    permissions: { deny: ["push --force"] },
    hooks: { PreToolUse: [{ matcher: "Bash", hooks: [GUARD] }] },
  },
};

const PART = {
  "part.toml": 'summary = "Extra."\nonce = ["extra.toml"]\n',
  "files/extra/run": "#!/bin/sh\necho {{folder}}\n",
  "files/extra.toml": "a = 1\n",
  "files/package.json": { scripts: { extra: "extra/run" }, devDependencies: { extra: "1.0.0" } },
  "files/settings.json": { permissions: { deny: ["extra"] } },
};

// `kit` and `part` change the fixture: a path with undefined is left out. `parts` adds parts, each with its files.
export function newPackage({ version = "9.0.0", kit = {}, part = {}, parts = {} } = {}) {
  const folder = newFolder("agentic-lib-package-");
  for (const path of ["bin", "src", "seeds", "missions", ".npmignore", ".gitignore"])
    cpSync(join(ROOT, path), join(folder, path), { recursive: true });
  symlinkSync(join(ROOT, "node_modules"), join(folder, "node_modules"));
  const present = (files) => Object.fromEntries(Object.entries(files).filter(([, content]) => content !== undefined));
  write(folder, { "package.json": { ...readJson(ROOT, "package.json"), version } });
  write(join(folder, "kit"), present({ ...KIT, ...kit }));
  write(join(folder, "parts/extra"), present({ ...PART, ...part }));
  for (const [name, files] of Object.entries(parts)) write(join(folder, "parts", name), files);
  cpSync(join(ROOT, "parts/engine"), join(folder, "parts/engine"), { recursive: true });
  for (const path of ["kit/bin/tool", "parts/extra/files/extra/run"]) {
    if (existsSync(join(folder, path))) chmodSync(join(folder, path), 0o755);
  }
  return folder;
}

// Runs a command of a package: { code, out, lines }, where `out` holds both streams.
export function run(from, ...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(from, "bin/agentic-lib.js"), ...args], {
    encoding: "utf8",
  });
  return { code: status, out: stdout + stderr, lines: (stdout + stderr).trim().split("\n") };
}
