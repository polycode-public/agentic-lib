// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The documents of one commit: the files that they name, and the text that a session loads at its start.

const NAMED = /\.(js|mjs|cjs|ts|java|sh|py|yml|yaml|json|jsonl|toml|html|css)$/;
const HISTORY = /(^|\/)(_developers|archive|reports|sessions|node_modules|target)\/|(^|\/)(REPORT_|CHANGELOG)/;
// Files that a program or a session makes, and that no repository keeps.
const NOT_KEPT = /(^|\/)(node_modules|target|\.collab|events|sessions|test-results)\/|(^|\/)settings\.local\.json$/;

export const isDocument = (file) => file.endsWith(".md") && !HISTORY.test(file);

// The files that a text in backticks names, without line numbers, placeholders or patterns.
export function namedPaths(code) {
  return code
    .split(/\s+/)
    .map((token) => token.replace(/^["'(]+|["'),;.]+$/g, "").replace(/(:\d+(-\d+)?|:[\w$.]+|#[\w-]+)$/, "").replace(/^\.\//, ""))
    .filter((path) => path.includes("/") && NAMED.test(path) && !/[<>*{}$|=…]|:\/\/|^[/~@]|\.\.\./.test(path) && !NOT_KEPT.test(path));
}

// The output of `git grep -o` on a commit: "<sha>:<document>:`text`".
export function parseNamed(text) {
  return text
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      const [, document, code] = line.match(/^[0-9a-f]+:(.+?):`([^`]*)`$/) ?? [];
      return document && isDocument(document) ? namedPaths(code).map((path) => ({ document, path })) : [];
    });
}

const holds = (files, path) => files.has(path) || [...files].some((file) => file.endsWith(`/${path}`));

// The file of `files` that a path names: itself, or a file whose end is the path. "" is a file that is gone.
// null is a file of a sibling repository (`siblings` holds their files by folder), and undefined is a path
// into a folder that was not read.
export function resolve(path, document, files, siblings = {}) {
  if (path.startsWith("../")) {
    const [, folder, ...rest] = path.split("/");
    if (!siblings[folder]) return undefined;
    return siblings[folder].has(rest.join("/")) ? null : "";
  }
  const beside = `${document.slice(0, document.lastIndexOf("/") + 1)}${path}`;
  if (files.has(path)) return path;
  if (files.has(beside)) return beside;
  for (const file of files) if (file.endsWith(`/${path}`)) return file;
  return Object.values(siblings).some((own) => holds(own, path)) ? null : "";
}

// Documents that say what a person decided, ruled or agreed, and test data. The code does not give their
// text, so no worker writes them again: their dead references are read, and nothing else.
const NEVER_WRITTEN = [
  ["instructions of a session", /(^|\/)(CLAUDE|AGENTS)\.md$|(^|\/)(\.claude|\.github|prompts|skills)\//],
  ["plan", /(^|\/)(PLAN_|WAVE_SET_)[^/]*$|(^|\/)(NEXT|INBOX)\.md$|(^|\/)plans\//],
  ["decision record", /(^|\/)(decisions|adr)\/|(^|\/)(DECISION|ADR[-_])[^/]*$/i],
  ["legal text", /(^|\/)[^/]*(LICEN[CS]|TRADEMARK|SECURITY|PRIVACY|TERMS|NOTICE)[^/]*$/],
  ["runbook", /(^|\/)runbooks?\/|(^|\/)RUNBOOK[^/]*$/i],
  ["text of a person", /(^|\/)marketing\//],
  ["file of the kit", /^\.agentic-lib\/|^worker\/WORKER\.md$/],
  ["test data", /(^|\/)(fixtures|vendor|docs-out)\//],
];

// Why no worker writes the document again, or null.
export const neverWritten = (file) => NEVER_WRITTEN.find(([, pattern]) => pattern.test(file))?.[0] ?? null;

const changedOf = (changedAt, file) => changedAt.get(file) ?? 0;

// For each document that names a file: the files that it names and that changed after it was last changed or
// checked, and the paths that no repository holds. `checked` holds, by document, the time of the commit that
// it was checked at and the files of that commit.
export function documentStates(named, files, changedAt, siblings, checked = new Map()) {
  const seen = new Set();
  const states = new Map();
  for (const { document, path } of named) {
    const key = `${document}\0${path}`;
    if (seen.has(key)) continue;
    const file = resolve(path, document, files, siblings);
    if (file === undefined) continue;
    seen.add(key);
    if (!states.has(document)) states.set(document, { document, named: 0, existing: new Set(), changed: [], gone: [] });
    const state = states.get(document);
    state.named++;
    const check = checked.get(document);
    if (file) state.existing.add(file);
    if (file === "") state.gone.push(path);
    else if (file && changedOf(changedAt, file) > Math.max(changedOf(changedAt, document), check?.at ?? 0)) state.changed.push(file);
  }
  return [...states.values()];
}

// The documents to write again, the furthest behind first. A path that was already gone at the check of a
// document that has not changed since does not count: the check saw it.
export function writeOrder(states, changedAt, siblings, checked = new Map()) {
  return states
    .filter(({ document }) => !neverWritten(document))
    .map((state) => {
      const check = checked.get(state.document);
      const seen = check && changedOf(changedAt, state.document) <= check.at;
      const gone = seen ? state.gone.filter((path) => resolve(path, state.document, check.files, siblings) !== "") : state.gone;
      return { ...state, gone, changed: [...new Set(state.changed)].sort(), count: state.changed.length };
    })
    .filter(({ count, gone }) => count > 0 || gone.length > 0)
    .sort((a, b) => b.count - a.count || b.gone.length - a.gone.length || a.document.localeCompare(b.document));
}

export const namedFiles = {
  name: "documentsBehind",
  definition: "Files that Markdown documents name in backticks: how many, how many no repository holds, and the documents that name most files changed after them and after their last check.",
  of(named, files, changedAt, siblings, checked) {
    const states = documentStates(named, files, changedAt, siblings, checked);
    const sum = (of) => states.reduce((total, state) => total + of(state), 0);
    const behind = states.filter(({ changed }) => changed.length > 0).sort((a, b) => b.changed.length - a.changed.length || a.document.localeCompare(b.document));
    const furthest = behind.slice(0, 5).map(({ document, changed }) => ({ document, changed: changed.length }));
    return { documents: states.length, named: sum(({ named: count }) => count), gone: sum(({ gone }) => gone.length), behind: behind.length, furthest };
  },
};

// The `description` of the front matter of a skill or an agent.
export const descriptionOf = (text) => text.match(/^---\n[\s\S]*?^description: *(.*(?:\n[ \t]+.*)*)[\s\S]*?^---$/m)?.[1] ?? "";

export const startText = {
  name: "startText",
  definition: "Bytes that a session loads at its start: CLAUDE.md and the description of each skill at the day's last commit.",
  of(claude, skills) {
    const bytes = (text) => Buffer.byteLength(text);
    const descriptions = skills.reduce((sum, text) => sum + bytes(descriptionOf(text)), 0);
    return { claudeMd: bytes(claude), skillDescriptions: descriptions, total: bytes(claude) + descriptions };
  },
};

export const machineText = {
  name: "startTextOfMachine",
  definition: "Bytes of the user and memory instruction files on the laptop, on the day of the read.",
};
