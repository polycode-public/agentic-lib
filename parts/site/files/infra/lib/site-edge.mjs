// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The two functions that CloudFront runs at the edge, as source text. The security headers that AWS has no ready policy for come
// from here, because the plans Free and Pro of CloudFront refuse a policy of one's own.

const KEYWORDS = /'unsafe-|^\*$|^https?:$|[;,\s]/;

const SOURCES = {
  "default-src": ["'none'"],
  "script-src": ["'self'"],
  "style-src": ["'self'"],
  "img-src": ["'self'"],
  "font-src": ["'self'"],
  "connect-src": ["'self'"],
  "manifest-src": ["'self'"],
  "form-action": ["'self'"],
  "base-uri": ["'none'"],
  "frame-ancestors": ["'none'"],
};

// The content security policy, with the sources that the settings add.
export function policyOf(more = {}) {
  const all = { ...SOURCES };
  for (const [name, sources] of Object.entries(more)) {
    if (!/^[a-z-]+-(src|ancestors|action)$/.test(name)) throw new Error(`site/settings.mjs: ${name} is no list of sources of a content security policy`);
    const wrong = sources.find((source) => KEYWORDS.test(source));
    if (wrong) throw new Error(`site/settings.mjs: the source ${wrong} in ${name} opens the site to a script of a stranger. Put the code in a file, and name one address`);
    all[name] = [...(all[name] ?? []).filter((source) => source !== "'none'"), ...sources];
  }
  return [...Object.entries(all).map(([name, sources]) => [name, ...sources].join(" ")), "upgrade-insecure-requests"].join("; ");
}

export const headersOf = (sources) => ({
  "content-security-policy": policyOf(sources),
  "strict-transport-security": "max-age=31536000",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
  "cross-origin-opener-policy": "same-origin",
});

const asEdge = (headers) => Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, { value }]));

export const responseCode = (sources) => `var HEADERS = ${JSON.stringify(asEdge(headersOf(sources)))};
function handler(event) {
  var response = event.response;
  for (var name in HEADERS) response.headers[name] = HEADERS[name];
  return response;
}
`;

// /about/ is the file about/index.html, and /about goes to /about/. Two slashes at the start would send a person to another site.
export const requestCode = () => `function handler(event) {
  var request = event.request;
  var last = request.uri.split("/").pop();
  if (last === "") request.uri += "index.html";
  else if (last.indexOf(".") < 0) return { statusCode: 301, statusDescription: "Moved", headers: { location: { value: "/" + request.uri.replace(/^[\\/\\\\]+/, "") + "/" }, "cache-control": { value: "max-age=0" } } };
  return request;
}
`;

export const holdingCode = (page) => `function handler() {
  return { statusCode: 503, statusDescription: "Closed", headers: ${JSON.stringify({ ...asEdge({ ...headersOf(), "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "retry-after": "600" }) })}, body: ${JSON.stringify(page)} };
}
`;
