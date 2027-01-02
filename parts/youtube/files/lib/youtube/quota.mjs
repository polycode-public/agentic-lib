// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// What a call of the YouTube Data API costs, and whether a plan fits in the day. Google counts a day from midnight Pacific
// time. An upload of a film has a count of its own: https://developers.google.com/youtube/v3/determine_quota_cost

const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" });
const LIMITS = { units: 10000, uploads: 100 };

export const UNITS = { read: 1, write: 50, captionsInsert: 400, captionsUpdate: 450 };

export function costOf(method, resource) {
  if (method === "POST" && resource === "videos") return { uploads: 1, units: 0 };
  if (method === "GET") return { uploads: 0, units: resource === "captions" ? 50 : UNITS.read };
  if (resource === "captions" && method === "POST") return { uploads: 0, units: UNITS.captionsInsert };
  if (resource === "captions" && method === "PUT") return { uploads: 0, units: UNITS.captionsUpdate };
  return { uploads: 0, units: UNITS.write };
}

const sum = (steps) => steps.reduce((all, { units = 0, uploads = 0 }) => ({ units: all.units + units, uploads: all.uploads + uploads }), { units: 0, uploads: 0 });

export class Quota {
  #limits;
  #now;
  #save;
  #spent;

  constructor({ limits = {}, now, spent, save = () => {} }) {
    this.#limits = { ...LIMITS, ...limits };
    this.#now = now;
    this.#save = save;
    this.#spent = spent;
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

  /** Throws when the steps do not fit in what is left of the day. */
  allow(steps) {
    const { units, uploads } = sum(steps);
    if (this.spent.units + units > this.#limits.units || this.spent.uploads + uploads > this.#limits.uploads) {
      throw new Error("The plan does not fit in today's quota, so nothing was written. The next day starts at midnight Pacific time.");
    }
  }
}
