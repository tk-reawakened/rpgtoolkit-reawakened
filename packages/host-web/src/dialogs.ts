import type { DialogChoice, DialogQuestion, DialogService, FilePickRequest, OutsideFile, SavePathRequest } from "@tk-reawakened/platform-services";

let dialogsMade = 0;

/**
 * `dialogs` for a browser page: a modal `<dialog>` built from DOM nodes, so it needs no inline script or style under the
 * page's strict policy. Escape or the close box answers the question's `cancel`; a Save As dialog dismissed the same way
 * answers `null` (AD-20, ADR 0022 D3.4, D3.6).
 */
export function createPageDialogs(page: Document): DialogService {
  const open = <T>(build: (dialog: HTMLDialogElement, finish: (answer: T) => void) => T): Promise<T> =>
    new Promise((resolve) => {
      const dialog = page.createElement("dialog");
      dialog.className = "tkr-dialog";
      let settled = false;
      const finish = (answer: T): void => {
        if (settled) return;
        settled = true;
        if (dialog.open) dialog.close();
        dialog.remove();
        resolve(answer);
      };
      const dismissed = build(dialog, finish);
      dialog.addEventListener("cancel", (event) => {
        event.preventDefault();
        finish(dismissed);
      });
      page.body.append(dialog);
      dialog.showModal();
    });

  const paragraph = (text: string, id: string): HTMLParagraphElement => {
    const element = page.createElement("p");
    element.id = id;
    element.textContent = text;
    return element;
  };

  return {
    ask<Id extends string>(question: DialogQuestion<Id>): Promise<Id> {
      return open<Id>((dialog, finish) => {
        dialogsMade += 1;
        const messageId = `tkr-dialog-${dialogsMade}-message`;
        const detailId = `tkr-dialog-${dialogsMade}-detail`;
        dialog.setAttribute("aria-labelledby", messageId);
        dialog.setAttribute("aria-describedby", detailId);
        const buttons = page.createElement("div");
        buttons.className = "tkr-dialog-buttons";
        buttons.append(...question.choices.map((choice: DialogChoice<Id>) => {
          const button = page.createElement("button");
          button.type = "button";
          button.textContent = choice.label;
          button.addEventListener("click", () => finish(choice.id));
          return button;
        }));
        dialog.append(paragraph(question.message, messageId), paragraph(question.detail, detailId), buttons);
        return question.cancel;
      });
    },
    pickSavePath(request: SavePathRequest): Promise<string | null> {
      return open<string | null>((dialog, finish) => {
        dialogsMade += 1;
        const inputId = `tkr-dialog-${dialogsMade}-path`;
        const form = page.createElement("form");
        form.method = "dialog";
        const label = page.createElement("label");
        label.htmlFor = inputId;
        label.textContent = `Save ${request.document} as`;
        const input = page.createElement("input");
        input.id = inputId;
        input.type = "text";
        input.value = request.suggested;
        const save = page.createElement("button");
        save.type = "submit";
        save.textContent = "Save";
        const cancel = page.createElement("button");
        cancel.type = "button";
        cancel.textContent = "Cancel";
        cancel.addEventListener("click", () => finish(null));
        form.addEventListener("submit", (event) => {
          event.preventDefault();
          const path = input.value.trim();
          finish(path === "" ? null : path);
        });
        form.append(label, input, save, cancel);
        dialog.setAttribute("aria-label", `Save ${request.document} as`);
        dialog.append(form);
        return null;
      });
    },
  };
}

/** The part of the File System Access API a file choice needs. */
type OpenFilePickerWindow = Window & {
  showOpenFilePicker?: (options: {
    readonly multiple: false;
    readonly types?: readonly { readonly description: string; readonly accept: Record<string, readonly string[]> }[];
  }) => Promise<readonly { readonly name: string; getFile(): Promise<File> }[]>;
};

/** Whether this page has the browser's own picker for a file from outside the project (T-05). */
export function canPickFile(page: Window): boolean {
  return typeof (page as OpenFilePickerWindow).showOpenFilePicker === "function";
}

/** Whether this page can offer the same choice through an `<input type="file">` when it has no native picker (T-05). */
export function canPickFileWithInput(page: Window): boolean {
  try {
    const view = page.document.defaultView;
    return typeof view?.HTMLInputElement === "function" && "files" in view.HTMLInputElement.prototype;
  } catch {
    return false;
  }
}

/**
 * Let the user choose one file and read it: with the browser's own picker where it exists, otherwise through the page's
 * own `<input type="file">`. A dismissed choice is `null`; any other failure is thrown so the caller says what went wrong
 * instead of treating it as a cancel.
 */
export async function pickOutsideFile(page: Window, request: FilePickRequest): Promise<OutsideFile | null> {
  const picker = (page as OpenFilePickerWindow).showOpenFilePicker;
  if (typeof picker !== "function") {
    if (!canPickFileWithInput(page)) throw new Error("This browser cannot choose a file from outside the project.");
    return pickOutsideFileWithInput(page, request);
  }
  try {
    const types = request.extensions.length === 0 ? undefined : [{ description: request.title, accept: { "application/octet-stream": request.extensions } }];
    const [handle] = await picker.call(page, { multiple: false, ...(types === undefined ? {} : { types }) });
    if (handle === undefined) return null;
    try {
      const file = await handle.getFile();
      return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
    } catch (error) {
      throw new Error(`Could not read ${handle.name}.`, { cause: error });
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw error;
  }
}

/**
 * The file-input fallback: the same result as the native picker, with the request's extensions offered as `accept`. A
 * browser without the `cancel` event regains focus when its chooser closes, so an empty choice then also answers `null`;
 * the zero-delay timer lets a real `change` land first.
 */
function pickOutsideFileWithInput(page: Window, request: FilePickRequest): Promise<OutsideFile | null> {
  const input = page.document.createElement("input");
  input.type = "file";
  input.accept = request.extensions.join(",");
  input.hidden = true;
  page.document.body.append(input);
  return new Promise<OutsideFile | null>((resolve, reject) => {
    let settled = false;
    let focusTimer: number | null = null;
    const cleanup = (): void => {
      input.removeEventListener("change", chosen);
      input.removeEventListener("cancel", dismissed);
      page.removeEventListener("focus", regainedFocus);
      if (focusTimer !== null) page.clearTimeout(focusTimer);
      input.remove();
    };
    const finish = (file: OutsideFile | null): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(file);
    };
    const fail = (error: unknown, name: string): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Could not read ${name}.`, { cause: error }));
    };
    const chosen = (): void => {
      const file = input.files?.[0];
      if (file === undefined) { finish(null); return; }
      void file.arrayBuffer().then(
        (bytes) => finish({ name: file.name, bytes: new Uint8Array(bytes) }),
        (error: unknown) => fail(error, file.name),
      );
    };
    const dismissed = (): void => finish(null);
    const regainedFocus = (): void => {
      // A browser that reports `cancel` answers first; this is for those that do not.
      focusTimer = page.setTimeout(() => { if (!settled && (input.files?.length ?? 0) === 0) finish(null); }, 0);
    };
    input.addEventListener("change", chosen);
    input.addEventListener("cancel", dismissed);
    page.addEventListener("focus", regainedFocus, { once: true });
    try {
      input.click();
    } catch (error) {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    }
  });
}
