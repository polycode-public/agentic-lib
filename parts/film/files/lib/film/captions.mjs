// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The captions of a film (WebVTT) and its transcript. The functions read and write text, and no file, so that another
// program can use them: a cue is { start, end, text }, with the times in milliseconds of the film.

const LINE = 42;
const LINES = 2;

/** The caption in at most two lines. It throws when the words do not fit, because a caption that stops in a sentence tells nothing. */
export function captionLines(text) {
  const lines = [""];
  for (const word of text.trim().split(/\s+/)) {
    const longer = `${lines.at(-1)} ${word}`.trim();
    if (longer.length <= LINE || lines.at(-1) === "") lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  if (lines.length > LINES || lines.some((line) => line.length > LINE)) throw new Error(`does not fit in ${LINES} lines of ${LINE} characters`);
  return lines;
}

export function stamp(ms) {
  const pad = (number, width = 2) => String(number).padStart(width, "0");
  const whole = Math.round(ms);
  return `${pad(Math.floor(whole / 3600000))}:${pad(Math.floor(whole / 60000) % 60)}:${pad(Math.floor(whole / 1000) % 60)}.${pad(whole % 1000, 3)}`;
}

function fromStamp(text) {
  const [seconds, minutes, hours = 0] = text.split(":").reverse().map(Number);
  return Math.round((hours * 3600 + minutes * 60 + seconds) * 1000);
}

// WebVTT reads these three marks as markup.
const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const unescape = (text) => text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

export const toVtt = (cues) =>
  ["WEBVTT\n", ...cues.map(({ start, end, text }, index) => `${index + 1}\n${stamp(start)} --> ${stamp(end)}\n${escape(captionLines(text).join("\n"))}\n`)].join("\n");

/** The cues of a WebVTT text. The lines of one cue become one line. */
export function fromVtt(vtt) {
  return vtt
    .replaceAll("\r\n", "\n")
    .split(/\n{2,}/)
    .flatMap((block) => {
      const lines = block.trim().split("\n");
      const at = lines.findIndex((line) => line.includes("-->"));
      if (at < 0) return [];
      const [, start, end] = /^([\d:.]+)\s+-->\s+([\d:.]+)/.exec(lines[at]) ?? [];
      if (!start) throw new Error(`a caption has no times that a program can read: ${lines[at]}`);
      return [{ start: fromStamp(start), end: fromStamp(end), text: unescape(lines.slice(at + 1).join(" ")) }];
    });
}

/** The words of the film for a person who cannot see or hear it: each step by its name, and its caption. */
export function toTranscript({ title, description, steps }) {
  const lines = [`# ${title}`, "", description];
  for (const { chapter, name, caption } of steps) {
    if (chapter) lines.push("", `## ${chapter}`, "");
    lines.push(caption === name ? `- ${name}` : `- ${name}: ${caption}`);
  }
  return `${lines.join("\n")}\n`;
}
