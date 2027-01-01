// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Draws the film's own marks on the page: the pointer, a headline, the chapter and the stamp. A page that a step opens gets them again.

import { readFileSync } from "node:fs";
import { CHAPTER, HEADLINE, place, STAMP } from "./place.mjs";

const source = readFileSync(new URL("overlay-page.js", import.meta.url), "utf8");

// A page that goes away while a call is under way has nothing to draw on, and the next page gets the marks when it loads.
const isGone = (error) => /context was destroyed|navigat|Target.*closed|frame was detached/i.test(error.message);

export class Overlay {
  #page;
  #words = {};
  #pointer;
  #stamp;

  /** `stamp` is a line that stays in the picture for the whole film. */
  static async on(page, { stamp } = {}) {
    const overlay = new Overlay();
    overlay.#stamp = stamp;
    overlay.#page = page;
    await page.addInitScript({ content: source });
    page.on("domcontentloaded", () => overlay.#again().catch(() => {}));
    return overlay;
  }

  async #call(name, value) {
    try {
      return await this.#page.evaluate(([method, argument]) => window.__film?.[method](argument), [name, value]);
    } catch (error) {
      if (!isGone(error)) throw error;
      return undefined;
    }
  }

  async #again() {
    if (this.#pointer) await this.#call("put", this.#pointer);
    await this.draw();
  }

  /** Writes the headline and the chapter where they cover least. Call it again when the page has changed. */
  async draw(words = this.#words) {
    this.#words = words;
    const sizes = await this.#call("write", { ...words, stamp: this.#stamp });
    if (!sizes) return;
    const { view, obstacles } = sizes;
    const headline = words.headline ? place(sizes.headline, view, HEADLINE, obstacles) : null;
    const chapter = words.chapter ? place(sizes.chapter, view, CHAPTER, headline ? [...obstacles, headline] : obstacles) : null;
    const stamp = this.#stamp ? place(sizes.stamp, view, STAMP, [...obstacles, headline, chapter].filter(Boolean)) : null;
    await this.#call("show", { headline, chapter, stamp });
  }

  async point(spot) {
    await this.#call("point", spot);
    this.#pointer = spot;
  }

  press = (spot) => this.#call("press", spot);
  hide = (hidden) => this.#call("hide", hidden);
  paint = () => this.#call("paint");
}
