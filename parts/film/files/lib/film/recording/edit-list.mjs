// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The edit list of a recording: recordings/<name>.js, which a person writes. This reads its times and finds its faults.
// A time in the list is a time of the recording. Inside this program each time is in milliseconds.

const CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"];

/** "1:02:03.5", "2:03.5" or a number of seconds, in milliseconds. It is undefined for another value. */
export function fromTime(value) {
  if (typeof value === "number") return value >= 0 ? Math.round(value * 1000) : undefined;
  const found = /^(?:(\d+):)?(\d+):([0-5]\d(?:\.\d{1,3})?)$/.exec(value ?? "");
  if (!found) return undefined;
  const [, hours = 0, minutes, seconds] = found;
  return Math.round((Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000);
}

/** The time as the edit list writes it: "2:03.5". */
export function toTime(ms) {
  const whole = Math.round(ms);
  const pad = (number, width = 2) => String(number).padStart(width, "0");
  const [hours, minutes] = [Math.floor(whole / 3600000), Math.floor(whole / 60000) % 60];
  const rest = pad(whole % 1000, 3).replace(/0{1,2}$/, "");
  return `${hours ? `${hours}:${pad(minutes)}` : minutes}:${pad(Math.floor(whole / 1000) % 60)}.${rest}`;
}

const kindOf = (entry) => (entry.card !== undefined ? "card" : entry.cut !== undefined ? "cut" : "span");
const KEYS = {
  card: ["card", "text", "seconds", "chapter"],
  cut: ["cut", "from", "to", "person"],
  span: ["from", "to", "speed", "person", "chapter"],
  caption: ["at", "text"],
  mask: ["from", "to", "region", "as", "why"],
  look: ["from", "to", "region", "by", "saw"],
  list: ["title", "description", "recording", "mark", "clock", "film", "captions", "masks", "looked"],
};

// Reads entries with the times `from` and `to`, or `at`. Each fault has the place of the entry, such as film[2].
function reader(faults, recording) {
  const check = (good, place, fault) => good || faults.push(`${place} ${fault}`);
  const keys = (entry, kind, place) => {
    for (const key of Object.keys(entry)) check(KEYS[kind].includes(key), place, `has the key ${key}, and a ${kind} has ${KEYS[kind].join(", ")}`);
  };
  const time = (entry, key, place) => {
    const ms = fromTime(entry[key]);
    check(ms !== undefined, place, `needs ${key}, as "2:03.5"`);
    // A file gives its length in hundredths of a second.
    if (ms !== undefined) check(ms <= recording.durationMs + 20, place, `has ${key} ${entry[key]}, and the recording ends at ${toTime(recording.durationMs)}`);
    return ms ?? 0;
  };
  const range = (entry, place) => {
    const [from, to] = [time(entry, "from", place), time(entry, "to", place)];
    check(to > from, place, "ends before it starts");
    return { from, to };
  };
  const region = (entry, place) => {
    const whole = [0, 0, recording.width, recording.height];
    if (entry.region === "all") return whole;
    const right = Array.isArray(entry.region) && entry.region.length === 4 && entry.region.every((number) => Number.isInteger(number) && number >= 0);
    check(right, place, 'needs region, as [x, y, width, height] in pixels of the recording, or "all"');
    if (!right) return whole;
    const [x, y, width, height] = entry.region;
    check(width > 0 && height > 0 && x + width <= recording.width && y + height <= recording.height, place, `has a region that is not in the recording of ${recording.width}x${recording.height}`);
    return entry.region;
  };
  return { check, keys, time, range, region };
}

/**
 * The edit list with its times in milliseconds. It throws with each fault on a line.
 * @param {object} list what the file exports
 * @param {{durationMs: number, width: number, height: number}} recording what the recording holds
 */
export function readEditList(list, recording) {
  const faults = [];
  const { check, keys, time, range, region } = reader(faults, recording);
  keys(list, "list", "the edit list");
  for (const key of ["title", "description", "recording"]) check(typeof list[key] === "string" && list[key].trim() !== "", "the edit list", `needs ${key}`);
  const mark = time({ mark: list.mark ?? 0 }, "mark", "the edit list");
  const clock = list.clock ?? "bottom-right";
  check(CORNERS.includes(clock), "the edit list", `has the clock at ${clock}, and the corners are ${CORNERS.join(", ")}`);

  const film = (list.film ?? []).map((entry, index) => {
    const place = `film[${index}]`;
    const kind = kindOf(entry);
    keys(entry, kind, place);
    if (kind === "card") {
      check(entry.seconds === undefined || entry.seconds > 0, place, "needs seconds above 0");
      return { kind, title: entry.card, text: entry.text, durationMs: entry.seconds && entry.seconds * 1000, chapter: entry.chapter };
    }
    if (kind === "cut") check(typeof entry.cut === "string" && entry.cut.trim() !== "", place, "needs the reason of the cut in words");
    const speed = entry.speed ?? 1;
    check(speed >= 1 && speed <= 100, place, "needs a speed from 1 to 100");
    return { kind, ...range(entry, place), person: entry.person === true, ...(kind === "cut" ? { why: entry.cut } : { speed, chapter: entry.chapter }) };
  });
  check(film.some(({ kind }) => kind === "span"), "the edit list", "shows no span of the recording in film");
  // The entries follow the recording with no hole, so that nobody leaves out a part and says nothing.
  const inOrder = film.map((entry, index) => ({ ...entry, place: `film[${index}]` })).filter(({ kind }) => kind !== "card");
  for (const [index, { from, place }] of inOrder.entries()) {
    const last = inOrder[index - 1]?.to ?? from;
    if (from > last) check(false, place, `starts at ${toTime(from)}, and the entry before it ends at ${toTime(last)}: write the part between them as { cut: "why", from, to }`);
    if (from < last) check(false, place, `starts at ${toTime(from)}, before the entry before it ends at ${toTime(last)}`);
  }

  const captions = (list.captions ?? []).map((entry, index) => {
    const place = `captions[${index}]`;
    keys(entry, "caption", place);
    check(typeof entry.text === "string" && entry.text.trim() !== "", place, "needs text");
    const at = time(entry, "at", place);
    check(film.some(({ kind, from, to }) => kind === "span" && at >= from && at < to), place, `is at ${entry.at}, which the film does not show`);
    return { at, text: entry.text };
  });
  const masks = (list.masks ?? []).map((entry, index) => {
    const place = `masks[${index}]`;
    keys(entry, "mask", place);
    check(["box", "blur", undefined].includes(entry.as), place, `is a ${entry.as}, and a mask is a box or a blur`);
    return { ...range(entry, place), region: region(entry, place), as: entry.as ?? "box", why: entry.why };
  });
  const looked = (list.looked ?? []).map((entry, index) => {
    const place = `looked[${index}]`;
    keys(entry, "look", place);
    check(typeof entry.by === "string" && entry.by.trim() !== "", place, "needs by, the person who looked");
    return { ...range(entry, place), region: region(entry, place), by: entry.by };
  });
  if (faults.length > 0) throw new Error([`the edit list has ${faults.length} faults`, ...faults.map((fault) => `  ${fault}`)].join("\n"));
  return { title: list.title, description: list.description, recording: list.recording, mark, clock, film, captions, masks, looked };
}

/** The first edit list of a recording, for a person to change. */
export const firstEditList = ({ file, durationMs, width, height }) => `// What the film shows of a recording. Change it, then run \`bin/recording cut\` again. The recording itself never changes.
//
// A time is a time of the recording: "2:03.5", or a number of seconds. A region is [x, y, width, height] in its pixels,
// and the recording is ${width}x${height}.

export default {
  title: "What the film shows",
  description: "One sentence on what a person does in it.",
  recording: ${JSON.stringify(file)},

  // The clock on the picture is 0:00 here, and shows the real time since then.
  mark: "0:00.0",
  clock: "bottom-right",

  // The film, in its order. An entry is one of these:
  //   { card: "A title", text: "A line under it", seconds: 3, chapter: "..." }
  //   { from: "0:00.0", to: "0:20.0", speed: 8, person: true, chapter: "..." }
  //   { cut: "why this part is not in the film", from: "0:20.0", to: "1:00.0" }
  // person: true says that a person was at work in that part. The end of the film gives the sum of it.
  film: [
    { from: "0:00.0", to: "${toTime(durationMs)}", speed: 1, person: true, chapter: "The start" },
  ],

  // A caption is up from its time until a person has read it. It has at most two lines of 42 characters.
  captions: [{ at: "0:00.0", text: "Say here why the person does this." }],

  // What nobody may read: a name, an address, a number, a code. A mask is a solid box. as: "blur" smears the colours
  // beside the region over it. Neither keeps anything of what was there.
  //   { from: "0:05.0", to: "0:09.0", region: [100, 200, 400, 40], why: "the address of the person" }
  masks: [],

  // Who looked at which part of the picture, after the masks. \`bin/recording check\` lists each part that nobody looked at.
  //   { from: "0:00.0", to: "0:20.0", region: "all", by: "Ann", saw: "no name but the masked one" }
  looked: [],
};
`;
