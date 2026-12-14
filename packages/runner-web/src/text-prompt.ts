/**
 * The browser's answer to a script's `prompt(question)` (#5163). The engine's prompt draws a box and an OK button and no
 * text field, and resolves with the `char` of the confirm key that ends it. A page with a keyboard therefore shows its
 * own native field over the game, which gives it typing, editing, selection, paste, IME and screen-reader labelling,
 * and answers with the typed text as that `char`. Escape or Cancel answers with the engine's cancel action.
 *
 * The field's keys never reach the game: the form stops them before the page-level game listeners.
 */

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
      if (event.type === "keydown" && event.key === "Escape") {
        event.preventDefault();
        hooks.onCancel(modalId);
      }
    };
    element.addEventListener("keydown", contain);
    element.addEventListener("keyup", contain);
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
