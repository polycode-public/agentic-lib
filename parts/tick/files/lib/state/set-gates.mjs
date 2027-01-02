// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// What a wave set adds to the gates of lib/state/merge.mjs: its approval, its one product and its lanes. And the words of its
// one pull request.

import { openOnce, ownGate, pass, pullGates, question, readAll, stop } from "./merge.mjs";

export function openPull(run, github, { set, branch, lanes, by }) {
  const list = lanes.map(({ task, branch: from }) => `- ${task}, from \`${from}\``).join("\n");
  const body = `Wave set ${set}, built and landed in the cloud. One commit for each task:\n\n${list}\n\nGenerated with [Claude Code](https://claude.com/claude-code)${by.session ? `\n\nhttps://claude.ai/code/${by.session}` : ""}\n`;
  return openOnce(run, github, { branch, title: `${set}: ${lanes.map(({ task }) => task).join(", ")}`, body });
}

// Every gate of the pull request of a set: [{ gate, state, text }]. `approval` is that of approvalOf, `lanes` and `strange`
// those of readLanes, and `head` the tip of the set's branch on origin.
export function readSetGates(run, { cloudSet, repository, number, head, lanes, strange, approval }) {
  const { github, name } = repository;
  const homes = [...new Set(cloudSet.briefs.map((brief) => brief.repository))];
  return readAll({
    "approval"() {
      if (approval.reason) return question(approval.reason);
      if (!approval.fromForm) return question(`GitHub's own form did not make the command ${approval.id}, so it can be a session's`);
      if (!approval.merges.includes(name)) return question(`the document of ${cloudSet.set} did not say "Merge in the cloud: ${name}" when it was approved, or does not say it now`);
      if (approval.changed.length) return question(`the task message of ${approval.changed.join(", ")} is not the one that ${approval.id} approved`);
      return pass(`${approval.id} approved a document that merges ${name} in the cloud`);
    },
    "one product": () => (homes.length === 1 ? pass(name) : question(`the set is in ${homes.join(" and ")}, and the laptop reads the order of their deploys`)),
    "own merge gate": () => ownGate(repository),
    "landed"() {
      const open = lanes.filter(({ state }) => state !== "landed");
      if (open.length) return stop(open.map(({ task, state }) => `${task} is ${state}`).join(", "));
      return strange ? question(`${strange} commits of the branch are no landing, so somebody else works on it`) : pass("each commit is a landing at the tip of its lane");
    },
    ...pullGates(run, github, { number, head, branch: cloudSet.branch }),
  });
}
