// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Reads the part of YAML that a workflow uses, and keeps the line of each value, with no package: the check of the
// workflows also runs in a repository that has no package.json. What it cannot read is a fault, never a pass.
//
// A node is { map: [{ key, line, value }] }, { seq: [node] } or { text, line, comment, lines }. `lines` is set for a
// block scalar (`|`, `>`): its lines as written, the first one at `line`.

const BLANK = /^\s*(#.*)?$/;
const KEY = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s"'#&*!|>[{-][^#]*?|-[^\s#][^#]*?):(?:\s+(.*))?$/;
const BLOCK = /^[|>][+-]?\d*[+-]?\s*(?:#.*)?$/;
const indentOf = (line) => line.length - line.trimStart().length;
const unquote = (text) => (/^(".*"|'.*')$/s.test(text) ? text.slice(1, -1) : text);

// The text of a value and its comment. A "#" inside quotes is part of the text.
function split(source) {
  const text = source.trim();
  const quoted = text.match(/^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')\s*(?:#(.*))?$/);
  if (quoted) return { text: unquote(quoted[1]), comment: quoted[2]?.trim() ?? "" };
  const at = text.search(/(^|\s)#/);
  return at === -1 ? { text, comment: "" } : { text: text.slice(0, at).trim(), comment: text.slice(at).replace(/^\s*#/, "").trim() };
}

export function readYaml(source) {
  const lines = source.split(/\r?\n/);
  const faults = [];
  let at = 0;

  const next = () => {
    while (at < lines.length && (BLANK.test(lines[at]) || /^(---|\.\.\.)\s*$/.test(lines[at]))) at += 1;
    return at < lines.length ? indentOf(lines[at]) : -1;
  };

  // A value that stands after a key or a dash. The lines that are deeper than `indent` belong to it.
  function inline(rest, indent) {
    const line = at + 1;
    let text = rest.replace(/^(&\S+|!\S+)\s*/, "");
    at += 1;
    if (BLOCK.test(text)) {
      const block = [];
      while (at < lines.length && (lines[at].trim() === "" || indentOf(lines[at]) > indent)) block.push(lines[at++]);
      return { text: block.join("\n"), line: line + 1, comment: "", lines: block };
    }
    if (text === "" || text.startsWith("#")) {
      const depth = next();
      if (depth > indent || (depth === indent && /^-(\s|$)/.test(lines[at].trim()))) return node(depth);
      return { text: "", line, comment: "" };
    }
    if (text.startsWith("*")) faults.push({ line, text: "an alias: write the value in full, so that the check can read it" });
    const parts = [split(text)];
    while (at < lines.length && !BLANK.test(lines[at]) && indentOf(lines[at]) > indent) parts.push(split(lines[at++]));
    const value = unquote(parts.map((part) => part.text).join(" "));
    if (/^[[{]/.test(value) && /\b(uses|run|ref|repository|script)["']?\s*:/.test(value)) {
      faults.push({ line, text: "a step or its values in {...}: write one key on each line, so that the check can read it" });
    }
    return { text: value, line, comment: parts[0].comment };
  }

  function node(indent) {
    const first = lines[at].trim();
    if (/^-(\s|$)/.test(first)) {
      const seq = [];
      while (next() === indent && /^-(\s|$)/.test(lines[at].trim())) {
        const rest = lines[at].trim().slice(1).trim();
        if (rest === "" || rest.startsWith("#")) seq.push(inline("", indent));
        else {
          // The item starts on the line of its dash: read it as if the dash were a space.
          const column = lines[at].indexOf(rest, indent + 1);
          lines[at] = " ".repeat(column) + rest;
          seq.push(node(column));
        }
      }
      return { seq };
    }
    if (KEY.test(first)) {
      const map = [];
      while (next() === indent && !/^-(\s|$)/.test(lines[at].trim())) {
        const entry = lines[at].trim().match(KEY);
        if (!entry) {
          faults.push({ line: at + 1, text: "the check cannot read this line" });
          at += 1;
          continue;
        }
        const line = at + 1;
        map.push({ key: unquote(entry[1]), line, value: inline(entry[2] ?? "", indent) });
      }
      return { map };
    }
    return inline(first, indent - 1);
  }

  const root = next() === -1 ? { map: [] } : node(next());
  if (next() !== -1) faults.push({ line: at + 1, text: "the check cannot read the file from this line" });
  return { root, faults };
}

export const get = (node, key) => node?.map?.find((entry) => entry.key === key)?.value;
