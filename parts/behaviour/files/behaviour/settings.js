// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// What the behaviour tests need to know about this project. Change it here and nowhere else.

export default {
  // The command that starts the local server, and the port that it listens on. The command gets the port in PORT.
  // With BASE_URL set, the tests start nothing and use that address.
  command: "node site/server.js",
  port: 3000,

  // Set this to true before a test types a password, a code or a key.
  // A Playwright trace and the HTML report hold each value that a test types, and CI uploads them.
  // With true, there is no trace, and CI uploads the screenshots and not the report.
  usesPassword: false,
};
