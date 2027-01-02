// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The pointer, the headline and the chapter label, in the page. overlay.mjs reads this file as text and puts it in each
// document. So it imports nothing.
//
// The root is closed: a step that finds an element by its text then never finds the words of the film. The styles go through
// the CSS object model, because a page can refuse a <style> element by its content security policy.

(() => {
  if (window.__film) return;
  const LOOK = `
    :host { all: initial; position: fixed; inset: 0; width: 100vw; height: 100vh; max-width: none; max-height: none; margin: 0; padding: 0;
      border: 0; background: none; overflow: hidden; pointer-events: none; z-index: 2147483647; font-family: system-ui, sans-serif; }
    :host(.hidden) { visibility: hidden; }
    .label { position: absolute; left: 0; top: 0; width: max-content; max-width: 60vw; box-sizing: border-box; color: #fff; background: #14171c; border-radius: 8px;
      opacity: 0; transition: opacity 200ms ease; }
    .label.on { opacity: 1; }
    .headline { padding: 12px 20px; border-left: 5px solid #6ea0ff; font-size: 28px; line-height: 1.3; font-weight: 700; }
    .headline b { color: #ffd166; }
    .chapter { padding: 6px 14px; font-size: 18px; line-height: 1.3; }
    .stamp { transition: none; padding: 3px 8px; font-size: 14px; line-height: 1.3; font-variant-numeric: tabular-nums; }
    .pointer { position: absolute; left: 0; top: 0; width: 30px; height: 30px; filter: drop-shadow(0 2px 3px rgb(0 0 0 / 45%)); }
    .ring { position: absolute; width: 0; height: 0; border: 3px solid #2f6fed; border-radius: 50%; transform: translate(-50%, -50%); }
    .paint { position: absolute; right: 0; bottom: 0; width: 1px; height: 1px; background: #808080; opacity: 0.01; }`;

  let host;
  let parts;
  let pointer = { x: -40, y: -40 };
  const frame = () => new Promise((done) => requestAnimationFrame(done));

  function make(tag, name) {
    const element = document.createElement(tag);
    element.className = name;
    return element;
  }

  function arrow() {
    const space = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(space, "svg");
    svg.setAttribute("viewBox", "0 0 28 28");
    svg.setAttribute("class", "pointer");
    const path = document.createElementNS(space, "path");
    for (const [name, value] of Object.entries({ "d": "M3 2V22L9 17L13 25L17 23L13 15L21 15Z", "fill": "#fff", "stroke": "#111", "stroke-width": "1.6" })) path.setAttribute(name, value);
    svg.append(path);
    return svg;
  }

  function build() {
    if (!host) {
      host = make("film-overlay", "");
      host.setAttribute("aria-hidden", "true");
      host.popover = "manual";
      const root = host.attachShadow({ mode: "closed" });
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(LOOK);
      root.adoptedStyleSheets = [sheet];
      parts = { headline: make("div", "label headline"), chapter: make("div", "label chapter"), stamp: make("div", "label stamp"), paint: make("div", "paint"), pointer: arrow(), root };
      root.append(parts.chapter, parts.headline, parts.stamp, parts.pointer, parts.paint);
      move(pointer);
    }
    if (!host.isConnected) document.documentElement.append(host);
    // A dialog that is open stands in the top layer. The last element that enters it is in front.
    const open = host.matches(":popover-open");
    if (open && document.querySelector("dialog:modal, :popover-open:not(film-overlay)")) host.hidePopover();
    if (!host.matches(":popover-open")) host.showPopover();
  }

  function move({ x, y }) {
    pointer = { x, y };
    parts.pointer.style.transform = `translate(${x - 3}px, ${y - 2}px)`;
  }

  async function animate(ms, draw) {
    const start = performance.now();
    for (let share = 0; share < 1; ) {
      await frame();
      share = Math.min(1, (performance.now() - start) / ms);
      draw(share < 0.5 ? 2 * share * share : 1 - (2 - 2 * share) ** 2 / 2);
    }
  }

  const box = ({ left, top, width, height }) => ({ left, top, width, height });

  // The texts, the pictures and the controls that are in view.
  function obstacles() {
    const found = [];
    const range = document.createRange();
    const read = (root) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (node.nodeType === Node.TEXT_NODE) {
          if (!node.data.trim() || node.parentElement?.closest("script, style, noscript")) continue;
          range.selectNodeContents(node);
          found.push(...range.getClientRects());
        } else {
          if (node.matches("img, svg, canvas, video, input, select, textarea, button, iframe")) found.push(node.getBoundingClientRect());
          if (node.shadowRoot) read(node.shadowRoot);
        }
      }
    };
    if (document.body) read(document.body);
    return found.filter(({ width, height, bottom, top, right, left }) => width > 0 && height > 0 && bottom > 0 && right > 0 && top < innerHeight && left < innerWidth).map(box);
  }

  const api = {
    /** Writes the words, still out of sight, and gives their sizes and what the page shows. */
    write({ headline, keyWord, chapter, stamp }) {
      build();
      parts.headline.replaceChildren(
        ...(headline ?? "").split(/\s+/).flatMap((word, index) => {
          const piece = word === keyWord ? make("b", "") : document.createTextNode(word);
          if (word === keyWord) piece.textContent = word;
          return index ? [" ", piece] : [piece];
        }),
      );
      parts.chapter.textContent = chapter ?? "";
      parts.stamp.textContent = stamp ?? "";
      const size = ({ offsetWidth, offsetHeight }) => ({ width: offsetWidth + 1, height: offsetHeight });
      return { headline: size(parts.headline), chapter: size(parts.chapter), stamp: size(parts.stamp), view: { width: innerWidth, height: innerHeight }, obstacles: obstacles() };
    },
    show(places) {
      for (const [name, spot] of Object.entries(places)) {
        parts[name].classList.toggle("on", Boolean(spot));
        if (spot) parts[name].style.transform = `translate(${spot.left}px, ${spot.top}px)`;
      }
    },
    put(spot) {
      build();
      move(spot);
    },
    async point(to) {
      build();
      const from = pointer;
      const far = Math.hypot(to.x - from.x, to.y - from.y);
      if (far < 2) return;
      // A slight arc, as a hand moves.
      const bend = { x: (from.x + to.x) / 2 - (to.y - from.y) * 0.08, y: (from.y + to.y) / 2 + (to.x - from.x) * 0.08 };
      const along = (side, share) => (1 - share) ** 2 * from[side] + 2 * (1 - share) * share * bend[side] + share ** 2 * to[side];
      await animate(Math.min(900, 250 + far * 0.6), (share) => move({ x: along("x", share), y: along("y", share) }));
    },
    async press({ x, y }) {
      build();
      const ring = make("div", "ring");
      ring.style.left = `${x}px`;
      ring.style.top = `${y}px`;
      parts.root.append(ring);
      await animate(350, (share) => {
        ring.style.width = ring.style.height = `${70 * share}px`;
        ring.style.opacity = String(1 - share);
      });
      ring.remove();
    },
    async hide(hidden) {
      build();
      host.classList.toggle("hidden", hidden);
      await frame();
      await frame();
    },
    /** Changes one pixel, so that the browser sends a picture of a page that stands still. */
    paint() {
      build();
      parts.paint.style.opacity = parts.paint.style.opacity === "0.02" ? "0.01" : "0.02";
    },
  };
  Object.defineProperty(window, "__film", { value: api });
})();
