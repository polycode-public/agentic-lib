// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What may run with nobody there. Change it here. The caps and the switch are variables of the repository, because a change of this
// file is a change that a model can propose: `bin/headless on` sets them.

export default {
  // The skills that may run. A run has file tools alone: no command, no git, no GitHub. The skill headless says what each other one lacks.
  skills: ["refine", "write-plan", "plain-prose"],

  // The model of a run, and of each sub-agent of it. `bedrock` is the inference profile of the region. After a change of it, run
  // bin/headless-setup again: the role can call this model alone.
  model: { key: "claude-sonnet-5-6", bedrock: "eu.anthropic.claude-sonnet-5-6" },

  // US dollars of a run that claude does not get. It is told to stop at the cap of a run less this, because its last answer can pass the stop.
  headroom: 0.4,
  turns: 60,

  // The most lines that a run may change. A longer change is left out.
  lines: 1000,
};
