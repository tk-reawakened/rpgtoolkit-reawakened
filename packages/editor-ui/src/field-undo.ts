/**
 * Whose Undo key it is while a text field has focus (story 35.8, docs/editor-features.md "Undo and Redo keys").
 *
 * A field that holds typed text the document has not taken keeps the browser's own text undo. Any other field of an
 * open document gives the key to the document. A field outside a document (a search box, a rename box) keeps it always.
 */

const TEXT_TYPES = new Set(["text", "search", "url", "tel", "email", "password", "number"]);

/** Marks a host's own container (an inspector drawer, say) whose fields belong to the focused document. */
export const DOCUMENT_FIELDS_ATTRIBUTE = "data-tkr-document-fields";
/** Marks a field whose text is a proposal the document has not taken, though the field was left. */
export const HELD_TEXT_ATTRIBUTE = "data-tkr-held-text";

/** The attribute above, for a field whose text is still a proposal. */
export const heldText = (held: boolean): Record<string, string> => held ? { [HELD_TEXT_ATTRIBUTE]: "" } : {};

type TextField = HTMLInputElement | HTMLTextAreaElement;

function textField(target: EventTarget | null): TextField | null {
  const element = target as Partial<HTMLInputElement> & Element | null;
  if (element?.tagName === "TEXTAREA") return element as unknown as HTMLTextAreaElement;
  return element?.tagName === "INPUT" && TEXT_TYPES.has((element as HTMLInputElement).type) ? element as HTMLInputElement : null;
}

/** What each field held before the text now being typed in it. An entry goes when the field is left or its text taken. */
const before = new WeakMap<Element, string>();
const watched = new WeakSet<Document>();

/** Start noticing typed text. Safe to call again for the same page. */
export function watchTypedText(page: Document): void {
  if (watched.has(page)) return;
  watched.add(page);
  page.addEventListener("beforeinput", (event) => {
    // The browser's own Undo and Redo are not typing: refused text undone after coming back is no start to return to.
    if ((event as InputEvent).inputType?.startsWith("history") === true) return;
    const field = textField(event.target);
    if (field !== null && !before.has(field)) before.set(field, field.value);
  }, true);
  const forget = (event: Event): void => { if (event.target !== null) before.delete(event.target as Element); };
  page.addEventListener("change", forget, true);
  page.addEventListener("focusout", forget, true);
}

/**
 * The focused field, not left yet, has no text of its own any more: a save took it, or the document's Undo or Redo is
 * about to run. The next Redo is then the document's too.
 */
export function typedTextTaken(page: Document): void {
  if (page.activeElement !== null) before.delete(page.activeElement);
}

/** Whether typing, or an undo of it, has brought a field back to exactly what it held before. */
export function typedBack(target: EventTarget | null): boolean {
  const field = textField(target);
  return field !== null && before.get(field) === field.value && field.validity?.badInput !== true;
}

/** Whether a text field holds typed text its document has not taken, so its Undo (or Redo) is the browser's. */
export function holdsTypedText(target: EventTarget | null, redo: boolean): boolean {
  const field = textField(target);
  if (field === null) return false;
  if (field.getAttribute("aria-invalid") === "true" || field.hasAttribute(HELD_TEXT_ATTRIBUTE)) return true;
  const held = before.get(field);
  if (held === undefined) return false;
  // Text undone back to the start is no longer typed text, but Redo can still bring it back. A number field reports ""
  // for text that is no number.
  return redo || field.value !== held || field.validity?.badInput === true;
}

/** Whether the focused element keeps an Undo or Redo key, so that the page must not run the document's. */
export function keepsHistoryKey(target: EventTarget | null, redo: boolean): boolean {
  const element = target as Element | null;
  if (element === null || typeof element.closest !== "function") return false;
  // The code editor and its plain replacement have their own Undo, which is the document's.
  if (element.closest(".monaco-editor, .tkr-program-plain, [contenteditable='true'], [contenteditable='']") !== null) return true;
  const field = textField(element);
  if (field === null) return false;
  return field.type === "search" || element.closest(`[data-tkr-editor], [${DOCUMENT_FIELDS_ATTRIBUTE}]`) === null
    || holdsTypedText(field, redo);
}

/** Which way an Undo or Redo chord goes, or null for any other key. */
export function historyKey(event: KeyboardEvent): "undo" | "redo" | null {
  if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return null;
  const key = event.key.toLowerCase();
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  return key === "y" && !event.shiftKey ? "redo" : null;
}

/**
 * For a page inside VS Code, which gives every Undo key to the document: run the text undo here while the focused field
 * holds typed text, and keep the key from VS Code. Every other Undo key is left to it.
 */
export function keepTypedTextUndo(page: Document): void {
  watchTypedText(page);
  page.addEventListener("keydown", (event) => {
    const direction = historyKey(event);
    if (direction === null || event.defaultPrevented) return;
    if (!holdsTypedText(event.target, direction === "redo")) { typedTextTaken(page); return; }
    event.preventDefault();
    event.stopPropagation();
    // The one way a page can ask for the browser's text undo. VS Code itself does the same for its other pages.
    page.execCommand(direction);
  });
}
