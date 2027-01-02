#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Lists the screenshots that the skill visual-review reads, by page and step, and each view that has no picture.
//
//   node scripts/visual-review.mjs [<word>]    only the pages and the steps with this word in their name
//
// It takes no screenshot: npm run test:behaviour -- accessibility does. It ends with 1 when there is nothing to read.

import { existsSync, statSync } from "node:fs";
import { SCREENSHOTS } from "../behaviour/lib/steps.js";
import { sheetsOf, widthOf } from "../behaviour/lib/visual-review.js";

const word = process.argv[2] ?? "";
const sheets = (existsSync(SCREENSHOTS) ? sheetsOf(SCREENSHOTS) : []).filter(({ page, step }) => `${page}/${step}`.includes(word));
if (sheets.length === 0) {
  console.error(`visual-review: no screenshot${word ? ` of ${word}` : ""} is in ${SCREENSHOTS}. Run npm run test:behaviour -- accessibility first`);
  process.exit(1);
}
for (const { page, step, pictures, missing } of sheets) {
  const files = Object.entries(pictures);
  const oldest = new Date(Math.min(...files.map(([, file]) => statSync(file).mtimeMs)));
  console.log(`${page}, ${step} (${oldest.toISOString().slice(0, 16)}Z)`);
  for (const [view, file] of files) console.log(`  ${view.padEnd(14)} ${String(widthOf(file)).padStart(5)} px wide  ${file}`);
  if (missing.length) console.log(`  not taken: ${missing.join("; ")}. Another step shows the same state, or the run stopped here`);
}
