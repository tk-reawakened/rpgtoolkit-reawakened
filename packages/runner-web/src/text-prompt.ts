/**
 * The browser's answer to a script's `prompt(question)` (#5163). The engine's prompt draws a box and an OK button and no
 * text field, and resolves with the `char` of the confirm key that ends it. A page with a keyboard therefore shows its
 * own native field over the game, which gives it typing, editing, selection, paste, IME and screen-reader labelling,
 * and answers with the typed text as that `char`. Escape or Cancel answers with the engine's cancel action.
 *
 * Keys pressed in the field never reach the game: the form stops them before the page-level game listeners. Releases do
 * reach it, so a key that was held when the field opened does not stay held in the game.
 *
 * Every player page uses `createSessionTextPrompt` (docs/spec/engine/runners.md#text-prompts).
 */

import type { PendingInput } from "./host-state.ts";

export interface TextPromptHooks {
  /** The visitor confirmed; `text` is the answer, possibly empty. */
  readonly onSubmit: (modalId: number, text: string) => void;
  /** The visitor cancelled. */
  readonly onCancel: (modalId: number) => void;
}

export interface TextPrompt {
  /** Show the field for `prompt`, keep it if it is already showing, or remove it when `prompt` is null. */
  readonly update: (prompt: { readonly modalId: number; readonly question: string } | null) => void;
  readonly close: () => void;
}

export function createTextPrompt(viewport: HTMLElement, hooks: TextPromptHooks): TextPrompt {
  let shownId: number | null = null;
  let form: HTMLFormElement | null = null;

  const remove = (): void => {
    const restore = form !== null && form.contains(document.activeElement);
    form?.remove();
    form = null;
    shownId = null;
    if (restore) viewport.querySelector<HTMLElement>("canvas")?.focus();
  };

  const show = (modalId: number, question: string): void => {
    const element = document.createElement("form");
    element.className = "tkr-text-prompt";
    element.setAttribute("role", "dialog");
    element.setAttribute("aria-modal", "true");
    Object.assign(element.style, {
      position: "absolute", left: "50%", top: "50%", transform: "translate(-50%, -50%)", zIndex: "4",
      display: "flex", flexDirection: "column", gap: "8px", minWidth: "min(320px, 90%)", padding: "12px",
      background: "#111118", color: "#fff", border: "2px solid #ffd633", borderRadius: "6px", font: "16px system-ui, sans-serif",
    });
    const label = document.createElement("label");
    label.textContent = question;
    const input = document.createElement("input");
    input.type = "text";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.maxLength = 64;
    input.id = `tkr-text-prompt-${modalId}`;
    label.htmlFor = input.id;
    Object.assign(input.style, { font: "inherit", padding: "6px", color: "#000", background: "#fff", border: "1px solid #888", borderRadius: "3px" });
    const row = document.createElement("div");
    Object.assign(row.style, { display: "flex", gap: "8px", justifyContent: "flex-end" });
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "Cancel";
    const ok = document.createElement("button");
    ok.type = "submit";
    ok.textContent = "OK";
    for (const button of [cancel, ok]) Object.assign(button.style, { font: "inherit", padding: "4px 14px" });
    row.append(cancel, ok);
    element.append(label, input, row);

    // Keys typed here belong to the field, not the game (whose key listeners are on `window`).
    const contain = (event: KeyboardEvent): void => {
      event.stopPropagation();
      // The Enter that opened the prompt may still be held down; its repeats must not answer the empty field.
      if (event.key === "Enter" && event.repeat) event.preventDefault();
      if (event.key === "Escape") {
        event.preventDefault();
        hooks.onCancel(modalId);
      }
    };
    element.addEventListener("keydown", contain);
    element.addEventListener("submit", (event) => {
      event.preventDefault();
      hooks.onSubmit(modalId, input.value);
    });
    cancel.addEventListener("click", () => hooks.onCancel(modalId));
    // A pointer press on the field must not become a game click.
    element.addEventListener("pointerdown", (event) => event.stopPropagation());

    viewport.append(element);
    form = element;
    shownId = modalId;
    input.focus();
  };

  return {
    update(prompt) {
      if (prompt === null) {
        if (form !== null) remove();
        return;
      }
      if (shownId === prompt.modalId) return;
      if (form !== null) remove();
      show(prompt.modalId, prompt.question);
    },
    close: remove,
  };
}

/** The part of a live session the field needs. */
export interface TextPromptSession {
  readonly tick: () => number;
  readonly engine: { activeTextPrompt(): { readonly modalId: number; readonly question: string } | null };
}

export interface SessionTextPrompt {
  /** Call once a frame: shows, keeps or removes the field to match what the script is waiting for. */
  readonly update: () => void;
  readonly close: () => void;
}

/** The field wired to a live session: the answer goes to the engine as a confirm key, and Cancel as its cancel action. */
export function createSessionTextPrompt(
  viewport: HTMLElement,
  session: TextPromptSession,
  queue: (input: PendingInput) => void,
  dispatchAction: (action: "cancel", down: boolean, modalId: number) => void,
): SessionTextPrompt {
  const field = createTextPrompt(viewport, {
    onSubmit: (_modalId, text) => {
      const base = { kind: "key" as const, name: "ENTER", code: "Enter" };
      queue({ tick: session.tick(), event: { ...base, char: text, down: true }, pointerGeometry: null });
      queue({ tick: session.tick(), event: { ...base, char: null, down: false }, pointerGeometry: null });
    },
    onCancel: (modalId) => {
      dispatchAction("cancel", true, modalId);
      dispatchAction("cancel", false, modalId);
    },
  });
  return { update: () => field.update(session.engine.activeTextPrompt()), close: field.close };
}
