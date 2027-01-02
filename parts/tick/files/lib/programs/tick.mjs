// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The program bin/tick, which describes its use.

import { parseArgs } from "node:util";
import { HERE, readRepositories } from "../repositories.mjs";
import { firstRecordRefusal, listCommandFiles, readCommands } from "../state/commands.mjs";
import { proveGuard } from "../state/guard.mjs";
import { makeRun } from "../state/run.mjs";
import { MOST_MINUTES, RESULT_STATES, fetchTickAndMain, gitAt, giveLockBack, recordResult, takeLock } from "../state/tick.mjs";

const USAGE = `usage: bin/tick lock [--minutes <1 to ${MOST_MINUTES}>] | unlock | commands | result <id> ${RESULT_STATES.join("|")} [--text '<one line>']  [--holder <name>]`;
const end = (code, message) => {
  (code === 0 ? console.log : console.error)(code === 0 ? message : `bin/tick: ${message}`);
  process.exit(code);
};

let options;
try {
  options = parseArgs({ allowPositionals: true, options: { minutes: { type: "string", default: "20" }, holder: { type: "string" }, text: { type: "string", default: "" } } });
} catch (error) {
  end(2, error.message);
}
const { values, positionals } = options;
const [verb, id, state, ...rest] = positionals;
if (rest.length || !["lock", "unlock", "commands", "result"].includes(verb) || (verb === "result") !== Boolean(id && state)) end(2, USAGE);

const { CLAUDE_CODE_REMOTE_SESSION_ID: cloud, CLAUDE_CODE_SESSION_ID: session } = process.env;
const place = cloud ? "cloud" : "laptop";
const holder = values.holder ?? (cloud || session ? `${place}:${cloud || session}` : null);
if (verb !== "commands" && !/^[\w.:-]{3,100}$/.test(holder ?? "")) end(2, "name the holder with --holder <name>: this is no session of Claude Code");
const minutes = Number(values.minutes);
if (!Number.isInteger(minutes) || minutes < 1 || minutes > MOST_MINUTES) end(2, USAGE);

// Each push here is to the branch `tick`, which holds no code. The pre-push hook of the kit then scans it for secrets and
// leaves the check out, which can take longer than the lock.
process.env.SKIP_PUSH_TESTS = "1";
const run = makeRun();
const git = gitAt(run, HERE);
const { github } = readRepositories().supervisor;
const whose = (lock) => (lock ? `${lock.holder} has the lock from ${lock.start} to ${lock.end}` : "no tick has the lock");

const VERBS = {
  async lock() {
    // A cloud session with two repositories loads no hook, so a tick there needs the guard as a command.
    if (place === "cloud") await proveGuard(run);
    const { taken, renewed, lock } = await takeLock(git, { holder, place, minutes, now: new Date() });
    if (!taken) end(3, `${lock ? whose(lock) : "another tick had the lock and gave it back"}. This tick ends and changes nothing.`);
    end(0, `${renewed ? "renewed" : "taken"}: ${whose(lock)}`);
  },
  async unlock() {
    const { given, lock } = await giveLockBack(git, { holder });
    end(given ? 0 : 3, given ? "given back" : `not given back: ${whose(lock)}`);
  },
  async commands() {
    await fetchTickAndMain(git);
    const { strange, commands } = await readCommands(git, run, { github, place });
    const counts = Object.entries(Object.groupBy(commands, ({ verdict }) => verdict)).map(([verdict, list]) => `${list.length} ${verdict}`);
    if (strange) console.log(`${strange} under commands/ with a name that is no command's: not read`);
    for (const command of commands) console.log(JSON.stringify(command));
    end(0, counts.length ? counts.join(", ") : "no open command");
  },
  async result() {
    if (!RESULT_STATES.includes(state)) end(2, USAGE);
    if (values.text.length > 300 || /\p{C}/u.test(values.text)) end(2, "--text is one line of at most 300 characters");
    await fetchTickAndMain(git);
    const { files } = await listCommandFiles(git);
    if (!files.some((file) => file.id === id)) end(3, `there is no command ${id} on main`);
    const { commands } = await readCommands(git, run, { github, place });
    const refusal = firstRecordRefusal(commands, id, state);
    if (refusal) end(3, `${id} is not ${state}: ${refusal}`);
    const { recorded, reason } = await recordResult(git, { id, state, text: values.text, holder, now: new Date() });
    end(recorded ? 0 : 3, recorded ? `${id}: ${state}` : `not recorded: ${reason}`);
  },
};

try {
  await VERBS[verb]();
} catch (error) {
  end(1, `${verb}: ${error.message}`);
}
