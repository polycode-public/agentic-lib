// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Each call to GitHub goes through `gh api`, which holds the sign-in.

import { execFileSync } from "node:child_process";

// The words of GitHub for a setting that the plan, the visibility or the organisation does not give.
const NOT_OFFERED =
  /upgrade to github|make this repository public|billing plan|advanced security|secret protection|code security|not available|organization (policy|setting)|(disabled|set|enforced) by (an |the )?(organization|enterprise)/i;

export class ApiError extends Error {
  constructor(method, route, status, message) {
    super(`${method} ${route}: ${message} (HTTP ${status || "unknown"})`);
    this.status = status;
    this.notOffered = [403, 409, 422].includes(status) && NOT_OFFERED.test(message) ? message : null;
  }
}

function failure(method, route, error) {
  const out = String(error.stdout ?? "");
  const err = String(error.stderr ?? error.message);
  let body = {};
  try {
    body = JSON.parse(out);
  } catch {
    // No JSON in the answer: the text of gh says what happened.
  }
  const status = Number(body.status ?? err.match(/HTTP (\d{3})/)?.[1] ?? 0);
  const detail = [body.message, typeof body.errors === "string" ? body.errors : JSON.stringify(body.errors)];
  return new ApiError(method, route, status, detail.filter(Boolean).join(": ") || err.trim());
}

export function makeGh() {
  const call = (method, route, { body, flags = [] } = {}) => {
    const args = ["api", "--method", method, ...flags, route];
    if (body !== undefined) args.push("--input", "-");
    try {
      const out = execFileSync("gh", args, {
        encoding: "utf8",
        input: body === undefined ? "" : JSON.stringify(body),
        stdio: ["pipe", "pipe", "pipe"],
        maxBuffer: 32 * 1024 * 1024,
      });
      return out.trim() === "" ? null : JSON.parse(out);
    } catch (error) {
      if (error.code === "ENOENT") throw new Error("gh is not installed, or is not on the PATH");
      throw failure(method, route, error);
    }
  };

  const get = (route) => call("GET", route);

  // The answer, or `otherwise` when GitHub answers with one of the statuses, or does not offer the thing.
  const read = (route, statuses, otherwise) => {
    try {
      return get(route);
    } catch (error) {
      if (statuses.includes(error.status) || error.notOffered) return otherwise;
      throw error;
    }
  };

  // Every name of a list that GitHub gives in pages.
  const names = (route, key) =>
    call("GET", route, { flags: ["--paginate", "--slurp"] }).flatMap((page) => page[key].map((item) => item.name));

  return { get, read, names, send: (method, route, body) => call(method, route, { body }) };
}
