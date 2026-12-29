// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Prints the names of the relay for lib/relay/commands.sh, one a line: the stack, the namespace, the key, the region, the
// profile and the session of the sign-in.

import { namesOf } from "../../infra/lib/names.mjs";
import { readRepositories } from "../repositories.mjs";
import { relayNamesOf } from "./names.mjs";

try {
  const { supervisor } = readRepositories();
  const { stack, namespace, key } = relayNamesOf(supervisor);
  const { region, profile, session } = namesOf(supervisor);
  process.stdout.write(`${[stack, namespace, key, region, profile, session].join("\n")}\n`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
