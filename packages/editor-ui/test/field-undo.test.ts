import { equal } from "node:assert/strict";
import { after, before, test } from "node:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

import { historyKey, keepTypedTextUndo, keepsHistoryKey, typedTextTaken, watchTypedText } from "../dist/field-undo.js";

before(() => { GlobalRegistrator.register(); });
after(() => GlobalRegistrator.unregister());

const fire = (field: HTMLElement, type: string): void => { field.dispatchEvent(new Event(type, { bubbles: true })); };
const type = (field: HTMLInputElement, value: string): void => { field.focus(); fire(field, "beforeinput"); field.value = value; fire(field, "input"); };
const page = (html: string): HTMLElement => { const root = document.createElement("div"); root.innerHTML = html; document.body.append(root); watchTypedText(document); return root; };

test("a document's field keeps Undo only while it holds text the document has not taken (#5020)", () => {
  const root = page('<div data-tkr-editor="Board"><input type="text" value="Ink"><input type="checkbox"></div>');
  const field = root.querySelector("input")!;
  equal(keepsHistoryKey(field, false), false, "nothing typed");
  type(field, "Inky");
  equal(keepsHistoryKey(field, false), true, "typed text");
  type(field, "Ink");
  equal(keepsHistoryKey(field, false), false, "typed back, or undone, to the start");
  equal(keepsHistoryKey(field, true), true, "Redo can still bring the text back");
  type(field, "Inky");
  typedTextTaken(document);
  equal(keepsHistoryKey(field, false), false, "a save took it with the field still focused");
  type(field, "Inky 2");
  fire(field, "change");
  equal(keepsHistoryKey(field, false), false, "left, so it is in the document");
  field.setAttribute("aria-invalid", "true");
  equal(keepsHistoryKey(field, false), true, "refused text is still held");
  field.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, inputType: "historyUndo" }));
  field.value = "Ink";
  field.removeAttribute("aria-invalid");
  equal(keepsHistoryKey(field, false), false, "refused text undone after coming back leaves nothing typed");
  equal(keepsHistoryKey(root.querySelector('[type="checkbox"]'), false), false, "a checkbox has no text");
  root.remove();
});

test("search boxes, fields of no document and the code editor always keep Undo; a proposal keeps it while it stands", () => {
  const root = page(`<input id="files"><input id="shown" type="checkbox"><div data-tkr-editor="Board"><input id="find" type="search"><textarea id="recipe" data-tkr-held-text></textarea>
    <div class="monaco-editor"><textarea id="code"></textarea></div></div><div data-tkr-document-fields><input id="inspector"></div>`);
  const keeps = (id: string): boolean => keepsHistoryKey(root.querySelector(`#${id}`), false);
  equal(keeps("files"), true);
  equal(keeps("shown"), false, "no text, so no text undo");
  equal(keeps("find"), true);
  equal(keeps("recipe"), true);
  equal(keeps("code"), true);
  equal(keeps("inspector"), false, "an inspector drawer edits the focused document");
  root.remove();
});

test("a page inside VS Code undoes typed text itself and leaves every other Undo key to VS Code", () => {
  const root = page('<div data-tkr-editor="Board"><input type="text" value="Ink"></div>');
  const field = root.querySelector("input")!;
  const asked: string[] = [];
  let forwarded = 0;
  const forward = (): void => { forwarded += 1; };
  document.execCommand = (command: string): boolean => { asked.push(command); return true; };
  keepTypedTextUndo(document);
  window.addEventListener("keydown", forward);
  const press = (init: KeyboardEventInit): void => { field.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); };
  press({ key: "z", metaKey: true });
  equal(forwarded, 1, "nothing typed: VS Code undoes the document");
  type(field, "Inky");
  press({ key: "z", metaKey: true });
  press({ key: "Z", ctrlKey: true, shiftKey: true });
  equal(asked.join(), "undo,redo");
  equal(forwarded, 1);
  press({ key: "b", ctrlKey: true });
  equal(forwarded, 2);
  type(field, "Ink");
  press({ key: "z", metaKey: true });
  press({ key: "z", metaKey: true, shiftKey: true });
  equal(forwarded, 4, "after the document's Undo, Redo is the document's too");
  window.removeEventListener("keydown", forward);
  root.remove();
});

test("only the Undo and Redo chords are history keys", () => {
  const key = (init: KeyboardEventInit) => historyKey(new KeyboardEvent("keydown", init));
  equal(key({ key: "z", ctrlKey: true }), "undo");
  equal(key({ key: "Z", metaKey: true, shiftKey: true }), "redo");
  equal(key({ key: "y", ctrlKey: true }), "redo");
  equal(key({ key: "z", ctrlKey: true, altKey: true }), null);
  equal(key({ key: "z" }), null);
});
