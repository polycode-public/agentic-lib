// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Which commit the live address serves, and at what time it says so.
//
// The address is asked first: version.txt beside it holds the commit, when the system has that file. Without it, the deploys of
// GitHub answer, because deploy.yml alone changes what is live: the newest one that succeeded serves, also after a way back.
// While one runs, nobody knows, so this waits for its end.
//
// `after` names the newest deploy that had started. Two answers with one commit and another `after` have a deploy between them, which
// can have gone live and back.

const PAUSE = Number(process.env.FILM_PAUSE ?? 15000);
const TRIES = 160;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

async function ask(address) {
  const response = await fetch(address, { headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(20000) });
  const text = await response.text();
  const date = Date.parse(response.headers.get("date") ?? "");
  if (Number.isNaN(date)) throw new Error(`${address} gives no time.`);
  // A cache gives the time at which it got the page, and the seconds since then.
  const at = new Date(date + Number(response.headers.get("age") ?? 0) * 1000).toISOString();
  return { isGood: response.ok, text, at };
}

export async function servedBy({ address, github }) {
  const own = await ask(new URL("version.txt", address));
  const commit = own.isGood ? /^([0-9a-f]{40})\s*$/.exec(own.text)?.[1] : undefined;
  if (commit) return { commit, at: own.at };
  for (let tries = 1; ; tries += 1) {
    const runs = github.deploys();
    if (!runs.some(({ status }) => status === "in_progress")) {
      const good = runs.find(({ conclusion }) => conclusion === "success");
      if (!good) throw new Error("No deploy of main succeeded, so nobody knows what the live address serves.");
      const last = runs.find(({ status }) => status === "completed");
      return { commit: good.head_sha, at: (await ask(address)).at, after: `${last.id}/${last.run_attempt}` };
    }
    if (tries === TRIES) throw new Error("A deploy is still at work, so nobody knows what the live address serves.");
    await wait(PAUSE);
  }
}
