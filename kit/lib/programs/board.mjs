// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The program bin/board, which describes its use.

import { join } from "node:path";
import { parseArgs } from "node:util";
import { writePage } from "../board/build.mjs";
import { pageState, readCommit } from "../board/data.mjs";
import { ADDRESS, makeServer } from "../board/serve.mjs";
import { HERE } from "../repositories.mjs";
import { failed } from "../state/reading.mjs";
import { makeRun } from "../state/run.mjs";
import { readFile } from "../state/state.mjs";

const EVERY_SECONDS = 120;
const STATE = join(HERE, "target/state/state.json");

const fail = (message) => {
  console.error(`bin/board: ${message}`);
  process.exit(2);
};

let values;
try {
  ({ values } = parseArgs({ options: { out: { type: "string" }, "board-only": { type: "boolean", default: false }, port: { type: "string", default: "4780" } } }));
} catch (error) {
  fail(error.message);
}
const port = Number(values.port);
if (!Number.isInteger(port) || port < 1 || port > 65535) fail(`not a port: ${values.port}`);

const run = makeRun();
let shown = null;

async function read(everySeconds) {
  const now = new Date();
  let commit = await readCommit(run, HERE, now);
  let error = null;
  try {
    await run(process.execPath, [join(HERE, "bin/state"), ...(values["board-only"] ? ["board"] : [])], { seconds: 110 });
  } catch (failure) {
    error = { at: now.toISOString(), cause: failure.message };
    commit = shown?.page.commit ?? failed("the last state file does not say which commit it read", now);
    console.error(`bin/board: bin/state failed: ${failure.message}`);
  }
  shown = await pageState(readFile(STATE), { here: HERE, commit, everySeconds, error, now });
}

if (values.out !== undefined) {
  await read(null);
  writePage(values.out, shown);
  console.log(join(values.out, "index.html"));
  process.exit(shown.page.error ? 1 : 0);
}

console.log("Reading the state, about 5 seconds.");
await read(EVERY_SECONDS);

const again = async () => {
  await read(EVERY_SECONDS).catch((error) => console.error(`bin/board: ${error.message}`));
  setTimeout(again, EVERY_SECONDS * 1000);
};
makeServer(() => shown)
  .on("error", (error) => fail(error.code === "EADDRINUSE" ? `port ${port} is in use: open http://localhost:${port}, or give another --port` : error.message))
  .listen(port, ADDRESS, () => {
    console.log(`http://localhost:${port}  (read again every ${EVERY_SECONDS / 60} minutes; Ctrl-C ends it)`);
    setTimeout(again, EVERY_SECONDS * 1000);
  });
