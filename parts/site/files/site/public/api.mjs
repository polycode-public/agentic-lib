// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Asks the API of this site. CloudFront signs each request to the API, and for one with a body it needs the hash of the body from
// the page. So a form is sent by this function, and not by the browser itself.

export async function api(path, body) {
  if (body === undefined) return fetch(`/api/${path}`);
  const text = JSON.stringify(body);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  const hex = [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return fetch(`/api/${path}`, { method: "POST", headers: { "content-type": "application/json", "x-amz-content-sha256": hex }, body: text });
}
