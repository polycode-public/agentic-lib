// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Takes the pictures of a page while it changes. Chromium sends one for each change, with its time. Playwright's own video
// has a fixed 25 frames a second and a low quality, so this does not use it.

import { writeFileSync } from "node:fs";
import { join } from "node:path";

export class Capture {
  /** Each picture, { file, at }, in the order of its time. `at` is the clock of the machine, in milliseconds. */
  pictures = [];
  #page;
  #folder;
  #session;
  #out = [];

  constructor(page, folder) {
    this.#page = page;
    this.#folder = folder;
  }

  async start({ width, height }) {
    this.#session = await this.#page.context().newCDPSession(this.#page);
    this.#session.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
      // Chromium sends no more pictures until this one has its answer.
      this.#session.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
      this.#keep(Buffer.from(data, "base64"), metadata);
    });
    await this.#session.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: width, maxHeight: height });
  }

  #keep(data, { timestamp, deviceWidth, deviceHeight }) {
    const at = timestamp * 1000;
    const view = this.#page.viewportSize();
    // A screenshot draws the page at another size for a moment, and a picture of that moment is of another size too.
    if (deviceWidth !== view.width || deviceHeight !== view.height) return;
    if (this.#out.some(({ from, to }) => at >= from && at <= to)) return;
    const file = join(this.#folder, `${String(this.pictures.length + 1).padStart(6, "0")}.jpg`);
    writeFileSync(file, data);
    this.pictures.push({ file, at });
  }

  /** Runs `work`, and keeps what the page shows in that time out of the film. The film stays on the picture before it. */
  async without(work) {
    const span = { from: Date.now(), to: Infinity };
    this.#out.push(span);
    try {
      return await work();
    } finally {
      // A picture of this time can come later. Its own time keeps it out.
      span.to = Date.now();
    }
  }

  async stop() {
    await this.#session.send("Page.stopScreencast").catch(() => {});
    await this.#session.detach().catch(() => {});
    this.pictures.sort((a, b) => a.at - b.at);
    return this.pictures;
  }
}
