// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The example site: one page with one form. It has no dependency. It keeps no message. Replace it.

import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const LIMIT = 10000;
const file = (name) => fileURLToPath(new URL(name, import.meta.url));
// The part accessibility writes this page. The first page links to it when it is there.
const statement = file("accessibility.html");
const link = '<footer><a href="/accessibility.html">Accessibility statement</a></footer>';
const page = readFileSync(file("index.html"), "utf8").replace("<!--footer-->", () => (existsSync(statement) ? link : ""));

const escape = (text) => text.replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);

// The page with a line above the form. The function form keeps "$" in a name as it is.
const withNotice = (notice) => page.replace("<!--notice-->", () => notice);

function reply(response, status, body) {
  response.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  response.end(body);
}

function answer(body) {
  const form = new URLSearchParams(body);
  const name = (form.get("name") ?? "").trim();
  const message = (form.get("message") ?? "").trim();
  if (!name || !message) return [400, withNotice('<p class="error" role="alert">Give your name and your message.</p>')];
  return [200, withNotice(`<p class="done" role="status">Thank you, ${escape(name)}. We have your message.</p>`)];
}

const server = createServer((request, response) => {
  const { pathname } = new URL(request.url, "http://localhost");
  if (pathname === "/accessibility.html" && existsSync(statement)) return reply(response, 200, readFileSync(statement, "utf8"));
  if (pathname !== "/") {
    return reply(response, 404, withNotice('<p class="error" role="alert">There is no page at this address.</p>'));
  }
  if (request.method !== "POST") return reply(response, 200, page);
  let body = "";
  request.setEncoding("utf8");
  request.on("data", (part) => {
    body += part;
    if (body.length > LIMIT) request.destroy();
  });
  request.on("end", () => reply(response, ...answer(body)));
});

const port = Number(process.env.PORT ?? 3000);
server.listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${server.address().port}/`));
