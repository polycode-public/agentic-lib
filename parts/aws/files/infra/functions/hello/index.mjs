// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

export const handler = async () => ({
  statusCode: 200,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
  body: JSON.stringify({ hello: process.env.NAME }),
});
