// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The site on this machine, as CloudFront serves it: the same edge functions, the same error page, and the API behind /api/. So a
// content security policy that stops a script stops it here too.

import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { cacheOf, filesOf, typeOf } from "./files.mjs";

const edgeOf = (code) => new Function(`${code}; return handler;`)();

// The query as CloudFront gives it to an edge function.
function queryOf(search) {
  const query = {};
  for (const pair of search.slice(1).split("&").filter(Boolean)) {
    const [name, ...rest] = pair.split("=");
    const one = { value: rest.join("=") };
    if (query[name]) query[name].multiValue = [...(query[name].multiValue ?? [{ value: query[name].value }]), one];
    else query[name] = one;
  }
  return query;
}

// `read(key)` gives { body, type, cache }, or null for a file that is not there.
export const fromFolder = (root, settings) => (key) => {
  const folder = join(root, settings.files);
  const file = filesOf(folder).find((one) => one.key === key);
  return file ? { body: readFileSync(file.path), type: typeOf(key), cache: cacheOf(key, settings) } : null;
};

export function listenerOf({ read, api, request: requestSource, response: responseSource }) {
  const [onRequest, onResponse] = [requestSource, responseSource].map(edgeOf);
  return async (request, response) => {
    const send = (status, headers, body) => {
      const { headers: edge } = status < 400 ? onResponse({ response: { headers: {} } }) : { headers: {} };
      response.writeHead(status, { ...headers, ...Object.fromEntries(Object.entries(edge).map(([name, { value }]) => [name, value])) }).end(body);
    };
    const notFound = () => {
      const page = read("404.html");
      send(404, { "content-type": page?.type ?? "text/plain" }, page?.body ?? "");
    };
    try {
      const url = new URL(request.url.replace(/^\/+/, "/"), "http://localhost");
      if (url.pathname.startsWith("/api/")) {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const { statusCode, headers, body } = await api({ rawPath: url.pathname, rawQueryString: url.search.slice(1), headers: request.headers, body: Buffer.concat(chunks).toString(), isBase64Encoded: false, requestContext: { http: { method: request.method, path: url.pathname } } });
        // The error page of CloudFront is for the whole distribution, so an answer 403 of the API is that page too.
        return statusCode === 403 ? notFound() : send(statusCode, headers, body);
      }
      const asked = onRequest({ request: { uri: url.pathname, querystring: queryOf(url.search) } });
      if (asked.statusCode) return send(asked.statusCode, Object.fromEntries(Object.entries(asked.headers).map(([name, { value }]) => [name, value])), asked.body);
      const found = read(decodeURIComponent(asked.uri).slice(1));
      if (found) return send(200, { "content-type": found.type, "cache-control": found.cache }, found.body);
      notFound();
    } catch (error) {
      console.error(error);
      response.writeHead(502).end();
    }
  };
}

export function serveSite({ port = 0, ...site }) {
  const server = createServer(listenerOf(site));
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}
