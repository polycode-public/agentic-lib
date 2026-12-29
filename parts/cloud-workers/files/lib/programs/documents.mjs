// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The program bin/documents, which describes its use.

import { documentsCommand } from "../documents/command.mjs";
import { HERE, readRepositories } from "../repositories.mjs";
import { makeRun } from "../state/run.mjs";


try {
  const text = await documentsCommand(process.argv.slice(2), { run: makeRun(), here: HERE, repositories: readRepositories() });
  process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
} catch (error) {
  console.error(`bin/documents: ${error.message}`);
  process.exit(2);
}
