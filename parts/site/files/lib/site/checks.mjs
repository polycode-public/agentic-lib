// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The live proofs of the site. Each one asks an address and answers a list of what is wrong, which is empty when all is right.

import { connect } from "node:tls";

const SECONDS = 20;
const get = (url, options) => fetch(url, { redirect: "manual", signal: AbortSignal.timeout(SECONDS * 1000), ...options });
// What S3 says about itself in an answer. A page that holds one of them shows a stranger what is behind it.
const BUCKET = /<Code>|AccessDenied|NoSuchKey|NoSuchBucket|ListBucketResult|<HostId>/;

const HEADERS = {
  "strict-transport-security": (value) => Number(value.match(/max-age=(\d+)/)?.[1]) >= 31536000,
  "content-security-policy": (value) => /default-src 'none'|default-src 'self'/.test(value) && /frame-ancestors/.test(value) && !/unsafe-inline|unsafe-eval|(^|\s)\*(\s|;|$)/.test(value),
  "x-content-type-options": (value) => value === "nosniff",
  "x-frame-options": (value) => /^(DENY|SAMEORIGIN)$/i.test(value),
  "referrer-policy": (value) => /^(no-referrer|same-origin|strict-origin|strict-origin-when-cross-origin)$/.test(value),
  "permissions-policy": (value) => value.includes("camera=()"),
};

// Whether a server takes TLS 1.1. Node itself refuses it without the lower security level.
const takesOldTls = (host, port) =>
  new Promise((resolve) => {
    const socket = connect({ host, port, servername: host, minVersion: "TLSv1", maxVersion: "TLSv1.1", ciphers: "DEFAULT@SECLEVEL=0", rejectUnauthorized: false, timeout: SECONDS * 1000 });
    const end = (answer) => () => { socket.destroy(); resolve(answer); };
    socket.on("secureConnect", end(true)).on("error", end(false)).on("timeout", end(false));
  });

// The header scan. `tls: false` leaves out the check that a name of CloudFront itself cannot pass: AWS sets its policy to TLSv1.
export async function checkHeaders(address, { tls = !new URL(address).hostname.endsWith(".cloudfront.net") } = {}) {
  const wrong = [];
  const { protocol, hostname, port } = new URL(address);
  const response = await get(address);
  await response.arrayBuffer();
  if (response.status !== 200) wrong.push(`the first page answers ${response.status}`);
  for (const [name, isRight] of Object.entries(HEADERS)) {
    const value = response.headers.get(name);
    if (value === null) wrong.push(`no header ${name}`);
    else if (!isRight(value)) wrong.push(`the header ${name} is weak: ${value}`);
  }
  if (response.headers.has("x-powered-by")) wrong.push("the header x-powered-by names the software");
  if (protocol === "https:") {
    if (!port) {
      const plain = await get(`http://${hostname}/`);
      if (!plain.headers.get("location")?.startsWith("https://")) wrong.push(`http answers ${plain.status} and does not go to https`);
    }
    if (tls && (await takesOldTls(hostname, port || 443))) wrong.push("the address takes TLS 1.1");
  }
  return wrong;
}

// A page that is not there is a 404 that says nothing of the bucket.
export async function isAbsent(address) {
  const response = await get(new URL(`/no-such-page-${Date.now()}.html`, address));
  const text = await response.text();
  const wrong = [];
  if (response.status !== 404) wrong.push(`a page that is not there answers ${response.status}`);
  if (BUCKET.test(text)) wrong.push("the error page shows the bucket");
  return wrong;
}

export async function checkRefused(url, what) {
  const response = await get(url);
  await response.arrayBuffer();
  return response.status === 403 ? [] : [`${what} answers ${response.status} to a direct request`];
}

// The firewall refuses with 403, and CloudFront shows that as the 404 of the error page. 429 is the API with no free place, and 5xx is
// a fault: neither says that there is a limit for an address.
const REFUSALS = [403, 404];

// Sends requests until one is refused. The firewall counts with a delay, so it goes on for a time after the limit.
export async function checkRate(address, { requests = 6000, seconds = 240, atOnce = 20 } = {}) {
  const end = Date.now() + seconds * 1000;
  let sent = 0;
  let served = 0;
  let refused = null;
  await Promise.all(
    Array.from({ length: atOnce }, async () => {
      while (refused === null && sent < requests && Date.now() < end) {
        sent++;
        const response = await get(address);
        await response.arrayBuffer();
        if (response.status === 200) served++;
        else refused ??= response.status;
      }
    }),
  );
  if (served === 0) return { served, refused, wrong: [`the address never answered 200 (${refused})`] };
  if (refused !== null && !REFUSALS.includes(refused)) return { served, refused, wrong: [`the address answers ${refused} after ${served} requests, which is no refusal of the firewall`] };
  return { served, refused, wrong: refused === null ? [`${served} requests were served and none was refused`] : [] };
}
