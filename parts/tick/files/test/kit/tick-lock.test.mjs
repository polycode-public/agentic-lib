// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The lock and the records of a tick.

import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readCheckout } from "../../lib/state/checkout.mjs";
import { giveLockBack, readResults, recordResult } from "../../lib/state/tick.mjs";
import { NOW, minutesLater, sh, put, makeWorld, file, id, START, take, together } from "./tick-world.mjs";

test("two ticks at once: one takes the lock, and the other learns who has it", async () => {
  const world = makeWorld(["one", "two", "three"]);
  for (const [round, now] of [NOW, minutesLater(30), minutesLater(60)].entries()) {
    const names = ["one", "two", "three"];
    const answers = await Promise.all(together(names.map((name) => world.git(name))).map((git, index) => take(git, `tick:${names[index]}`, now)));
    const winners = answers.filter(({ taken }) => taken);
    assert.equal(winners.length, 1, `round ${round}`);
    for (const { taken, lock } of answers) if (!taken) assert.deepEqual(lock, winners[0].lock);
  }
  assert.equal(sh(world.origin, "rev-list", "--count", "tick"), "3", "a tick that lost leaves no commit");
});

test("a lock that is held holds a later tick, and that tick changes nothing", async () => {
  const world = makeWorld(["one", "two"]);
  const first = await take(world.git("one"), "tick:one");
  assert.deepEqual(first.lock, { holder: "tick:one", place: "laptop", start: NOW.toISOString(), end: minutesLater(20).toISOString() });
  const tip = sh(world.origin, "rev-parse", "tick");
  assert.deepEqual(await take(world.git("two"), "tick:two", minutesLater(19)), { taken: false, lock: first.lock });
  assert.equal(sh(world.origin, "rev-parse", "tick"), tip);
});

test("a lock past its end is taken, and its first holder then has nothing to renew, give back or write", async () => {
  const world = makeWorld(["one", "two"]);
  world.push({ [file("aaaa")]: START });
  await take(world.git("one"), "tick:one");
  assert.equal((await take(world.git("two"), "tick:two", minutesLater(21))).taken, true);
  assert.equal((await take(world.git("one"), "tick:one", minutesLater(22))).taken, false);
  assert.equal((await giveLockBack(world.git("one"), { holder: "tick:one" })).given, false);
  assert.deepEqual(await recordResult(world.git("one"), { id: id("aaaa"), state: "started", text: "", holder: "tick:one", now: minutesLater(22) }), { recorded: false, reason: "tick:one does not have the lock" });
});

test("a lock of a clock that runs a year ahead holds no later tick", async () => {
  const world = makeWorld(["one", "two"]);
  await take(world.git("one"), "tick:one", minutesLater(365 * 24 * 60));
  assert.equal((await take(world.git("two"), "tick:two")).taken, true);
  assert.equal((await take(world.git("one"), "tick:one", minutesLater(1))).taken, false);
});

test("the holder renews its lock, and keeps its start", async () => {
  const world = makeWorld();
  await take(world.git(), "tick:one");
  const { taken, renewed, lock } = await take(world.git(), "tick:one", minutesLater(15));
  assert.deepEqual([taken, renewed, lock.start, lock.end], [true, true, NOW.toISOString(), minutesLater(35).toISOString()]);
});

test("a lock that was given back is free at once, and the records stay", async () => {
  const world = makeWorld(["one", "two"]);
  await take(world.git("one"), "tick:one");
  await recordResult(world.git("one"), { id: id("aaaa"), state: "started", text: "", holder: "tick:one", now: NOW });
  assert.equal((await giveLockBack(world.git("one"), { holder: "tick:one" })).given, true);
  assert.equal((await giveLockBack(world.git("one"), { holder: "tick:one" })).given, false);
  assert.equal((await take(world.git("two"), "tick:two", minutesLater(1))).taken, true);
  assert.deepEqual(Object.keys(await readResults(world.git("two"))), [id("aaaa")]);
});

test("a push that fails for another cause is an error, and never a lost race", async () => {
  const world = makeWorld();
  writeFileSync(join(world.origin, "hooks/pre-receive"), "#!/bin/sh\necho no >&2\nexit 1\n");
  chmodSync(join(world.origin, "hooks/pre-receive"), 0o755);
  await assert.rejects(take(world.git(), "tick:one"));
});

test("a push whose answer was lost still has the lock", async () => {
  const world = makeWorld();
  const git = world.git();
  const cut = async (args, options) => {
    const answer = await git(args, options);
    if (args[0] === "push") throw new Error("no answer in 60 seconds");
    return answer;
  };
  assert.equal((await take(cut, "tick:one")).taken, true);
});

test("a lock with no end time that can be read is an error, and not a free lock", async () => {
  const world = makeWorld();
  const folder = world.paths.one;
  sh(folder, "checkout", "-q", "--orphan", "tick");
  sh(folder, "rm", "-rfq", ".");
  put(folder, "lock.json", '{"holder":"tick:two","end":"soon"}\n');
  sh(folder, "add", "-A");
  sh(folder, "commit", "-q", "-m", "x");
  sh(folder, "push", "-q", "origin", "tick");
  await assert.rejects(take(world.git(), "tick:one"), /names no holder or no end time/);
});

test("the branch of the lock is apart from main in the read of a checkout", async () => {
  const world = makeWorld();
  await take(world.git(), "tick:one");
  const { branches } = await readCheckout(world.run, world.paths.one, { value: true }, NOW);
  assert.deepEqual(branches.value.map(({ name, state }) => [name, state]), [["origin/tick", "apart from main"]]);
});
