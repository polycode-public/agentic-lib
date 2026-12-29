// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import { check } from "../check.mjs";
import { readOptions } from "../options.mjs";
import { requirePin } from "../pin.mjs";

export const help = [["check", "End with 1 when a file or a key of the kit differs from what was laid"]];

export function run(args) {
  const { target } = readOptions(args);
  const pin = requirePin(target);
  const causes = check(target, pin);
  for (const cause of causes) console.log(cause);
  if (causes.length > 0) return 1;
  const files = Object.values(pin.files);
  const claims = files.flatMap((file) => file.claims ?? []).length;
  console.log(
    `agentic-lib ${pin.version}: ${files.length} files and ${claims} merged values hold. Parts: ${pin.parts.join(", ") || "none"}.`,
  );
}
