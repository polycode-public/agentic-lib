// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Prints the names of the relay for lib/relay/commands.sh, one a line: the stack, the namespace, the key, the region, the
// profile and the session of the sign-in. The profile is empty when the environment has a sign-in of its own.

import { namesOf, profileFor } from "../../infra/lib/names.mjs";
import { readRepositories } from "../repositories.mjs";
import { relayNamesOf } from "./names.mjs";

try {
  const { supervisor } = readRepositories();
  const { stack, namespace, key } = relayNamesOf(supervisor);
  const names = namesOf(supervisor);
  process.stdout.write(`${[stack, namespace, key, names.region, profileFor(names), names.session].join("\n")}\n`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
