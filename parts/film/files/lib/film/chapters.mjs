// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The chapters of a film. A chapter is { start, title }, with the start in milliseconds of the film.

/** The chapters that the steps start. The first one starts with the film, because a player shows no chapters without it. */
export const chaptersOf = (steps) =>
  steps.filter(({ chapter }) => chapter).map(({ chapter, start }, index) => ({ start: index === 0 ? 0 : start, title: chapter }));

/** One line for each chapter, "1:05 The title", as a description of a film holds them. */
export function chapterLines(chapters) {
  const pad = (number) => String(number).padStart(2, "0");
  return chapters
    .map(({ start, title }) => {
      const seconds = Math.floor(start / 1000);
      const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60];
      return `${hours ? `${hours}:${pad(minutes)}` : minutes}:${pad(seconds % 60)} ${title}`;
    })
    .join("\n");
}
