// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Makes a film: runs the steps of a scene script in a browser at the speed of a reader, and writes the files.

import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { ready, stepFile } from "../../behaviour/lib/steps.js";
import { showActions } from "./actions.mjs";
import { toTranscript, toVtt } from "./captions.mjs";
import { Capture } from "./capture.mjs";
import { chaptersOf } from "./chapters.mjs";
import { encode } from "./encode.mjs";
import { Overlay } from "./overlay.mjs";
import { AFTER_STEP, BEFORE_STEP, END, readingTime, wait } from "./pace.mjs";
import { stepsOfFilm } from "./script.mjs";
import { refuseOnPage, Secrets, SecretShown, watchPage } from "./secrets.mjs";
import { speak } from "./voice.mjs";

// The clock of the film. It starts when the first page is there, so that no film starts with an empty window.
class Clock {
  start = undefined;
  begin() {
    this.start ??= Date.now();
  }
  now() {
    return this.start === undefined ? 0 : Date.now() - this.start;
  }
}

async function film({ page, steps, sounds, capture, overlay, secrets, clock, folder }) {
  const done = [];
  let chapter;
  for (const [index, { name, run, caption, headline, keyWord, ...step }] of steps.entries()) {
    const start = clock.now();
    chapter = step.chapter ?? chapter;
    await overlay.draw({ headline, keyWord, chapter });
    if (clock.start !== undefined) await wait(BEFORE_STEP);
    console.log(`${(start / 1000).toFixed(1).padStart(6)} s  ${name}`);
    await run(page);
    clock.begin();
    await ready(page);
    await overlay.draw();
    await refuseOnPage(page, secrets, `After the step "${name}", the page`);
    const still = `stills/${stepFile(index + 1, name)}.png`;
    await capture.without(async () => {
      await overlay.hide(true);
      await page.screenshot({ path: join(folder, still) });
      await overlay.hide(false);
    });
    await overlay.paint();
    const shown = Date.now();
    const voiceMs = sounds[index]?.durationMs ?? 0;
    // The caption is up until a person has read it and the voice has ended.
    await wait(Math.max(readingTime(caption), voiceMs) - (clock.now() - start));
    await wait(AFTER_STEP - (Date.now() - shown));
    done.push({ name, caption, ...(step.chapter && { chapter: step.chapter }), start: Math.round(start), end: Math.round(clock.now()), still, voiceMs });
  }
  await wait(END);
  return done;
}

/** The version that the address served, and when: "0123456789ab  2027-01-31 09:15 UTC". */
export const stampOf = (commit, servedAt) => `${commit.slice(0, 12)}  ${servedAt.slice(0, 16).replace("T", " ")} UTC`;

/** A folder that holds a film goes. Each other folder with something in it stays, because its content is not this program's. */
function clear(folder, name) {
  if (!existsSync(folder)) return;
  if (readdirSync(folder).length > 0 && !existsSync(join(folder, `${name}.film.json`))) throw new Error(`${folder} holds something that is no film. Give another folder in --out.`);
  rmSync(folder, { recursive: true });
}

/**
 * Makes the film in `<out>/<name>/` and gives that folder. The pictures stay in a temporary folder, which goes at the end.
 */
export async function record({ name, film: script, settings, address, commit, servedAt, out, voice = false, env = process.env }) {
  const steps = stepsOfFilm(script);
  const target = join(out, name);
  clear(target, name);
  const secrets = new Secrets([...(settings.secrets ?? []), ...(env.FILM_SECRETS ?? "").split(" ").filter(Boolean)], env);
  const work = mkdtempSync(join(tmpdir(), "film-"));
  const folder = join(work, "film");
  const pictures = join(work, "pictures");
  for (const made of [join(folder, "stills"), pictures]) mkdirSync(made, { recursive: true });
  let browser;
  let page;
  let restore = () => {};
  let watch;
  try {
    const sounds = voice ? speak(steps.map(({ caption }) => caption), settings.voice, work) : [];
    const { viewport, scale, fps } = settings;
    const size = { width: Math.round(viewport.width * scale), height: Math.round(viewport.height * scale) };
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport, deviceScaleFactor: scale, baseURL: address });
    page = await context.newPage();
    const overlay = await Overlay.on(page, { stamp: servedAt && stampOf(commit, servedAt) });
    const capture = new Capture(page, pictures);
    const clock = new Clock();
    const look = () => refuseOnPage(page, secrets, "The page");
    restore = showActions(page, {
      overlay,
      secrets,
      looked: look,
      opened: async () => {
        await ready(page);
        await overlay.draw();
        await look();
        if (clock.start !== undefined) return;
        await overlay.paint();
        await ready(page);
        clock.begin();
        await wait(BEFORE_STEP);
      },
    });
    watch = watchPage(page, secrets);
    await capture.start(size);
    const done = await film({ page, steps, sounds, capture, overlay, secrets, clock, folder });
    const durationMs = (Math.ceil((clock.now() * fps) / 1000) * 1000) / fps;
    const taken = await capture.stop();
    await watch.end();

    const video = `${name}.mp4`;
    const clips = sounds.map(({ file }, index) => ({ file, start: done[index].start }));
    await encode({ pictures: taken, start: clock.start, durationMs, fps, ...size, clips, title: script.title, file: join(folder, video) });
    const { origin, pathname } = new URL(address);
    const texts = {
      [`${name}.vtt`]: toVtt(done.map(({ start, end, caption }) => ({ start, end, text: caption }))),
      [`${name}.transcript.md`]: toTranscript({ title: script.title, description: script.description, steps: done }),
    };
    const facts = {
      name,
      title: script.title,
      description: script.description,
      address: `${origin}${pathname}`,
      commit,
      ...(servedAt && { servedAt }),
      recordedAt: new Date(clock.start).toISOString(),
      ...size,
      fps,
      durationMs: Math.round(durationMs),
      voice,
      video,
      sha256: createHash("sha256").update(readFileSync(join(folder, video))).digest("hex"),
      captions: `${name}.vtt`,
      transcript: `${name}.transcript.md`,
      chapters: chaptersOf(done),
      steps: done.map(({ name: step, start, end, still, voiceMs }) => ({ name: step, start, end, still, voiceMs })),
    };
    texts[`${name}.film.json`] = `${JSON.stringify(facts, null, 2)}\n`;
    for (const [file, text] of Object.entries(texts)) {
      secrets.refuse(file, text);
      writeFileSync(join(folder, file), text);
    }
    cpSync(folder, target, { recursive: true });
    return target;
  } catch (error) {
    if (!(error instanceof SecretShown) && page) await pictureOfFailure(page, secrets, join(out, `${name}-failed.png`));
    throw new Error(secrets.hide(error.message));
  } finally {
    watch?.stop();
    restore();
    await browser?.close();
    rmSync(work, { recursive: true, force: true });
  }
}

async function pictureOfFailure(page, secrets, file) {
  try {
    await refuseOnPage(page, secrets, "The page");
    await page.screenshot({ path: file });
    console.error(`The page at the fault: ${file}`);
  } catch {
    // The fault itself goes to the person. A picture of it is a help, and can be absent.
  }
}
