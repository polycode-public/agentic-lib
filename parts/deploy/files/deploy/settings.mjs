// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What a deploy needs to know about this project. Change it here and nowhere else.

export default {
  // The address that the smoke journey opens: a file of infra/stacks/, and the name of its output. `hello` is the example of the
  // part aws, and the command remove-examples takes it away. Name your own stack here before that.
  address: { stack: "hello", output: "Url" },

  // The journeys that decide whether a version is good: each name is a file behaviour/<name>.behaviour.js. They run on the live
  // system after each deploy, so a journey here changes no data that a person needs.
  smoke: ["smoke"],

  // The time to live of the stacks of a branch, after their last deploy.
  branchHours: 24,
};
