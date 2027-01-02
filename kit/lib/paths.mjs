// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The tracking documents name files of the repositories beside this one. From this folder each such path needs its
// repository's folder in front of it: `scripts/x.sh` becomes `../app/scripts/x.sh`. A repository that stands alone has
// no such path, so its documents stay as they are.

import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const isFolder = (path) => existsSync(path) && statSync(path).isDirectory();

// A path in a document can end in a line number, a function or a list of names: the file is what comes before.
export const fileOf = (path) => path.replace(/(:\d+(-\d+)?|:[\w$.]+|#[\w-]+)$/, "");
const found = (folder, path) => existsSync(join(folder, fileOf(path)));

function foldersOf(repositories) {
  const names = new Set();
  for (const { path } of repositories) {
    if (!isFolder(path)) continue;
    for (const name of readdirSync(path)) if (name !== "node_modules" && isFolder(join(path, name))) names.add(name);
  }
  return names;
}

// Returns the text with each path placed, and the paths that no repository holds.
// `first` is the repository that a line with no **Repository** of its own belongs to.
export function placePaths(text, { here, repositories, first = null }) {
  const all = Object.values(repositories).filter(({ path }) => path !== here);
  const folders = foldersOf(all);
  const missing = [];
  let fenced = false;

  const place = (token, order, line) => {
    const [, before, path, after] = token.match(/^(["'(]*(?:\.\/)?)(.*?)(["'),;.]*)$/);
    if (/[<>*{}$|=]/.test(path)) return token;
    if (path.startsWith("../")) {
      if (!found(here, path)) missing.push({ line, path });
      return token;
    }
    if (!path.includes("/") || !folders.has(path.split("/")[0]) || found(here, path)) return token;
    const home = order.find((repository) => found(repository.path, path));
    if (home) return `${before.replace("./", "")}../${home.folder}/${path}${after}`;
    missing.push({ line, path });
    return token;
  };

  const lines = text.split("\n").map((line, index) => {
    if (line.startsWith("```")) fenced = !fenced;
    if (fenced) return line;
    const named = line.match(/\*\*Repository\*\*: ([a-z, 0-9]+)\./)?.[1].split(", ") ?? [first];
    const order = [...all].sort((a, b) => named.includes(b.name) - named.includes(a.name) || (b.name === first) - (a.name === first));
    return line.replace(/`([^`]+)`/g, (_, code) => `\`${code.split(" ").map((token) => place(token, order, index + 1)).join(" ")}\``);
  });
  return { text: lines.join("\n"), missing };
}
