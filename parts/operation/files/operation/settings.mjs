// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What the watch of the live system needs to know about this project. Change it here.

export default {
  // null reads the address from AWS: the output that deploy/settings.mjs names. An address here is also probed when AWS does not answer.
  address: null,

  // "request" asks one page. "journey" follows the smoke journeys of deploy/settings.mjs in a browser, and takes some minutes each time.
  probe: { kind: "request", path: "/", status: 200, contains: "" },

  // Minutes without an alarm before the issue closes, and hours in which the same cause opens the same issue again.
  settleMinutes: 10,
  againHours: 24,

  // The agent that reads an issue of the watch. It is off until `bin/operation agent on`.
  agent: {
    model: "claude-sonnet-5-6",
    // US dollars. A run stops at `run`. The last answer of a run can pass that, so each run takes `run` and `margin` from the day.
    day: 6,
    run: 1,
    margin: 1,
    turns: 30,
  },
};
