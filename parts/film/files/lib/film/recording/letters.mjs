// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Draws the words of the film with the Chromium of Playwright: the digits of the clock, and the cards. ffmpeg draws no text here,
// because the ffmpeg of Homebrew has no library for letters.

import { chromium } from "@playwright/test";
import { said } from "../encode.mjs";
import { sizeOf } from "./pixels.mjs";

const SIGNS = "0123456789:.×";
const NARROW = ":.";
const BROAD = "×";
const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const even = (number) => 2 * Math.ceil(number / 2);

const PAGE = `<!doctype html><meta charset="utf-8"><style>
  * { margin: 0; box-sizing: border-box; }
  body { background: #10151c; color: #fff; font-family: system-ui, "Helvetica Neue", Arial, sans-serif; }
  .sign { position: absolute; top: 0; overflow: hidden; text-align: center; font-weight: 600; font-variant-numeric: tabular-nums; }
  main { height: 100vh; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; padding: 6vh 8vw; gap: 4vh; }
  h1 { font-size: 9vh; line-height: 1.15; font-weight: 650; }
  p { font-size: 5vh; line-height: 1.3; color: #c9d4e0; }
</style>`;

const picture = (png, width, height) => {
  const args = ["-hide_banner", "-loglevel", "error", "-f", "image2pipe", "-c:v", "png", "-i", "pipe:0", "-vf", "scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p", "-f", "rawvideo", "-"];
  const data = said("ffmpeg", args, { input: png, encoding: "buffer" }).stdout;
  if (data.length !== sizeOf(width, height)) throw new Error(`ffmpeg made ${data.length} bytes of a picture of ${width}x${height}`);
  return { width, height, data };
};

/**
 * Draws for a recording of this size.
 * @returns {Promise<{signs: {picture: object, height: number, places: Record<string, {x: number, width: number}>}, cards: object[]}>}
 */
export async function drawWords({ width, height, cards }) {
  const tall = even(Math.max(24, height / 18));
  const places = {};
  let x = 0;
  for (const sign of SIGNS) {
    const wide = even(tall * (NARROW.includes(sign) ? 0.3 : sign === BROAD ? 0.75 : 0.6));
    places[sign] = { x, width: wide };
    x += wide;
  }
  const browser = await chromium.launch();
  try {
    const shot = async (size, body) => {
      const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1 });
      await page.setContent(`${PAGE}${body}`);
      if (await page.evaluate(() => document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth)) throw new Error("The words of a card do not fit on it. Use fewer of them.");
      const png = await page.screenshot();
      await page.close();
      return picture(png, size.width, size.height);
    };
    const row = Object.entries(places).map(([sign, place]) => `<div class="sign" style="left:${place.x}px;width:${place.width}px;font-size:${tall * 0.8}px;line-height:${tall}px">${sign}</div>`);
    const signs = { picture: await shot({ width: x, height: tall }, row.join("")), height: tall, places };
    const drawn = [];
    for (const { title, text } of cards) drawn.push(await shot({ width, height }, `<main><h1>${escape(title)}</h1>${text ? `<p>${escape(text)}</p>` : ""}</main>`));
    return { signs, cards: drawn };
  } finally {
    await browser.close();
  }
}
