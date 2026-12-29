// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// A command that cannot do its work throws one of these. The dispatcher prints the message and the lines, with no
// stack, and ends with the exit code. Any other error is a defect of this package and keeps its stack.

export class Refusal extends Error {
  exitCode = 1;

  constructor(message, lines = []) {
    super(message);
    this.lines = lines;
  }
}

export class WrongUsage extends Refusal {
  exitCode = 2;
}
