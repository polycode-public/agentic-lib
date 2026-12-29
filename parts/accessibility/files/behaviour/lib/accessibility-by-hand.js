// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The checks that no tool can do. behaviour/accessibility/by-hand.js has their results, which only a person writes.
// The pairs of software are those of https://www.gov.uk/service-manual/technology/testing-with-assistive-technologies

export const BY_HAND = {
  "screen-reader-nvda": "the screen reader NVDA on Windows, with Chrome, Firefox or Edge",
  "screen-reader-jaws": "the screen reader JAWS 2019 or later on Windows, with Chrome or Edge",
  "screen-reader-voiceover": "the screen reader VoiceOver on an iPhone or iPad, with Safari",
  "screen-reader-talkback": "the screen reader TalkBack on Android, with Chrome",
  "voice-control": "speech recognition with Dragon 15 or later, with Chrome",
  "magnification": "a screen magnifier at 4 times or more: Windows Magnifier or Apple Zoom",
  "plain-language": "a review of the words by a person who did not write them",
  "people-with-disabilities": "use of the website by people with disabilities",
  "each-criterion": "a review of each criterion of WCAG 2.2 A and AA, also those that no tool can test",
};
// This one is open only when a tool has a question.
export const OPEN_QUESTIONS = "open-questions";

const DAY = 24 * 60 * 60 * 1000;
export const today = () => new Date().toISOString().slice(0, 10);

const isDate = (text) => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text);

// Why a result does not count, or undefined.
function gapOf({ result, date, person, notes }, day) {
  if (!["pass", "fail"].includes(result)) return result === "not done" ? undefined : 'the result is not "not done", "pass" or "fail"';
  if (!isDate(date)) return "it has no date YYYY-MM-DD";
  if (date > day) return "its date is after today";
  if (!person?.trim()) return "nobody says who did it";
  if (result === "fail" && !notes?.trim()) return "the notes do not say what fails";
  return undefined;
}

// Each check as { id, title, result, date, notes, used, isOld, gap }. A result that lacks its date or its person counts as not done.
export function readByHand({ checks, olderThanDays }, { questions = 0, day = today() } = {}) {
  const ids = [...new Set([...Object.keys(BY_HAND), ...(questions > 0 ? [OPEN_QUESTIONS] : []), ...Object.keys(checks)])];
  return ids
    .filter((id) => id !== OPEN_QUESTIONS || questions > 0)
    .map((id) => {
      const record = checks[id] ?? { result: "not done" };
      const title = BY_HAND[id] ?? (id === OPEN_QUESTIONS ? `a look at the ${questions} question(s) that the tools could not answer` : (record.title ?? id));
      const isMore = id === OPEN_QUESTIONS && questions > (record.questions ?? 0) && record.result !== "not done";
      const gap = gapOf(record, day) ?? (isMore ? `the person looked at ${record.questions ?? 0}` : undefined);
      if (gap || record.result === "not done") return { id, title, result: "not done", date: "", gap };
      const { result, date, notes, used } = record;
      return { id, title, result, date, notes, used, isOld: Date.parse(day) - Date.parse(date) > olderThanDays * DAY };
    });
}

export const isOpen = ({ result, isOld }) => result === "not done" || Boolean(isOld);
