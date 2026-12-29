// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Asks a live address until it gives the status that is right, and answers { status, text }. The name of a new API can take
// some seconds to be known everywhere, so it asks again for a minute.
export async function ask(url, { status: right = [200], tries = 12, wait = 5000, fetch: get = fetch, ...request } = {}) {
  let last;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const response = await get(url, { redirect: "manual", signal: AbortSignal.timeout(20000), ...request });
      const text = await response.text();
      if (right.includes(response.status)) return { status: response.status, text };
      last = `${response.status} ${text.slice(0, 200)}`;
    } catch (error) {
      last = error.cause?.message ?? error.message;
    }
    if (attempt < tries) await new Promise((resolve) => setTimeout(resolve, wait));
  }
  throw new Error(`${request.method ?? "GET"} ${url}: expected ${right.join(" or ")}, and got ${last}`);
}
