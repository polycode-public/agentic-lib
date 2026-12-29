// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Serves the page and the state to this machine, and no other file.

import { createServer } from "node:http";
import { buildPage } from "./build.mjs";

export const ADDRESS = "127.0.0.1";
const HOST = /^(localhost|127\.0\.0\.1)(:\d{1,5})?$/i;
const HEADERS = {
  "Cache-Control": "no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};

// Another site can point a name of its own at 127.0.0.1 and read the answer as its own page. The Host header then
// holds that name, so a request with any other Host gets nothing.
export function makeServer(currentState) {
  const answers = {
    "/": () => ["text/html; charset=utf-8", buildPage(currentState())],
    "/state.json": () => ["application/json; charset=utf-8", JSON.stringify(currentState())],
  };
  return createServer((request, response) => {
    const refuse = (status, text, headers = {}) => response.writeHead(status, { ...HEADERS, ...headers, "Content-Type": "text/plain; charset=utf-8" }).end(`${text}\n`);
    if (!HOST.test(request.headers.host ?? "")) return refuse(403, "This page is for localhost alone.");
    if (request.method !== "GET" && request.method !== "HEAD") return refuse(405, "This page only reads.", { Allow: "GET, HEAD" });
    const path = request.url.split("?")[0];
    if (!Object.hasOwn(answers, path)) return refuse(404, "There is no such page.");
    const [type, body] = answers[path]();
    response.writeHead(200, { ...HEADERS, "Content-Type": type, "Content-Length": Buffer.byteLength(body) });
    response.end(request.method === "HEAD" ? undefined : body);
  });
}
