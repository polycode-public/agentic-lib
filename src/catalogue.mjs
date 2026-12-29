// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The catalogue of the parts, made from their part.toml. It has two forms: parts/README.md of this package, and
// .agentic-lib/PARTS.md, which the command lays in each repository.

import { VERSION } from "./package.mjs";
import { partNames, readPart } from "./sets.mjs";

export const CATALOGUE_FILE = ".agentic-lib/PARTS.md";

const LICENCE = "<!-- SPDX-License-Identifier: MIT -->\n<!-- Copyright (C) 2026 Polycode Limited -->";

const inOneLine = (texts) => texts.map((text) => text.trim().replace(/\.$/, "")).join("; ") + ".";
const asCode = (names) => names.map((name) => `\`${name}\``).join(", ");

// "NAME: what it is for" with the name as code.
const asSecret = (text) => text.replace(/^[A-Z][A-Z0-9_]*/, (name) => `\`${name}\``);

export const skillsOf = ({ files }) =>
  [...files.keys()].map((path) => path.match(/^\.claude\/skills\/([^/]+)\/SKILL\.md$/)?.[1]).filter(Boolean);

function sectionOf(name, level) {
  const part = readPart(name);
  const { suits, proof, requires, needs } = part;
  const { accounts = [], secrets = [], tools = [], cost, person = [] } = needs;
  const skills = skillsOf(part).map((skill) => `/${skill}`);
  const lines = [
    ["Suits an intent with", suits.length > 0 && inOneLine(suits)],
    ["Adds the parts", requires.length > 0 && `${asCode(requires)}.`],
    ["Skills", skills.length > 0 && `${asCode(skills)}.`],
    ["Accounts", accounts.length > 0 && inOneLine(accounts)],
    ["Secrets", secrets.length > 0 && inOneLine(secrets.map(asSecret))],
    ["Tools", tools.length > 0 && inOneLine(tools)],
    ["Cost", cost],
    ["Steps of a person", person.length > 0 && inOneLine(person)],
    ["Proof", proof],
  ];
  const list = lines.filter(([, text]) => text).map(([label, text]) => `- **${label}:** ${text}`);
  return [`${level} ${name}`, part.summary ?? "", list.join("\n")];
}

const document = (blocks) => `${blocks.filter(Boolean).join("\n\n")}\n`;

export const packageCatalogue = () =>
  document([
    LICENCE,
    "# The parts",
    "`npm run catalogue` writes this file from `parts/*/part.toml`. Do not change it by hand: `npm test` fails when it is behind. `src/README.md` describes the keys.",
    "A part is one capability that a repository adds with `agentic-lib add <part>` and takes away with `agentic-lib remove <part>`.",
    ...partNames().flatMap((name) => sectionOf(name, "##")),
  ]);

export function repositoryCatalogue(added) {
  const offered = partNames().filter((name) => !added.includes(name));
  const command = `npx -y github:polycode-public/agentic-lib#v${VERSION}`;
  return document([
    LICENCE,
    "# The parts of the factory",
    "agentic-lib writes this file. Do not change it: `agentic-lib check` fails on a change.",
    'A part is one capability. Compare the lines "Suits an intent with" with `INTENT.md`. Show the person the parts that suit it, with the cost and the steps of a person. Then add those that the person chose.',
    `\`\`\`sh\n${command} add <part>\n${command} remove <part>\n\`\`\``,
    "## Added here",
    ...(added.length > 0 ? added.toSorted().flatMap((name) => sectionOf(name, "###")) : ["None."]),
    "## On offer",
    ...(offered.length > 0 ? offered.flatMap((name) => sectionOf(name, "###")) : ["None."]),
  ]);
}
