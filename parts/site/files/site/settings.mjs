// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What the site needs to know about this project. Change it here. The skill site says what each value costs.

export default {
  // The folder that is served as it is. A build writes its output to another folder: name that one here.
  files: "site/public",

  // A file whose name holds a hash of its content is kept for a year by each browser. Any other file is asked for again. A hash has a
  // digit and a letter here, because 20270131 is a date, and the file of a date can change.
  hashed: /[.-](?=[0-9a-f]*\d)(?=[0-9]*[a-f])[0-9a-f]{8,64}\.[a-z0-9]+$/,

  // More sources for the content security policy, such as { "connect-src": ["https://api.example.com"] }.
  sources: {},

  // null serves on the name that CloudFront gives. With a domain in Route 53: { name: "www.example.com", zone: "example.com", zoneId: "Z..." }.
  // With a domain elsewhere: { name: "www.example.com", certificate: "arn:aws:acm:us-east-1:..." }.
  domain: null,

  // The flat-rate plan of CloudFront for prod: "FREE", "PRO", "BUSINESS", or null to pay for AWS WAF by use.
  plan: "FREE",

  // The requests that one address can send in five minutes in prod, to the site and to /api/.
  requests: 2000,
  apiRequests: 300,

  // The requests that the API works on at the same time. It takes at most ten times as many in a second. null sets no limit: a new
  // AWS account can have a quota that is too small to give a part of it to one function.
  concurrency: 5,

  // Days that prod keeps the log of the API: 30, 60, 90, 180 or 365.
  logDays: 90,

  // US dollars in a month for the whole account. Above it, the topic <project>-site-cost sends a message.
  monthlyDollars: 10,

  // true adds the stack backup: a copy each day of what has the tag backup=daily, and a restore drill each month.
  backups: false,
};
