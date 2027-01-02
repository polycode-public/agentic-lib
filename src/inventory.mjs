// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The index of what one repository has: its skills, agents, programs, hooks, workflows and npm scripts.

import { basename } from "node:path";
import { readState } from "./disk.mjs";
import { filesOf } from "./git.mjs";
import { describe, leaderOf } from "./headers.mjs";
import { readPin } from "./pin.mjs";
import { Refusal } from "./refusal.mjs";
import { KIT } from "./sets.mjs";

export const INDEX_FILE = ".agentic-lib/INDEX.md";
// The start of each index that the command wrote. A file with another start is of a person.
const TITLE = "# What this repository has\n\n`agentic-lib index` writes this file";
export const isIndex = (text) => text.replaceAll("\r\n", "\n").startsWith(TITLE);

const IS_TEST = /((^|\/)(tests?|__tests__)\/)|(\.(test|spec)\.[a-z]+$)/;
const HOOKS = [".claude/hooks/", ".githooks/"];
const inFolder = (path, ...folders) => folders.some((folder) => path.startsWith(folder));

const isProgram = (path, { bytes, executable }) =>
  !IS_TEST.test(path) &&
  (inFolder(path, "bin/", "scripts/", ...HOOKS) || executable) &&
  leaderOf(path, bytes.toString("utf8")) !== undefined;

// Each group: its heading, whether a file is in it, and its name in the index. A file is in the first group that has it.
const GROUPS = [
  ["Skills", (path) => /^\.claude\/skills\/[^/]+\/SKILL\.md$/.test(path), (path) => `/${path.split("/")[2]}`],
  ["Agents", (path) => /^\.claude\/agents\/.+\.md$/.test(path), (path) => basename(path, ".md")],
  ["Workflows", (path) => /^\.github\/(workflows\/[^/]+|actions\/.+\/action)\.ya?ml$/.test(path)],
  ["Hooks", (path, state) => inFolder(path, ...HOOKS) && isProgram(path, state)],
  ["Programs", isProgram],
];

const asCode = (text) => (text.includes("`") ? `\`\` ${text} \`\`` : `\`${text}\``);

function originOf(set) {
  if (!set) return "";
  return set === KIT ? " (kit)" : ` (part ${set})`;
}

function npmScripts(target) {
  const { bytes } = readState(target, "package.json");
  if (!bytes) return [];
  try {
    return Object.entries(JSON.parse(bytes.toString("utf8")).scripts ?? {});
  } catch (error) {
    throw new Refusal(`package.json is not valid JSON: ${error.message}`);
  }
}

// Gives the text of the index, the number of things in it, and the paths of the files that say nothing of themselves.
export function takeInventory(target) {
  const paths = filesOf(target);
  if (!paths) throw new Refusal(`${target} is not the root of a git repository. The index is made from git's files.`);
  const laid = new Map(Object.entries(readPin(target)?.files ?? {}));
  const groups = new Map(GROUPS.map(([heading]) => [heading, []]));
  const silent = [];
  for (const path of paths) {
    const state = readState(target, path);
    const group = state.bytes && GROUPS.find(([, has]) => has(path, state));
    if (!group) continue;
    const [heading, , nameOf = (same) => same] = group;
    const text = describe(path, state.bytes.toString("utf8"));
    if (text === "") {
      silent.push(path);
      continue;
    }
    groups.get(heading).push(`- ${asCode(nameOf(path))}: ${text}${originOf(laid.get(path)?.set)}`);
  }
  const scripts = npmScripts(target).map(([name, command]) => `- ${asCode("npm run " + name)}: ${asCode(command)}`);
  const sections = [
    ...groups,
    ["npm scripts", scripts],
    ["With no description", silent.map((path) => `- ${asCode(path)}`)],
  ].filter(([, lines]) => lines.length > 0);
  const text = [
    `${TITLE} from the first comment of each program and workflow, and from the \`description\` of each skill and agent. Do not change it by hand. Run the command again after you add or change one.`,
    ...sections.flatMap(([heading, lines]) => [`## ${heading}`, lines.join("\n")]),
  ].join("\n\n");
  const count = [...groups.values()].flat().length + scripts.length + silent.length;
  return { text: `${text}\n`, count, silent };
}
