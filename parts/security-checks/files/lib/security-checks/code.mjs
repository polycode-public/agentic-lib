// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// ESLint's security rules on the JavaScript of the repository, with a configuration that is here and nowhere else. It
// does not read eslint.config.js of the project, and no comment in a file turns a rule off.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const TOOLS = ["eslint@9.39.4", "eslint-plugin-security@4.0.1"];
export const TOOLS_FOLDER = "target/security-tools";

// The tools are in the main checkout, for it and for each of its worktrees: one download serves them all, whichever of them
// asks for it, and before or after a worktree is made.
export function toolsFolder(root) {
  const link = join(root, ".git");
  const isLink = existsSync(link) && !statSync(link).isDirectory();
  const main = isLink && readFileSync(link, "utf8").match(/^gitdir: (.+)\/\.git\/worktrees\/[^/\n]+\s*$/)?.[1];
  return join(main ? resolve(root, main) : root, TOOLS_FOLDER);
}

export const isJavaScript = (file) => /\.(js|mjs|cjs|jsx)$/.test(file);

// The first three fire on most lines that use a variable as a key or a path, and the fourth on many expressions that
// run in linear time. People then stop reading the result. CodeQL follows a slow expression to its input.
const OFF = ["security/detect-object-injection", "security/detect-non-literal-fs-filename", "security/detect-non-literal-regexp", "security/detect-unsafe-regex"];

async function load(root) {
  const folders = [process.env.SECURITY_CHECKS_TOOLS, toolsFolder(root), root].filter(Boolean);
  for (const folder of folders) {
    try {
      const require = createRequire(join(folder, "package.json"));
      const [eslint, security] = ["eslint", "eslint-plugin-security"].map((name) => require.resolve(name));
      const { ESLint } = await import(pathToFileURL(eslint));
      return { ESLint, security: (await import(pathToFileURL(security))).default };
    } catch (error) {
      if (error.code !== "MODULE_NOT_FOUND") throw error;
    }
  }
  return undefined;
}

export function installTools(root) {
  const { status } = spawnSync("npm", ["install", "--no-save", "--no-audit", "--no-fund", "--ignore-scripts", "--prefix", toolsFolder(root), ...TOOLS], { stdio: "inherit" });
  return status === 0;
}

export async function codeFindings(root, files) {
  const javascript = files.filter(isJavaScript);
  if (javascript.length === 0) return { findings: [], summary: "no JavaScript" };
  const tools = await load(root);
  if (!tools) {
    return { findings: [{ file: "bin/security-checks", what: "tools", text: "ESLint or eslint-plugin-security is not installed. Run `bin/security-checks tools`" }] };
  }
  const manifest = join(root, "package.json");
  const isModule = existsSync(manifest) && JSON.parse(readFileSync(manifest, "utf8")).type === "module";
  const rules = { ...tools.security.configs.recommended.rules, "no-implied-eval": "error", "no-new-func": "error" };
  for (const rule of OFF) rules[rule] = "off";
  const lint = (list, sourceType) =>
    new tools.ESLint({
      cwd: root,
      overrideConfigFile: true,
      errorOnUnmatchedPattern: false,
      overrideConfig: [
        { files: ["**/*.{js,mjs,cjs,jsx}"], plugins: { security: tools.security }, linterOptions: { noInlineConfig: true }, rules },
        { files: ["**/*.{js,jsx}"], languageOptions: { sourceType, parserOptions: { ecmaFeatures: { jsx: true } } } },
        { files: ["**/*.mjs"], languageOptions: { sourceType: "module" } },
      ],
    }).lintFiles(list);
  const [first, second] = isModule ? ["module", "commonjs"] : ["commonjs", "module"];
  // A repository can have files of both kinds, whatever package.json says: read again what the first kind cannot.
  const results = await lint(javascript, first);
  const unread = results.filter((result) => result.messages.some(({ fatal }) => fatal)).map((result) => result.filePath);
  const again = new Map((unread.length > 0 ? await lint(unread, second) : []).map((result) => [result.filePath, result]));
  const findings = [];
  for (const one of results) {
    const retried = again.get(one.filePath);
    const result = retried && !retried.messages.some(({ fatal }) => fatal) ? retried : one;
    const file = relative(realpathSync(root), realpathSync(result.filePath));
    for (const { ruleId, fatal, line, message } of result.messages) {
      if (!ruleId && !fatal) continue;
      findings.push({ file, line, what: ruleId ?? "unreadable", text: `${ruleId ?? "ESLint cannot read the file"}: ${message}` });
    }
  }
  return { findings, summary: `${javascript.length} files of JavaScript` };
}
