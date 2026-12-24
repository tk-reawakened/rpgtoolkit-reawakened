// Closing Help tells the host once, though the browser reports the same close again with a later frame (#5410).
import { after, before, test } from "node:test";
import { equal } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type * as Preact from "preact";
import type * as Help from "../dist/help-document.js";

let preact: typeof Preact;
let help: typeof Help;
let act: (work: () => void) => Promise<void>;
before(async () => {
  GlobalRegistrator.register();
  preact = await import("preact");
  ({ act } = await import("preact/test-utils") as unknown as { act: typeof act });
  help = await import("../dist/help-document.js");
});
after(() => GlobalRegistrator.unregister());

test("a late close event of one article does not close the article opened after it (#5410)", async () => {
  const prototype = HTMLDialogElement.prototype;
  const own = prototype.close;
  // A browser sends the event later; here the test does.
  prototype.close = function close(this: HTMLDialogElement) { this.removeAttribute("open"); };
  try {
    const root = document.body.appendChild(document.createElement("div"));
    let article: string | null = "First";
    const draw = (): void => preact.render(article === null ? null : preact.h(help.HelpDocument, {
      title: article, markdown: "Text", invoker: { current: null }, onClose: () => { article = null; draw(); },
    }), root);
    await act(draw);
    const first = root.querySelector("dialog")!;
    await act(() => root.querySelector<HTMLButtonElement>(".tkr-help-document-close")!.click());
    equal(article, null, "the host is told at once");
    article = "Second";
    await act(draw);
    await act(() => { first.dispatchEvent(new Event("close")); });
    equal(article, "Second");
    // A close the browser starts by itself is still told.
    await act(() => { root.querySelector("dialog")!.dispatchEvent(new Event("close")); });
    equal(article, null);
  } finally {
    prototype.close = own;
  }
});
