// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The two functions that CloudFront runs at the edge, as source text. The security headers that AWS has no ready policy for come
// from here, because the plans Free and Pro of CloudFront refuse a policy of one's own.

// What opens a list to each address: a keyword in any case, a * that is the whole host, and a scheme with no host.
const KEYWORDS = /'unsafe-|^(?:[a-z][\w+.-]*:\/\/)?\*(?:[:/]|$)|^(?:https?|wss?):$|[;,\s]/i;
// A page can write such an address itself, so in these lists it is a script of a stranger.
const OWN_TEXT = /^(?:data|blob|filesystem):/i;
const RUNS = ["default-src", "script-src", "object-src", "worker-src", "frame-src", "child-src"];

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
    const wrong = sources.find((source) => KEYWORDS.test(source) || (RUNS.includes(name) && OWN_TEXT.test(source)));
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

// The paths whose last word does not say whether they are a file or a folder: a file with no dot, such as
// .well-known/apple-app-site-association, and a folder with one, such as v1.2/. The edge cannot look in the bucket.
function exceptionsOf(keys) {
  const last = (path) => path.split("/").at(-1);
  const folders = keys.filter((key) => key.endsWith("/index.html")).map((key) => key.slice(0, -"/index.html".length));
  const all = [...keys.filter((key) => !last(key).includes(".")).map((key) => [key, "file"]), ...folders.filter((folder) => last(folder).includes(".")).map((folder) => [folder, "folder"])];
  return Object.fromEntries(all.map(([path, kind]) => [`/${encodeURI(path)}`, kind]));
}

// AWS takes a function of 10 KB at most: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudfront-limits.html
export function requestCode(keys = []) {
  const code = requestSource(exceptionsOf(keys));
  if (Buffer.byteLength(code) > 10000) throw new Error("the site has too many files with no extension, or too many folders with a dot in the name: the function at the edge holds 10 KB");
  return code;
}

// /about/ is the file about/index.html, and /about goes to /about/. Two slashes at the start would send a person to another site.
const requestSource = (exceptions) => `var EXCEPTIONS = ${JSON.stringify(exceptions)};
function handler(event) {
  var request = event.request;
  var last = request.uri.split("/").pop();
  var kind = EXCEPTIONS[request.uri];
  if (kind === "file") return request;
  if (last === "") request.uri += "index.html";
  else if (kind === "folder" || last.indexOf(".") < 0) return { statusCode: 301, statusDescription: "Moved", headers: { location: { value: "/" + request.uri.replace(/^[\\/\\\\]+/, "") + "/" + queryOf(request.querystring) }, "cache-control": { value: "max-age=0" } } };
  return request;
}
// CloudFront gives the query as it was sent, one field for each name.
function queryOf(query) {
  var pairs = [];
  for (var name in query) (query[name].multiValue || [query[name]]).forEach(function (one) { pairs.push(one.value === "" ? name : name + "=" + one.value); });
  return pairs.length > 0 ? "?" + pairs.join("&") : "";
}
`;

export const holdingCode = (page) => `function handler() {
  return { statusCode: 503, statusDescription: "Closed", headers: ${JSON.stringify({ ...asEdge({ ...headersOf(), "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "retry-after": "600" }) })}, body: ${JSON.stringify(page)} };
}
`;
