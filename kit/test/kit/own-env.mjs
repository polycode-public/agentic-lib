// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// A test that starts git or a program of the kit imports this file first. What a person set for their own work is then not there:
// their hooks, their ignore file and their signature of git, the repository of a hook that runs the tests, and the switches of
// the kit. Each process that the test starts gets the environment of the test.

for (const name of Object.keys(process.env)) if (name.startsWith("GIT_") || name === "SKIP_PUSH_TESTS") delete process.env[name];
// A locale that is not on the machine gives a line of bash on the error output.
Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", LC_ALL: "C" });
