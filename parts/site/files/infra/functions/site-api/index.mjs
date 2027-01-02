// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The API of the site, behind /api/ of the same address. It gets no request that did not come through CloudFront.
// CloudFront shows the page 404.html for an answer 403, so refuse with 401, 404 or 422.

const json = (statusCode, value) => ({ statusCode, headers: { "content-type": "application/json", "cache-control": "no-store" }, body: JSON.stringify(value) });

export const handler = async ({ rawPath, requestContext }) => {
  if (rawPath === "/api/health" && requestContext.http.method === "GET") return json(200, { ok: true });
  return json(404, { error: "There is nothing at this address." });
};
