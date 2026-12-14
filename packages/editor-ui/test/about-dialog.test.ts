import { deepEqual, equal, match, ok } from "node:assert/strict";
import { after, before, test } from "node:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createCommandRegistry } from "@tk-reawakened/editor-model";
import { ABOUT_LINK_COMMAND_IDS, ABOUT_LINKS } from "@tk-reawakened/editor-ui";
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

test("About shows its build and attribution controls dispatch their registered Help commands", async () => {
  const el = document.createElement("div");
  document.body.replaceChildren(el);
  let closed = 0;
  const opened: string[] = [];
  const commandRegistry = createCommandRegistry([
    { id: ABOUT_LINK_COMMAND_IDS.license, category: "Help", label: "Open project license", description: "Open the project license.", run: () => { opened.push(ABOUT_LINKS.license); } },
    { id: ABOUT_LINK_COMMAND_IDS.notices, category: "Help", label: "Open third-party notices", description: "Open this build's notices.", run: () => { opened.push(ABOUT_LINKS.notices); } },
    { id: ABOUT_LINK_COMMAND_IDS.codicons, category: "Help", label: "Open Codicons project", description: "Open Codicons.", run: () => { opened.push(ABOUT_LINKS.codicons); } },
    { id: ABOUT_LINK_COMMAND_IDS.creativeCommons, category: "Help", label: "Open Creative Commons license", description: "Open CC BY 4.0.", run: () => { opened.push(ABOUT_LINKS.creativeCommons); } },
  ]);
  let view!: EditorUi.ViewHandle;
  await act(() => {
    view = ui.mountAboutDialog(el, {
      build: { channel: "canary", commit: "0123456789abcdef0123456789abcdef01234567", version: "1.2.3" },
      licenseUrl: "/LICENSE",
      noticesUrl: "/THIRD_PARTY_NOTICES",
      commandRegistry,
      onClose: () => { closed++; view.dispose(); },
    });
  });
  const dialog = el.querySelector("dialog");
  ok(dialog?.open, "the dialog opens");
  equal(el.querySelector(".tkr-about-build")?.textContent, "Canary build 0123456");
  equal(el.querySelector(".tkr-about-version")?.textContent, "1.2.3");
  equal(el.querySelector(".tkr-about-commit")?.textContent, "0123456789abcdef0123456789abcdef01234567");
  const text = el.textContent ?? "";
  match(text, /Codicons icon font by\s*Microsoft, licensed under CC BY 4\.0/);
  match(text, /MIT License/);
  const links = [
    [ABOUT_LINK_COMMAND_IDS.license, ABOUT_LINKS.license],
    [ABOUT_LINK_COMMAND_IDS.notices, ABOUT_LINKS.notices],
    [ABOUT_LINK_COMMAND_IDS.codicons, ABOUT_LINKS.codicons],
    [ABOUT_LINK_COMMAND_IDS.creativeCommons, ABOUT_LINKS.creativeCommons],
  ] as const;
  for (const [id] of links) {
    const control = el.querySelector<HTMLButtonElement>(`button[data-command="${id}"]`);
    ok(control, `About control uses ${id}`);
    await act(() => { control.click(); });
  }
  deepEqual(opened, links.map(([, url]) => url));

  await act(() => {
    el.querySelector<HTMLButtonElement>(".tkr-help-document-close")!.click();
    equal(closed, 1, "the host is released synchronously for an immediate About reopen");
  });
  equal(closed, 1, "the native close event does not notify the host twice");
  equal(el.querySelector("dialog"), null);
});

test("a deferred native close event cannot swallow or close an immediate About reopen", async () => {
  const el = document.createElement("div");
  document.body.replaceChildren(el);
  let aboutView: EditorUi.ViewHandle | null = null;
  const disposeAbout = (): void => {
    const closingView = aboutView;
    aboutView = null;
    closingView?.dispose();
  };
  const openAbout = (): void => {
    if (aboutView !== null) return;
    aboutView = ui.mountAboutDialog(el, {
      build: { channel: "development" },
      licenseUrl: "/LICENSE",
      noticesUrl: "/THIRD_PARTY_NOTICES",
      onClose: disposeAbout,
    });
  };

  await act(() => { openAbout(); });
  const firstView = aboutView;
  ok(firstView, "the first About view is mounted");
  const firstDialog = el.querySelector<HTMLDialogElement>("dialog");
  ok(firstDialog?.open, "the first About dialog is open");
  let deliverDeferredClose = (): void => { throw new Error("close() was not called"); };
  Object.defineProperty(firstDialog, "close", {
    configurable: true,
    value: () => {
      firstDialog.removeAttribute("open");
      deliverDeferredClose = () => { firstDialog.dispatchEvent(new Event("close")); };
    },
  });

  await act(() => {
    el.querySelector<HTMLButtonElement>(".tkr-help-document-close")!.click();
    equal(aboutView, null, "the old handle is cleared before the native close event");
    equal(el.querySelector("dialog"), null, "the old dialog is disposed synchronously");
  });

  await act(() => { openAbout(); });
  const reopenedView = aboutView;
  ok(reopenedView && reopenedView !== firstView, "a new About view mounts immediately");
  const reopenedDialog = el.querySelector<HTMLDialogElement>("dialog");
  ok(reopenedDialog && reopenedDialog !== firstDialog && reopenedDialog.open, "the reopened dialog is visible");

  await act(() => { deliverDeferredClose(); });
  equal(aboutView, reopenedView, "the stale close event cannot clear the new handle");
  equal(el.querySelector("dialog"), reopenedDialog, "the stale close event cannot dispose the new dialog");
  ok(reopenedDialog.open, "the reopened dialog remains open");

  disposeAbout();
});

test("browser About links remain handler-free native anchors", async () => {
  const el = document.createElement("div");
  document.body.replaceChildren(el);
  let view!: EditorUi.ViewHandle;
  await act(() => {
    view = ui.mountAboutDialog(el, {
      build: { channel: "development" },
      licenseUrl: "/LICENSE",
      noticesUrl: "/THIRD_PARTY_NOTICES",
      onClose: () => {},
    });
  });
  const links = Array.from(el.querySelectorAll<HTMLAnchorElement>(".tkr-about a"));
  deepEqual(links.map((link) => link.getAttribute("href")), [
    "/LICENSE",
    ABOUT_LINKS.codicons,
    ABOUT_LINKS.creativeCommons,
    "/THIRD_PARTY_NOTICES",
  ]);
  for (const link of links) {
    link.setAttribute("href", "#about-link-test");
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    equal(link.dispatchEvent(event), true);
    equal(event.defaultPrevented, false);
  }
  await act(() => view.dispose());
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
test("a versioned desktop build is not labelled as development", async () => {
  const el = document.createElement("div");
  document.body.replaceChildren(el);
  let view!: EditorUi.ViewHandle;
  await act(() => {
    view = ui.mountAboutDialog(el, {
      build: { channel: "release", version: "1.2.3" },
      licenseUrl: "/LICENSE",
      noticesUrl: "/THIRD_PARTY_NOTICES",
      onClose: () => {},
    });
  });
  equal(el.querySelector(".tkr-about-build")?.textContent, "Release build");
  equal(el.querySelector(".tkr-about-version")?.textContent, "1.2.3");
  await act(() => view.dispose());
});
