// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The box that a button opens: what the command does, its choices and words, and the two ways to send it. It stands
// outside the part of the page that a new state replaces, so a new state never takes the words that a person types.

import { byId, h } from "./dom.mjs";
import { WAIT, commitOf, fill, formAddress, isToken, makeId, refusalOf, textOf, tokenAnswer, tokenCall, typedWrong } from "./send.mjs";

const SECONDS = 20;

// This variable is the one place that holds a token. It goes to api.github.com in the header of a call and to no
// other place, and a page that the browser keeps for the "back" button drops it too.
let token = null;
addEventListener("pagehide", () => (token = null));

const field = (id, label, control, hint = null) => h("div", { class: "field" }, h("label", { for: id }, label), hint && h("p", { class: "soft small", id: `${id}-hint` }, hint), control);

// `current` gives the offers of the state as it is now, because the state can change while the box is open.
export function openDialog(offer, current) {
  const dialog = byId("send");
  // One box makes one file name. So a second press never makes a second command.
  const id = makeId(new Date());
  const { github } = current();

  const selects = offer.choices.map(({ name, label, options }) => ({ name, label, select: h("select", { id: `send-${name}` }, options.map(({ text }, index) => h("option", { value: String(index) }, text))) }));
  const answer = offer.types && h("input", { type: "text", id: "send-answer", autocomplete: "off", "aria-describedby": "send-wrong" });
  const note = h("textarea", { id: "send-note", rows: "2", "aria-describedby": "send-note-hint send-wrong" });
  const wrong = h("p", { id: "send-wrong", class: "unknown", role: "alert", hidden: true });
  const said = h("div", { id: "send-said", role: "status" });
  const file = h("pre", { tabindex: "0", "aria-label": "The file" });
  const close = h("button", { type: "button", id: "send-close", click: () => dialog.close() }, "Cancel");
  const secret = h("input", { type: "password", id: "send-token", autocomplete: "off", autocapitalize: "none", spellcheck: "false", "aria-describedby": "send-token-hint send-wrong" });
  const viaForm = h("button", { type: "button", id: "send-form", class: "first", click: openForm }, "Open GitHub's form");
  const viaToken = h("button", { type: "button", id: "send-by-token", click: sendByToken }, "Send with the token");
  const forget = h("button", { type: "button", id: "send-forget", click: () => showToken(null) }, "Forget the token");
  const asked = h("div", { class: "field" }, h("label", { for: "send-token" }, "Token of GitHub"), secret);
  const held = h("p", {}, "This page holds a token until you close it.");

  const values = () => ({ picked: Object.fromEntries(selects.map(({ name, select }) => [name, Number(select.value)])), answer: answer ? answer.value : "", note: note.value });
  const formWays = h("div", { class: "ways" }, viaForm, close);
  const tokenWays = h("div", { class: "ways" }, viaToken, forget);
  // The words stand beside the button that was pressed, so that a phone shows both.
  let pressed = formWays;
  const show = (text, control = null) => {
    pressed.before(wrong);
    wrong.textContent = text ?? "";
    wrong.hidden = !text;
    for (const one of [answer, note, secret]) if (one) one.toggleAttribute("aria-invalid", one === control);
    control?.focus();
    if (text) wrong.scrollIntoView({ block: "nearest" });
  };
  const say = (...children) => said.replaceChildren(...children);
  const preview = () => (file.textContent = textOf(fill(offer, values())));
  function showToken(next) {
    token = next;
    secret.value = "";
    asked.hidden = token !== null;
    held.hidden = forget.hidden = token === null;
  }

  // The text of the command, or null when the box says what is wrong with it.
  function ready() {
    show(null);
    const typed = values();
    const bad = typedWrong(offer, typed);
    if (bad) return show(bad.text, bad.field === "answer" ? answer : note), null;
    const command = fill(offer, typed);
    const refusal = refusalOf(current().documents, command);
    if (refusal) return show(`The tick would refuse this command: ${refusal}.`), null;
    return textOf(command);
  }

  function openForm() {
    pressed = formWays;
    const text = ready();
    if (text === null) return;
    const { address, wrong: long } = formAddress(github, id, text);
    if (long) return show(long, note.value ? note : answer || null);
    const link = h("a", { href: address, target: "_blank", rel: "noopener noreferrer" }, "Open the form again");
    say(h("p", {}, h("b", {}, "Press Commit on GitHub. "), "Nothing is sent before that. The form is in a new tab, and the command is in the list of this page some minutes after the commit."), h("p", {}, link));
    close.textContent = "Close";
    link.click();
  }

  async function sendByToken() {
    pressed = tokenWays;
    const text = ready();
    if (text === null) return;
    if (token === null) {
      const typed = secret.value.trim();
      if (!isToken(typed)) return show("Give a fine-grained token. Its first letters are github_pat_.", secret);
      showToken(typed);
    }
    viaForm.disabled = viaToken.disabled = true;
    say(h("p", {}, "Sending."));
    let status = 0;
    let body = null;
    try {
      const { address, options } = tokenCall(github, id, text, token);
      const response = await fetch(address, { ...options, signal: AbortSignal.timeout(SECONDS * 1000) });
      status = response.status;
      body = await response.json();
    } catch {
      // The error of the browser can repeat a header, so it is never shown.
    }
    const { sent, drop, text: words } = tokenAnswer(status, github);
    if (drop) showToken(null);
    if (!sent) {
      viaForm.disabled = viaToken.disabled = false;
      say();
      return show(words);
    }
    const commit = commitOf(github, body);
    say(h("p", {}, h("b", {}, words)), commit && h("p", {}, h("a", { href: commit, target: "_blank", rel: "noopener noreferrer" }, "See the commit")));
    close.textContent = "Close";
    close.focus();
  }

  const enter = (act) => (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    act();
  };
  if (answer) answer.addEventListener("keydown", enter(openForm));
  secret.addEventListener("keydown", enter(sendByToken));
  showToken(token);

  const box = h(
    "div",
    { class: "stack" },
    h("h2", { id: "send-title" }, offer.title),
    offer.text && h("p", {}, offer.text),
    h("p", { class: "soft" }, offer.does),
    selects.map(({ name, label, select }) => field(`send-${name}`, label, select)),
    answer && field("send-answer", "Your answer, in one line", answer),
    field("send-note", "A note, if you want one", note, "The tick reads a note as information, and never as an order."),
    wrong,
    formWays,
    said,
    h("p", { class: "soft small" }, "GitHub opens in a new tab with the file filled in, and the commit has your name. ", WAIT),
    h("details", { id: "send-with-token", open: token !== null }, h("summary", {}, "Send it with a token"), h("div", { class: "stack" }, asked, held, h("p", { class: "soft small", id: "send-token-hint" }, `Make a fine-grained token on GitHub for ${github} alone, with one permission, "Contents: Read and write", and an end date some days from now. It stays in the memory of this page, and it is gone when you close the page.`), tokenWays)),
    h("details", {}, h("summary", {}, "The file: ", h("span", { class: "mono" }, `commands/${id}.json`)), file),
  );
  box.addEventListener("input", preview);
  preview();
  dialog.replaceChildren(box);
  dialog.onclose = () => {
    // The event comes after the box is shut, and another button can have opened it again by then.
    if (dialog.open) return;
    dialog.replaceChildren();
    // The button that opened the box can be a new element by now.
    byId(offer.id)?.focus();
  };
  dialog.showModal();
  (selects[0]?.select ?? (answer || viaForm)).focus();
}
