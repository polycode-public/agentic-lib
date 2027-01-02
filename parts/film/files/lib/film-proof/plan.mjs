// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Which films a deploy needs. A film names the files of its pages in `shows` of films/settings.js.

import { matchesGlob } from "node:path";

/**
 * @param {{names: string[], shows?: Record<string, string[]>, changed: string[] | null}} given `changed` is the files that differ
 *   from the last good version, or null when no good version is known. Each page is new then.
 * @returns {{films: string[], notes: string[]}}
 */
export function planOf({ names, shows = {}, changed }) {
  for (const [name, patterns] of Object.entries(shows)) {
    // A film that got another name would never be made again, with no sign of it.
    if (!names.includes(name)) throw new Error(`\`shows\` of films/settings.js names the film "${name}", and there is no films/${name}.js.`);
    if (!Array.isArray(patterns) || patterns.length === 0 || !patterns.every((pattern) => typeof pattern === "string" && pattern)) throw new Error(`\`shows\` of films/settings.js must give "${name}" a list of files.`);
  }
  const isChanged = (name) => changed === null || changed.some((file) => shows[name].some((pattern) => matchesGlob(file, pattern)));
  const without = names.filter((name) => !Object.hasOwn(shows, name));
  return {
    films: names.filter((name) => Object.hasOwn(shows, name) && isChanged(name)),
    notes: without.length > 0 ? [`A deploy never makes these films, because \`shows\` of films/settings.js has no line for them: ${without.join(", ")}.`] : [],
  };
}
