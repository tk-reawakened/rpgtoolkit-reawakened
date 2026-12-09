// ADR 0048: in a browser with no folder picker the new-project wizard keeps the project in browser storage.
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { after, before, test } from "node:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { ProjectHandle } from "@tk-reawakened/platform-services";
import type { BrowserProjectStore, createBrowserProjectStore as CreateStore, newWebProject as NewWebProject } from "@tk-reawakened/host-web/testing";
import { MemoryDirectory, type WriteControl } from "../conformance/memory-directory.ts";
import { settle, type Act } from "../conformance/view.ts";

let act: Act;
let newWebProject: typeof NewWebProject;
let createBrowserProjectStore: typeof CreateStore;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils") as unknown as { act: Act });
  ({ newWebProject, createBrowserProjectStore } = await import("@tk-reawakened/host-web/testing"));
});
after(() => GlobalRegistrator.unregister());

function storage() {
  const control: WriteControl = { refuse: false, refuseNames: undefined, hold: null, tick: 0 };
  const root = new MemoryDirectory("projects", control);
  const records = new Map<string, ProjectHandle>();
  let ids = 0;
  const store: BrowserProjectStore = createBrowserProjectStore({
    directory: async () => root as unknown as FileSystemDirectoryHandle,
    records: {
      list: async () => [...records.values()],
      put: async (project) => { records.set(project.id, project); return true; },
      delete: async (id) => { records.delete(id); return true; },
    },
    persist: async () => false,
    newId: () => `id${ids += 1}`,
  });
  return { control, root, records, store };
}

/** Run the wizard as a person does: type a game name and press Create. */
async function create(store: BrowserProjectStore, name: string) {
  document.body.replaceChildren();
  const element = document.body.appendChild(document.createElement("div"));
  const made = newWebProject({ element, store, userSettings: null });
  await settle(act);
  equal(element.querySelector(".tkr-new-project-choose"), null, "no folder is asked for");
  await act(() => {
    const field = element.querySelector<HTMLInputElement>('input[type="text"]')!;
    field.value = name;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => { element.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await settle(act);
  const alert = element.querySelector(".tkr-new-project-failure")?.textContent ?? "";
  if (alert !== "") await act(() => { element.querySelector<HTMLButtonElement>(".tkr-new-project-cancel")!.click(); });
  return { result: await made, alert };
}

test("a project made without a folder picker is stored, reopens with its files, refuses its name twice and deletes", async () => {
  const { store, root, records } = storage();
  const first = await create(store, "Quest");
  ok(first.result.ok, first.result.ok ? "" : first.result.message);
  deepEqual([...records.values()], [{ id: "browser:id1", name: "Quest" }]);
  equal(first.result.project.services.capabilities.has("folderWrite"), true);
  first.result.project.deactivate();

  const reopened = await store.open("browser:id1");
  ok(reopened !== null);
  ok((reopened.root as unknown as MemoryDirectory).read(first.result.mainPath) !== null, "the main file is still there");

  const second = await create(store, "quest");
  equal(second.result.ok, false);
  match(second.alert, /already kept in this browser/);
  equal(records.size, 1);

  ok((await store.remove("browser:id1")).ok);
  equal(records.size, 0);
  equal(root.children.size, 0);
});

test("a creation that cannot write leaves nothing stored, so the name stays free", async () => {
  const { store, root, records, control } = storage();
  control.refuse = true;
  const failed = await create(store, "Quest");
  equal(failed.result.ok, false);
  ok(failed.alert !== "");
  equal(records.size, 0);
  equal(root.children.size, 0);
});
