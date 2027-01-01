// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

import { api } from "./api.mjs";

const state = document.getElementById("state");
try {
  const response = await api("health");
  state.textContent = response.ok ? "The API answers." : "The API does not answer.";
} catch {
  state.textContent = "The API does not answer.";
}
