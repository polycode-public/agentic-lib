// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// A test that starts git or a program of the kit imports this file first. What a person set for their own work is then not there:
// their hooks, their ignore file and their signature of git, the repository of a hook that runs the tests, and the switches of
// the kit. Each process that the test starts gets the environment of the test.

for (const name of Object.keys(process.env)) if (name.startsWith("GIT_") || name === "SKIP_PUSH_TESTS") delete process.env[name];
// The sign-ins and the facts of a place go too: a session in the cloud has keys of AWS, a laptop has a profile, and a runner of GitHub has
// neither. So a test passes in each place or in none. PLAYWRIGHT_BROWSERS_PATH stays, because it says where the browsers are. The mark is for
// a stand-in that imports this file as well: what its test gave it stays.
if (!process.env.OWN_ENV) for (const name of Object.keys(process.env)) if (/^(?:ANTHROPIC|AWS|CLAUDE|GH|GITHUB|UV)_|^CLAUDECODE$/.test(name)) delete process.env[name];
// A locale that is not on the machine gives a line of bash on the error output.
Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", LC_ALL: "C", OWN_ENV: "1" });
