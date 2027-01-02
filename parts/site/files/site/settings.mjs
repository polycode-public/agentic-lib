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

  // The requests that one address can send in five minutes in prod, to the files and to /api/ together. A visit of ten pages with ten files each is
  // about 100, so an office of fifteen people who all do that at once behind one address stays below it.
  requests: 2000,

  // With `plan: null`, a second limit for /api/ alone, such as 300. A plan of CloudFront takes no second limit, so with a plan this has no effect.
  apiRequests: null,

  // The requests that the API works on at the same time. "auto" keeps 5 when the quota of the account can give them, and else the quota is the
  // limit: a new AWS account has 10 in all, which AWS lets nobody divide. A number keeps that many, and null keeps none.
  concurrency: "auto",

  // Days that prod keeps the log of the API: 30, 60, 90, 180 or 365.
  logDays: 90,

  // US dollars in a month for the whole account. Above it, the topic <project>-site-cost sends a message.
  monthlyDollars: 10,

  // true adds the stack backup: a copy each day of what has the tag backup=daily, and a restore drill each month.
  backups: false,
};
