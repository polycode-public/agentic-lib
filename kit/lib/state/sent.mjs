// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// What the page needs to send a command and to say what became of it. The commands are on main and their records on
// the branch of the tick, both as the last fetch left them, so a read of the board alone needs no network.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseCommand } from "./command-list.mjs";
import { ALLOWED, listCommandFiles, shapeRefusal, show } from "./commands.mjs";
import { readResults } from "./tick.mjs";
import { readPools } from "./workers.mjs";

const ENDED = 10;
const isOpen = (record) => !record || ["started", "question"].includes(record.state);

// { strange, list }: each open command and the last ones that ended, newest first. A command with no record waits.
export async function readSent(git) {
  const { files, strange } = await listCommandFiles(git);
  const results = await readResults(git);
  const ended = files.filter(({ id }) => !isOpen(results[id])).slice(-ENDED);
  const list = files
    .filter((file) => isOpen(results[file.id]) || ended.includes(file))
    .reverse()
    .map(async ({ id, path, mode, size }) => {
      const wrong = shapeRefusal({ mode, size });
      const { state = "waiting", at = null, holder = null, text = "" } = results[id] ?? {};
      return { id, ...(wrong ? { wrong } : parseCommand(await show(git, path))), record: { state, at, holder, text } };
    });
  return { strange, list: await Promise.all(list) };
}

// Where a command goes, the skills that one can name, and the workers of each repository.
export function readSending(here, repositories) {
  const { skills } = JSON.parse(readFileSync(join(here, ALLOWED), "utf8"));
  return { github: repositories.supervisor.github, skills, pools: readPools(here, repositories) };
}
