// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The edge functions, the copy of the files, and each live proof against a stand-in on this machine: a right one and one with a fault.

import "../../../kit/test/kit/own-env.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createTlsServer } from "node:tls";
import { join } from "node:path";
import { test } from "node:test";
import { folder, load } from "./world.mjs";

const { headersOf, policyOf, requestCode, responseCode } = await load("infra/lib/site-edge.mjs");
const { checkHeaders, checkRate, checkRefused, isAbsent } = await load("lib/site/checks.mjs");
const { cacheOf, filesOf, planOf, typeOf } = await load("lib/site/files.mjs");
const { fromFolder, serveSite } = await load("lib/site/local.mjs");
const { handler: api } = await load("infra/functions/site-api/index.mjs");
const { default: settings } = await load("site/settings.mjs");

const addressOf = (server) => `http://127.0.0.1:${server.address().port}`;
async function listen(t, listener) {
  const server = createServer(listener);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return addressOf(server);
}
async function site(t, more = {}) {
  const server = await serveSite({ read: fromFolder(folder, settings), api, request: requestCode(), response: responseCode({}), ...more });
  t.after(() => server.close());
  return addressOf(server);
}

test("the policy has no way in for an inline script, and refuses a source that opens one", () => {
  assert.doesNotMatch(policyOf(), /unsafe|\*/);
  assert.match(policyOf({ "connect-src": ["https://api.example.com"] }), /connect-src 'self' https:\/\/api\.example\.com;/);
  for (const source of ["'unsafe-inline'", "'unsafe-eval'", "*", "https:", "a; script-src b", "'UNSAFE-INLINE'", "https://*", "https://*:443", "*:443", "wss:", "data:", "blob:"]) assert.throws(() => policyOf({ "script-src": [source] }), /opens the site/, source);
  assert.match(policyOf({ "img-src": ["data:"], "script-src": ["https://*.example.com"] }), /script-src 'self' https:\/\/\*\.example\.com; .*img-src 'self' data:/);
  assert.throws(() => policyOf({ "default-src": ["data:"] }), /opens the site/);
  assert.throws(() => policyOf({ "report-uri": ["/x"] }), /no list of sources/);
});

test("the edge finds the page of a folder, and sends nobody to another site", () => {
  const handler = new Function(`${requestCode()}; return handler;`)();
  const ask = (uri) => handler({ request: { uri } });
  assert.deepEqual(["/", "/about/", "/style.css"].map((uri) => ask(uri).uri), ["/index.html", "/about/index.html", "/style.css"]);
  for (const [uri, location] of [["/about", "/about/"], ["//evil.example.com/x", "/evil.example.com/x/"], ["/\\evil/x", "/evil/x/"]]) assert.equal(ask(uri).headers.location.value, location);
});

test("a file with no extension is served, and a folder with a dot in its name has its page", () => {
  const ask = (keys) => { const handler = new Function(`${requestCode(keys)}; return handler;`)(); return (uri) => handler({ request: { uri } }); };
  const of = ask(["index.html", "LICENSE", ".well-known/apple-app-site-association", "my file", "v1.2/index.html", "about/index.html", "a.js"]);
  for (const uri of ["/LICENSE", "/.well-known/apple-app-site-association", "/my%20file", "/a.js"]) assert.equal(of(uri).uri, uri);
  assert.equal(of("/v1.2").headers.location.value, "/v1.2/");
  assert.equal(of("/about").headers.location.value, "/about/");
  assert.equal(of("/v1.2/").uri, "/v1.2/index.html");
  // A name that each object of JavaScript has is no file.
  assert.equal(of("/constructor").headers.location.value, "/constructor/");
  assert.throws(() => requestCode(Array.from({ length: 900 }, (_, index) => `a-file-with-no-extension-${index}`)), /holds 10 KB/);
});

test("the way from /search to /search/ keeps the query, as a form sends it", async (t) => {
  const handler = new Function(`${requestCode()}; return handler;`)();
  // The form of the event: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/functions-event-structure.html
  const querystring = { q: { value: "a%20b" }, tag: { value: "x", multiValue: [{ value: "x" }, { value: "y" }] }, all: { value: "" } };
  assert.equal(handler({ request: { uri: "/search", querystring } }).headers.location.value, "/search/?q=a%20b&tag=x&tag=y&all");
  assert.equal(handler({ request: { uri: "/search", querystring: {} } }).headers.location.value, "/search/");
  const address = await site(t);
  assert.equal((await fetch(`${address}/search?q=a%20b&tag=x&tag=y`, { redirect: "manual" })).headers.get("location"), "/search/?q=a%20b&tag=x&tag=y");
});

test("the copy takes what changed, pages last, and keeps an old hashed file for a time", () => {
  const now = Date.parse("2027-01-31T00:00:00Z");
  const file = (key, md5) => ({ key, md5, path: key });
  const object = (Key, md5, LastModified = "2027-01-30T00:00:00Z") => ({ Key, ETag: `"${md5}"`, LastModified });
  const files = [file("index.html", "2"), file("same.css", "1"), file("main.mjs", "2"), file("app.0a1b2c3d.js", "1")];
  const live = [object("index.html", "1"), object("same.css", "1"), object("gone.css", "1"), object("app.1a1b2c3d.js", "1"), object("app.2a1b2c3d.js", "1", "2026-10-01T00:00:00Z"), object(".retired/app.2a1b2c3d.js", "0", "2026-12-01T00:00:00Z")];
  const { write, remove } = planOf(files, live, settings, now);
  assert.deepEqual(write.map(({ key }) => key), ["app.0a1b2c3d.js", "main.mjs", "index.html"]);
  assert.deepEqual(remove, ["gone.css", "app.2a1b2c3d.js"]);
});

test("a hashed file stays for its time after the last version that has it, and not after its upload", () => {
  const file = (key) => ({ key, md5: "1", path: key });
  const object = (Key, LastModified) => ({ Key, ETag: '"1"', LastModified });
  const [old, fresh] = ["app.0a1b2c3d.js", "app.1a1b2c3d.js"];
  const at = (date, files, live) => { const { mark, remove, unmark } = planOf(files.map(file), live, settings, Date.parse(date)); return { mark, remove, unmark }; };
  // It served for half a year, until this deploy. A page that is open now still asks for it.
  const live = [object(old, "2026-07-01T00:00:00Z")];
  assert.deepEqual(at("2027-01-31T00:00:00Z", [fresh], live), { mark: [`.retired/${old}`], remove: [], unmark: [] });
  const marked = [...live, object(`.retired/${old}`, "2027-01-31T00:00:00Z"), object(fresh, "2027-01-31T00:00:00Z")];
  assert.deepEqual(at("2027-02-20T00:00:00Z", [fresh], marked), { mark: [], remove: [], unmark: [] });
  assert.deepEqual(at("2027-03-05T00:00:00Z", [fresh], marked), { mark: [], remove: [old], unmark: [`.retired/${old}`] });
  // The way back has the file again, so its time starts new at the next deploy.
  assert.deepEqual(at("2027-02-01T00:00:00Z", [old], marked), { mark: [`.retired/${fresh}`], remove: [], unmark: [`.retired/${old}`] });
});

test("a file with a hash in its name is kept for a year, and any other file is asked for again", () => {
  for (const name of ["app.0a1b2c3d.js", "assets/app-0123456789abcdef.css"]) assert.match(cacheOf(name, settings), /max-age=31536000, immutable/, name);
  for (const name of ["index.html", "main.mjs", "the-deadbeef.js", "app-settings.js", "v1.2.js", "report-20270131.pdf", "prices.20270131093000.json"]) assert.match(cacheOf(name, settings), /max-age=0, must-revalidate/, name);
  assert.equal(typeOf("a.MJS"), "text/javascript; charset=utf-8");
});

test("a file that starts with a dot stays at home, but for .well-known", () => {
  const own = join(folder, "target/dots");
  for (const path of [".git", ".well-known", "a"]) mkdirSync(join(own, path), { recursive: true });
  for (const path of [".git/config", ".env", ".well-known/security.txt", "a/b.txt"]) writeFileSync(join(own, path), "x");
  assert.deepEqual(filesOf(own).map(({ key }) => key), [".well-known/security.txt", "a/b.txt"]);
});

test("an answer 403 of the API is the error page, as CloudFront makes it, and each other answer is the API's own", async (t) => {
  let statusCode;
  const address = await site(t, { api: async () => ({ statusCode, headers: { "content-type": "application/json" }, body: '{"error":"no"}' }) });
  for (statusCode of [401, 404, 422, 500]) {
    const response = await fetch(`${address}/api/x`);
    assert.deepEqual([response.status, await response.json()], [statusCode, { error: "no" }]);
  }
  statusCode = 403;
  const refused = await fetch(`${address}/api/x`);
  assert.deepEqual([refused.status, refused.headers.get("content-type")], [404, "text/html; charset=utf-8"]);
});

test("the header scan passes on the site, and names each fault", async (t) => {
  const address = await site(t);
  assert.deepEqual([...(await checkHeaders(address)), ...(await isAbsent(address))], []);

  const right = headersOf();
  let headers = right;
  let status = 200;
  const fake = await listen(t, (_request, response) => response.writeHead(status, headers).end("<Error><Code>AccessDenied</Code></Error>"));
  assert.deepEqual(await checkHeaders(fake), []);
  for (const name of ["strict-transport-security", "content-security-policy", "x-content-type-options", "x-frame-options", "referrer-policy", "permissions-policy"]) {
    headers = { ...right };
    delete headers[name];
    assert.deepEqual(await checkHeaders(fake), [`no header ${name}`]);
  }
  for (const [name, value] of [["strict-transport-security", "max-age=60"], ["content-security-policy", `${right["content-security-policy"]}; script-src 'unsafe-inline'`], ["content-security-policy", "default-src *; frame-ancestors 'none'"], ["x-frame-options", "ALLOWALL"]]) {
    headers = { ...right, [name]: value };
    assert.match((await checkHeaders(fake)).join(), new RegExp(`the header ${name} is weak`));
  }
  headers = { ...right, "x-powered-by": "x" };
  assert.match((await checkHeaders(fake)).join(), /names the software/);
  assert.deepEqual(await isAbsent(fake), ["a page that is not there answers 200", "the error page shows the bucket"]);
  status = 500;
  headers = right;
  assert.deepEqual(await checkHeaders(fake), ["the first page answers 500"]);
});

test("the header scan finds an address that takes TLS 1.1", async (t) => {
  const [key, cert] = ["key.pem", "cert.pem"].map((name) => join(folder, "target", name));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=localhost"], { stdio: "ignore" });
  const before = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  t.after(() => { if (before === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = before; });
  const scan = async (minVersion) => {
    const text = Object.entries(headersOf()).map(([name, value]) => `${name}: ${value}\r\n`).join("");
    const server = createTlsServer({ key: readFileSync(key), cert: readFileSync(cert), minVersion, ciphers: "DEFAULT@SECLEVEL=0" }, (socket) => socket.on("error", () => {}).once("data", () => socket.end(`HTTP/1.1 200 OK\r\n${text}content-length: 0\r\nconnection: close\r\n\r\n`)));
    server.on("tlsClientError", () => {});
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    return checkHeaders(`https://localhost:${server.address().port}`);
  };
  assert.deepEqual(await scan("TLSv1"), ["the address takes TLS 1.1"]);
  assert.deepEqual(await scan("TLSv1.2"), []);
});

test("the rate test sees the refusal, and fails on an address that serves all", async (t) => {
  let served = 0;
  let limit = 50;
  let status = 403;
  const address = await listen(t, (_request, response) => response.writeHead(served++ < limit ? 200 : status).end());
  const quick = { seconds: 0.3, pause: 5 };
  const limited = await checkRate(address, { limit: 50, ...quick });
  assert.deepEqual([limited.served, limited.refused, limited.wrong], [50, 403, []]);
  for (status of [429, 503]) {
    served = 0;
    assert.match((await checkRate(address, { limit: 50, ...quick })).wrong.join(), new RegExp(`answers ${status} .* no refusal of the firewall`));
  }
  limit = Infinity;
  assert.match((await checkRate(address, { limit: 50, ...quick })).wrong.join(), /requests were served in \d+ seconds and none was refused\. The limit is 50/);
  limit = 0;
  assert.match((await checkRate(address, { limit: 50, ...quick })).wrong.join(), /never answered 200 .* wait five minutes/);
});

test("a firewall that counts late is right, and the check sends the limit and a tenth more", async (t) => {
  let asked = 0;
  let over = Infinity;
  // The whole flood is served, and the refusal comes a time after the limit, as on the live site.
  const address = await listen(t, (_request, response) => {
    if (++asked === 200) over = Date.now() + 150;
    response.writeHead(Date.now() > over ? 404 : 200).end();
  });
  const { served, refused, wrong } = await checkRate(address, { limit: 200, seconds: 10, pause: 50 });
  assert.deepEqual([refused, wrong], [404, []]);
  assert.ok(served >= 220 && served < 235, `${served} were served`);
});

test("the direct request must be refused", async (t) => {
  let status = 403;
  const address = await listen(t, (_request, response) => response.writeHead(status).end());
  assert.deepEqual(await checkRefused(address, "the bucket"), []);
  status = 200;
  assert.deepEqual(await checkRefused(address, "the bucket"), ["the bucket answers 200 to a direct request"]);
});
