// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import { change, printChange } from "../change.mjs";
import { readMission, runEngine } from "../engine.mjs";
import { requireGit } from "../git.mjs";
import { ADOPT, DRY_RUN, readOptions } from "../options.mjs";
import { readPin, requireCurrentPin } from "../pin.mjs";
import { WrongUsage } from "../refusal.mjs";
import { readPart } from "../sets.mjs";

const ENGINE = "engine";

export const help = [
  ["add <part>...", "Lay a part, and each part that it requires"],
  ["add engine", "Lay the workflows of the delivery engine and their files; --mission <name> also sets INTENT.md"],
];

export function run(args) {
  const { target, dryRun, adopt, mission, names } = readOptions(
    args,
    { ...DRY_RUN, ...ADOPT, mission: { type: "string" } },
    "the name of a part, or more",
  );
  if (mission && !names.includes(ENGINE)) throw new WrongUsage("--mission is an option of add engine.");
  // A repository can have the engine and no kit. The engine refreshes its own files there and keeps no pin.
  if (names.every((name) => name === ENGINE) && !readPin(target)) return runEngine({ target, dryRun, mission, adopt });
  addParts({ target, names, mission, adopt, dryRun });
}

// Whether one of the new parts brings npm packages, as its `needs.tools` says. Without them its tests fail, and the pre-push hook
// refuses the push. Each part names its packages in package.json, so one install brings all.
const needsInstall = (names) =>
  names.some((name) => (readPart(name).needs.tools ?? []).some((tool) => tool.includes("npm install")));

// Lays parts in a repository with a pin, and with `mission` its text as INTENT.md.
export function addParts({ target, names, mission: asked, adopt, dryRun }) {
  requireGit(target);
  const pin = requireCurrentPin(target);
  const mission = asked ? readMission(asked) : undefined;
  const given = new Map(mission ? [["INTENT.md", mission.bytes]] : []);
  const again = ["add", ...names, ...(mission ? ["--mission", mission.name] : [])].join(" ");
  const result = change({
    target,
    pin,
    parts: [...pin.parts, ...names],
    adopt,
    dryRun,
    given,
    again,
    asksForHooks: true,
  });
  printChange(result, { dryRun });
  const added = result.parts.filter((name) => !pin.parts.includes(name));
  const required = added.filter((name) => !names.includes(name));
  if (required.length > 0) console.log(`With them, because they are required: ${required.join(", ")}.`);
  if (needsInstall(added)) console.log("Before the first push, run: npm install");
}
