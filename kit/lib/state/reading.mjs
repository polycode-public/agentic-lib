// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// A reading is one thing that was read: { at, value }. When the read fails it holds the cause beside the last
// good value: { at, value, unknown: { at, cause } }. With no last good value, `at` and `value` are null.

export const good = (value, now) => ({ at: now.toISOString(), value });
export const failed = (cause, now) => ({ at: null, value: null, unknown: { at: now.toISOString(), cause } });

export async function reading(read, now) {
  try {
    return good(await read(), now);
  } catch (error) {
    return failed(error.message, now);
  }
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
export const isReading = (value) => isObject(value) && "at" in value && "value" in value;

// Puts the last good value of `before` in each reading of `fresh` that failed.
export function keepLast(fresh, before) {
  if (isReading(fresh)) {
    return fresh.unknown && isReading(before) && before.at ? { at: before.at, value: before.value, unknown: fresh.unknown } : fresh;
  }
  if (!isObject(fresh)) return fresh;
  return Object.fromEntries(Object.entries(fresh).map(([key, value]) => [key, keepLast(value, before?.[key])]));
}

// Each reading that failed, with the path to it: [{ path, at, cause }].
export function unknownsOf(state, path = "") {
  if (isReading(state)) return state.unknown ? [{ path, at: state.at, cause: state.unknown.cause }] : [];
  if (!isObject(state)) return [];
  return Object.entries(state).flatMap(([key, value]) => unknownsOf(value, path ? `${path}.${key}` : key));
}

export function ageText(at, now) {
  const minutes = Math.max(0, Math.round((now - new Date(at)) / 60000));
  if (minutes < 120) return `${minutes} ${minutes === 1 ? "minute" : "minutes"} old`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} hours old` : `${Math.round(hours / 24)} days old`;
}
