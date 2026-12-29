// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The program bin/guard, which describes its use.

import { guardRefusal, proveGuard } from "../state/guard.mjs";
import { makeRun } from "../state/run.mjs";

const [line, ...rest] = process.argv.slice(2);
if (!line || rest.length) {
  console.error("usage: bin/guard '<the whole command line>'");
  process.exit(2);
}
try {
  const run = makeRun();
  await proveGuard(run);
  const refusal = await guardRefusal(run, line, process.cwd());
  if (refusal) console.error(`bin/guard: ${refusal}`);
  process.exit(refusal ? 3 : 0);
} catch (error) {
  console.error(`bin/guard: ${error.message}`);
  process.exit(1);
}
