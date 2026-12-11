// The document tabs draw their close control from a declared command (ADR 0038), and the workbench lists it while the
// strip has focus. The tab buttons themselves are a selection, so they are marked as not actions.
import { setImmediate as yieldTurn } from "node:timers/promises";
import { after, before, test } from "node:test";
import { equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createCommandRegistry, type CloseResult, type Tabs } from "@tk-reawakened/editor-model";

let act: (callback: () => void | Promise<void>) => Promise<void> | void;
let h: typeof import("preact").h;
let render: typeof import("preact").render;
let TabStrip: typeof import("../dist/tab-strip.js").TabStrip;
let connectEditorCommands: typeof import("../dist/editor-commands.js").connectEditorCommands;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ h, render } = await import("preact"));
  ({ TabStrip } = await import("../dist/tab-strip.js"));
  ({ connectEditorCommands } = await import("../dist/editor-commands.js"));
});
after(() => GlobalRegistrator.unregister());

const settle = async (): Promise<void> => { await act(async () => { await yieldTurn(); }); };

function fakeTabs(): { tabs: Tabs; activated: string[]; closed: string[] } {
  const snapshot = { tabs: [
    { key: "Main/one.gam", path: "Main/one.gam", kind: "game", dirty: false },
    { key: "Main/two.brd", path: "Main/two.brd", kind: "board", dirty: true },
  ], active: "Main/one.gam" } as const;
  const activated: string[] = [];
  const closed: string[] = [];
  const tabs: Tabs = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    open: () => {},
    openView: () => {},
    activate: (key: string) => { activated.push(key); },
    next: () => {},
    previous: () => {},
    move: () => {},
    close: async (key: string): Promise<CloseResult> => { closed.push(key); return { closed: true }; },
    dispose: () => {},
  };
  return { tabs, activated, closed };
}

test("a tab's close control is a declared command with a description, and running it closes that tab", async () => {
  const { tabs, closed } = fakeTabs();
  const host = document.createElement("div");
  document.body.append(host);
  await act(() => { render(h(TabStrip, { tabs }), host); });
  const registry = createCommandRegistry();
  const stop = connectEditorCommands(host, registry);
  try {
    const buttons = [...host.querySelectorAll<HTMLButtonElement>("button.tkr-tab-close")];
    equal(buttons.length, 2);
    for (const button of buttons) {
      ok(button.hasAttribute("data-command"), "the close control is drawn from a command");
      ok(button.hasAttribute("data-editor-commands") === false);
    }
    const tabsListed = [...host.querySelectorAll<HTMLButtonElement>("button[role=tab]")];
    ok(tabsListed.every((button) => button.getAttribute("data-editor-commands") === "exclude"), "choosing a tab is a selection");

    await act(() => { buttons[1]!.focus(); });
    await settle();
    const id = buttons[1]!.getAttribute("data-command")!;
    const command = registry.getCommands().find((candidate: { id: string }) => candidate.id === id);
    ok(command !== undefined, "focusing the strip lists its close command");
    equal(command.description?.includes("Asks about unsaved work"), true);

    await act(() => { registry.execute(id); });
    await settle();
    equal(closed.join(","), "Main/two.brd", "the command runs through the declared set");

    await act(() => { buttons[0]!.click(); });
    await settle();
    equal(closed.join(","), "Main/two.brd,Main/one.gam", "the button dispatches the command");
  } finally {
    stop();
    await act(() => { render(null, host); });
    host.remove();
  }
});
