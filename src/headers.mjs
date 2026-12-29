// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Reads what a file says about itself: the first comment of a program or a workflow, or the key `description` of a
// skill. It asks for no special header.

import { basename, extname } from "node:path";

const SLASH = new Set([".js", ".mjs", ".cjs", ".ts", ".mts", ".cts"]);
const HASH = new Set([".sh", ".bash", ".zsh", ".py", ".rb", ".yml", ".yaml"]);
const NOISE = /^(SPDX-|Copyright|eslint|prettier-|@ts-|shellcheck |global |-\*-|@license|[-=*#]{4})/i;
// Lines that can stand before the first comment.
const BEFORE = /^(#!.*|---|name:.*|["']use strict["'];?|set -[a-z].*)$/;
const SHORT = 50;
const LONGEST = 240;

// The leader of a line comment: "//", "#", or undefined for a file that is not a program.
export function leaderOf(path, text) {
  const extension = extname(path);
  if (SLASH.has(extension)) return "//";
  if (HASH.has(extension)) return "#";
  const first = text.startsWith("#!") && extension === "" ? text.slice(0, text.indexOf("\n")) : "";
  if (first === "") return undefined;
  return /\b(node|deno|bun)\b/.test(first) ? "//" : "#";
}

// The comment lines at the top, each with no leader. A blank line, and a comment with no text, is "".
function commentLines(text, leader) {
  const [open, close] = leader === "//" ? ["/*", "*/"] : ['"""', '"""'];
  const found = [];
  let inside = false;
  for (const line of text.split(/\r?\n/).map((one) => one.trim())) {
    const opens = !inside && line.startsWith(open);
    if (inside || opens) {
      const [said, ...after] = (opens ? line.slice(open.length) : line).split(close);
      found.push(said.replace(/^\*+/, "").trim());
      inside = after.length === 0;
    } else if (line === "" || BEFORE.test(line)) found.push("");
    else if (line.startsWith(leader)) found.push(line.slice(leader.length).trim());
    else break;
  }
  return found;
}

// "tool.sh — what it does" and "tool.sh: what it does" say the name again.
function withoutName(line, path) {
  const name = [path, basename(path)].find((one) => line.startsWith(one));
  if (!name) return line;
  const rest = line.slice(name.length);
  if (rest === "") return "";
  return /^\s*[—–:-]/.test(rest) ? rest.replace(/^\s*[—–:-]/, "").trim() : line;
}

// The first sentence, and the next ones when it is as short as "Stop hook."
function opening(text) {
  let said = "";
  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    if (said.length >= SHORT) break;
    said = `${said} ${sentence}`.trim();
  }
  return said.length > LONGEST ? `${said.slice(0, LONGEST - 1).trimEnd()}…` : said;
}

function firstComment(path, text, leader) {
  const paragraph = [];
  for (const line of commentLines(text, leader)) {
    if (NOISE.test(line)) continue;
    const said = withoutName(line, path);
    if (said !== "") paragraph.push(said);
    else if (paragraph.length > 0) break;
  }
  return paragraph.join(" ");
}

// A key of the YAML at the top level, on one line or on the indented lines after it.
function yamlText(text, key) {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((line) => line.startsWith(`${key}:`));
  if (at < 0) return "";
  const after = lines.slice(at + 1);
  const end = after.findIndex((line) => line.trim() !== "" && !/^\s/.test(line));
  const first = lines[at].slice(key.length + 1).trim();
  const all = [first.replace(/^[>|][+-]?$/, ""), ...after.slice(0, end < 0 ? after.length : end)];
  return all
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/^(["'])(.*)\1$/, "$2");
}

const frontMatter = (text) => text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";

// What the file says that it does, in a sentence or two, or "" when it says nothing.
export function describe(path, text) {
  if (path.endsWith(".md")) return opening(yamlText(frontMatter(text), "description"));
  if (/^action\.ya?ml$/.test(basename(path))) return opening(yamlText(text, "description"));
  const leader = leaderOf(path, text);
  return leader ? opening(firstComment(path, text, leader)) : "";
}
