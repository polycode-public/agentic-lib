// SPDX-License-Identifier: MIT
// Copyright (C) 2027 Polycode Limited

// "type": "module" in package.json makes each .js file a module, where require() and module.exports do not work. So where
// package.json has no type, and a file of the person uses them, the absent type is a value of theirs.

import { dirname } from "node:path";
import { readState } from "./disk.mjs";
import { filesOf } from "./git.mjs";

// Each is a test of one line, with no space at its start.
const IS_COMMENT = /^(?:\/\/|\/?\*)/;
const IS_COMMONJS = /(?<![\w.$"'`])require\s?\(|\bmodule\.exports\b|(?:^exports\.\w)/;
const IS_MODULE = /(?:^import[ "'{*]|^export )|\bcreateRequire\b/;

function isCommonJs(text) {
  const lines = text.split("\n").map((line) => line.trim());
  const code = lines.filter((line) => !IS_COMMENT.test(line));
  return code.some((line) => IS_COMMONJS.test(line)) && !code.some((line) => IS_MODULE.test(line));
}

// A line that names the files of the person that would stop, or undefined. `laid` has the paths of the pin. A folder with a
// package.json of its own has its own type.
export function stoppedByModules(target, laid = {}) {
  const paths = filesOf(target) ?? [];
  const folders = new Set(paths.filter((path) => path.endsWith("/package.json")).map(dirname));
  const hasOwnType = (path) => {
    for (let folder = dirname(path); folder !== "."; folder = dirname(folder)) if (folders.has(folder)) return true;
    return false;
  };
  const found = paths.filter((path) => {
    if (!path.endsWith(".js") || Object.hasOwn(laid, path) || /(^|\/)node_modules\//.test(path) || hasOwnType(path))
      return false;
    return isCommonJs(readState(target, path).bytes?.toString("utf8") ?? "");
  });
  if (found.length === 0) return undefined;
  const more = found.length > 3 ? ` and ${found.length - 3} more` : "";
  return `package.json has no type, and with the "module" of the package these would stop, because they use require() or module.exports: ${found.slice(0, 3).join(", ")}${more}. Give them the name .cjs, or take "type" out again`;
}
