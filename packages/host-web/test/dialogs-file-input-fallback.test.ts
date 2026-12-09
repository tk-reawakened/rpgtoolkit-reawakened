// Without the File System Access picker a page still offers its own `<input type="file">`: the same outside file, with the
// request's extensions as `accept`, and `null` for a dismissed choice (T-05, #4881).
import { deepEqual, equal } from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { canPickFileWithInput, pickOutsideFile } from "../src/dialogs.ts";

type CreateElement = typeof document.createElement;

let originalCreate: CreateElement;
let inputs: HTMLInputElement[] = [];

before(() => {
  GlobalRegistrator.register();
  originalCreate = document.createElement.bind(document) as CreateElement;
});

/** The happy-dom document's `createElement` is replaceable; this one cast is the test's only lie about it. */
function overrideCreateElement(next: CreateElement): void {
  (document as unknown as { createElement: CreateElement }).createElement = next;
}

beforeEach(() => {
  inputs = [];
  Reflect.deleteProperty(window, "showOpenFilePicker");
  overrideCreateElement(originalCreate);
});

after(() => {
  GlobalRegistrator.unregister();
});

/** Make the input the fallback creates answer `click` (a test stands in for the browser's chooser). */
function useInputClick(click: (input: HTMLInputElement) => void): void {
  const create = ((tag: string, options?: ElementCreationOptions) => {
    const element = originalCreate(tag, options);
    if (tag === "input") {
      const input = element as HTMLInputElement;
      input.click = () => click(input);
      inputs.push(input);
    }
    return element;
  }) as CreateElement;
  overrideCreateElement(create);
}

test("the native picker is used when it exists, and the file input is not made", async () => {
  const options: unknown[] = [];
  Object.defineProperty(window, "showOpenFilePicker", {
    configurable: true,
    value: async (settings: unknown) => {
      options.push(settings);
      return [{ name: "native.png", getFile: async () => new File([new Uint8Array([9])], "native.png") }];
    },
  });
  const file = await pickOutsideFile(window, { title: "Choose a bitmap", extensions: [".png"] });
  deepEqual(file, { name: "native.png", bytes: new Uint8Array([9]) });
  equal(options.length, 1, "the native picker was asked once");
  equal(inputs.length, 0, "the fallback input is not made");
});

test("without a native picker an input choice returns the name and bytes and honours accept", async () => {
  useInputClick((input) => {
    queueMicrotask(() => {
      Object.defineProperty(input, "files", { configurable: true, value: [new File([new Uint8Array([1, 2, 3])], "hero.png")] });
      input.dispatchEvent(new Event("change"));
    });
  });
  const file = await pickOutsideFile(window, { title: "Choose a bitmap", extensions: [".bmp", ".png"] });
  deepEqual(file, { name: "hero.png", bytes: new Uint8Array([1, 2, 3]) });
  equal(inputs[0]?.type, "file");
  equal(inputs[0]?.accept, ".bmp,.png", "the request's extensions are the input's accept filter");
  equal(document.body.contains(inputs[0]!), false, "the input is removed once the choice is read");
});

test("a dismissed input answers null, exactly as a cancelled native picker", async () => {
  useInputClick((input) => { queueMicrotask(() => input.dispatchEvent(new Event("cancel"))); });
  equal(await pickOutsideFile(window, { title: "Choose a bitmap", extensions: [] }), null);
});

test("a browser without the cancel event answers null when focus returns with no choice", async () => {
  // The click opens a chooser that reports neither `change` nor `cancel`; the page regains focus instead.
  useInputClick(() => {});
  const answer = pickOutsideFile(window, { title: "Choose a bitmap", extensions: [] });
  window.dispatchEvent(new Event("focus"));
  equal(await answer, null);
  equal(inputs[0]?.accept, "", "no extensions accepts every file");
});

test("the input fallback is available only where the page has a document", () => {
  equal(canPickFileWithInput(window), true);
  equal(canPickFileWithInput({} as Window), false);
});
