// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Figures that more than one measure uses.

export const DAY = 86400000;
export const startOf = (day) => Date.parse(`${day}T00:00:00Z`);
export const dayOf = (time) => new Date(time).toISOString().slice(0, 10);
export const addDays = (day, days) => dayOf(startOf(day) + days * DAY);

export const round = (number, places = 1) => Math.round(number * 10 ** places) / 10 ** places;

export function middle(numbers) {
  if (numbers.length === 0) return null;
  const sorted = [...numbers].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

// The value that nine in ten do not pass.
export function slowestTenth(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))] : null;
}
