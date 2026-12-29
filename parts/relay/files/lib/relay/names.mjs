// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The three names of the relay, from [supervisor] of repositories.toml. Each one has a default, so a new repository writes
// none of them. A repository that had a relay before keeps its names with the keys.

import { projectOf } from "../../infra/lib/names.mjs";

export function relayNamesOf({ folder, relay_stack, relay_namespace, relay_key }) {
  const project = projectOf(folder);
  return {
    stack: relay_stack ?? `${project}-collab-relay`,
    // The name that the parties sign with (`ssh-keygen -Y sign -n <namespace>`).
    namespace: relay_namespace ?? `${project}-collab`,
    // The file of the coordinator's private key in ~/.ssh.
    key: relay_key ?? `${project}-collab-coordinator`,
  };
}
