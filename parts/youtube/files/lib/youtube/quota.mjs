// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What a call of the YouTube Data API costs, and what of a plan fits in which day. Google counts a day from midnight Pacific
// time. An upload of a film has a count of its own: https://developers.google.com/youtube/v3/determine_quota_cost

const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" });
const LIMITS = { units: 10000, uploads: 100 };

export const UNITS = { read: 1, write: 50, captionsInsert: 400, captionsUpdate: 450 };
// How many times a run looks whether YouTube has read a film that it uploaded. Each look is a read.
export const LOOKS = 20;

export function costOf(method, resource) {
  if (method === "POST" && resource === "videos") return { uploads: 1, units: 0 };
  if (method === "GET") return { uploads: 0, units: resource === "captions" ? 50 : UNITS.read };
  if (resource === "captions" && method === "POST") return { uploads: 0, units: UNITS.captionsInsert };
  if (resource === "captions" && method === "PUT") return { uploads: 0, units: UNITS.captionsUpdate };
  return { uploads: 0, units: UNITS.write };
}

// The steps that one day takes together. A film is one group, so that none stays with a part of its texts. A playlist is right
// after each of its steps, so it can go on another day. The films that are on YouTube come first: one can have half of its texts,
// after a run that broke off. Then the uploads, and last the playlists, which name the films.
function groupsOf(steps) {
  const groups = new Map();
  for (const step of steps) {
    const key = step.playlist ?? step.film;
    if (!groups.has(key)) groups.set(key, { isFilm: !step.playlist, film: step.film, steps: [] });
    groups.get(key).steps.push(step);
  }
  const place = ({ isFilm, steps: own }) => (!isFilm ? 2 : own.some(({ do: what }) => what === "upload") ? 1 : 0);
  return [...groups.values()].sort((one, two) => place(one) - place(two));
}

// How many steps of a group one day takes. `there` has the films whose upload was in the plan and is done.
function takes(group, left, there) {
  const fits = (steps) => {
    const { units, uploads } = sum(steps);
    return units + uploads * LOOKS <= left.units && uploads <= left.uploads;
  };
  const { steps } = group;
  if (group.isFilm) return fits(steps) ? steps.length : 0;
  // Each place in the playlist counts from the steps before it, so the first step that must wait holds the others back.
  const waits = steps.findIndex((step, index) => !fits(steps.slice(0, index + 1)) || (step.do === "add-item" && step.id === undefined && !there.has(step.film)));
  return waits < 0 ? steps.length : waits;
}

const sum = (steps) => steps.reduce((all, { units = 0, uploads = 0 }) => ({ units: all.units + units, uploads: all.uploads + uploads }), { units: 0, uploads: 0 });

export class Quota {
  #limits;
  #now;
  #save;
  #spent;
  #before;

  constructor({ limits = {}, now, spent, save = () => {} }) {
    this.#limits = { ...LIMITS, ...limits };
    this.#now = now;
    this.#save = save;
    this.#spent = spent;
    this.#before = this.spent.units;
  }

  get spent() {
    const day = DAY.format(this.#now());
    if (this.#spent?.day !== day) this.#spent = { day, units: 0, uploads: 0 };
    return this.#spent;
  }

  count(method, resource) {
    const { units, uploads } = costOf(method, resource);
    const { day, ...before } = this.spent;
    this.#spent = { day, units: before.units + units, uploads: before.uploads + uploads };
    this.#save(this.#spent);
  }

  sentence(steps) {
    const { units, uploads } = sum(steps);
    return `The plan needs ${units} units and ${uploads} uploads. Today this machine used ${this.spent.units} of ${this.#limits.units} units and ${this.spent.uploads} of ${this.#limits.uploads} uploads.`;
  }

  /**
   * The steps of each day, from today. `never` has those of a film that one whole day does not take.
   * @returns {{days: object[][], never: object[]}}
   */
  days(steps) {
    const { units, uploads } = this.#limits;
    // What this run read before the plan, each later run reads too.
    const reads = Math.max(0, this.spent.units - this.#before);
    const days = [];
    const there = new Set();
    let left = { units: units - this.spent.units, uploads: uploads - this.spent.uploads };
    let groups = groupsOf(steps);
    while (groups.length > 0) {
      const today = [];
      const later = [];
      for (const group of groups) {
        const count = takes(group, left, there);
        const now = group.steps.slice(0, count);
        const needs = sum(now);
        left = { units: left.units - needs.units - needs.uploads * LOOKS, uploads: left.uploads - needs.uploads };
        today.push(...now);
        if (group.isFilm && count > 0) there.add(group.film);
        if (count < group.steps.length) later.push({ ...group, steps: group.steps.slice(count) });
      }
      // Today can be used up. A whole day that takes nothing says that no day will.
      if (today.length === 0 && days.length > 0) return { days, never: groups.flatMap((group) => group.steps) };
      days.push(today);
      groups = later;
      left = { units: units - reads, uploads };
    }
    return { days, never: [] };
  }
}
