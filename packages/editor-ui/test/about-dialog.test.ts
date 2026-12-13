import { equal, match, ok } from "node:assert/strict";
import { after, before, test } from "node:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createCommandRegistry } from "@tk-reawakened/editor-model";
import type { act as TestAct } from "preact/test-utils";
import type * as EditorUi from "../src/index.ts";

let ui: typeof EditorUi;
let act: typeof TestAct;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ui = await import("@tk-reawakened/editor-ui");
});

after(() => GlobalRegistrator.unregister());

test("Help > About is a registered Help command that runs the host's opener", () => {
  let opened = 0;
  const registry = createCommandRegistry(ui.aboutCommands(() => { opened++; }));
  const command = registry.getCommand(ui.ABOUT_COMMAND_ID);
  equal(command?.category, "Help");
  equal(command?.label, "About TK Reawakened");
  registry.execute(ui.ABOUT_COMMAND_ID);
  equal(opened, 1);
});

test("About shows the canary commit, the licence and the Codicons attribution, and closes", async () => {
  const el = document.createElement("div");
  document.body.replaceChildren(el);
  let closed = 0;
  let view!: EditorUi.ViewHandle;
  await act(() => {
    view = ui.mountAboutDialog(el, {
      build: { channel: "canary", commit: "0123456789abcdef0123456789abcdef01234567" },
      licenseUrl: "/LICENSE",
      noticesUrl: "/THIRD_PARTY_NOTICES",
      onClose: () => { closed++; view.dispose(); },
    });
  });
  const dialog = el.querySelector("dialog");
  ok(dialog?.open, "the dialog opens");
  equal(el.querySelector(".tkr-about-build")?.textContent, "Canary build 0123456");
  equal(el.querySelector(".tkr-about-commit")?.textContent, "0123456789abcdef0123456789abcdef01234567");
  const text = el.textContent ?? "";
  match(text, /Codicons icon font by\s*Microsoft, licensed under CC BY 4\.0/);
  match(text, /MIT License/);
  ok(el.querySelector('a[href="/LICENSE"]'));
  ok(el.querySelector('a[href="/THIRD_PARTY_NOTICES"]'));
  ok(el.querySelector('a[href="https://creativecommons.org/licenses/by/4.0/"]'));

  await act(() => { el.querySelector<HTMLButtonElement>(".tkr-help-document-close")!.click(); });
  equal(closed, 1);
  equal(el.querySelector("dialog"), null);
});

test("an unstamped build says it is a development build and shows no commit", async () => {
  const el = document.createElement("div");
  document.body.replaceChildren(el);
  let view!: EditorUi.ViewHandle;
  await act(() => {
    view = ui.mountAboutDialog(el, { build: { channel: "development" }, licenseUrl: "/LICENSE", noticesUrl: "/THIRD_PARTY_NOTICES", onClose: () => {} });
  });
  equal(el.querySelector(".tkr-about-build")?.textContent, "Development build");
  equal(el.querySelector(".tkr-about-commit"), null);
  await act(() => view.dispose());
});
