// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The example site: one page with one form. It has no dependency. It keeps no message. Replace it.

import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const LIMIT = 10000;
const page = readFileSync(fileURLToPath(new URL("index.html", import.meta.url)), "utf8");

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
  if (new URL(request.url, "http://localhost").pathname !== "/") {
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
