// The new-project wizard of story 11.10 (T-04) under the same DOM shim as the other view tests: labelled fields, a main
// file that follows the name, nothing ticked at first, unavailable starter items shown with their reason and impossible
// to tick, a folder that must be chosen, a failed creation that keeps what was typed, and a cancel that creates nothing.
import { after, before, test } from "node:test";
import { deepEqual, doesNotMatch, equal, match, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { NewProjectSettings } from "@tk-reawakened/editor-model";
import type { mountNewProject as MountNewProject } from "../src/index.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/**
 * The inventory sentence the wizard must show for the music pack, computed here from the committed pack manifest with its own
 * size formatting and none of the editor's code, so a wrong count, folder tally or size in the display fails (#4861).
 */
function expectedMusicWrites(): string {
  const manifest = JSON.parse(readFileSync(join(ROOT, "content", "library", "starter-audio", "pack.json"), "utf8")) as { files: readonly { path: string; bytes: number }[] };
  const total = manifest.files.reduce((sum, file) => sum + file.bytes, 0);
  const shown = total < 1024 ? `${total} bytes` : total < 1024 * 1024 ? `${Math.round(total / 1024)} KB` : `${(total / (1024 * 1024)).toFixed(1)} MB`;
  const folders = new Map<string, number>();
  for (const file of manifest.files) folders.set(file.path.split("/")[0]!, (folders.get(file.path.split("/")[0]!) ?? 0) + 1);
  return `${manifest.files.length} files (${shown}) in ${[...folders].map(([folder, count]) => `${folder} (${count})`).join(", ")}.`;
}

let mountNewProject: typeof MountNewProject;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;

before(async () => {
  // The DOM shim must exist before the view module loads, so the import cannot be static.
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ mountNewProject } = await import("@tk-reawakened/editor-ui"));
});

after(() => GlobalRegistrator.unregister());

interface Rig {
  readonly el: HTMLElement;
  readonly created: NewProjectSettings[];
  readonly chosen: { count: number };
  cancelled: number;
  /** What the folder dialog answers; `null` is a cancelled dialog. */
  folder: string | null;
  answer: { ok: true } | { ok: false; message: string; details?: readonly string[] };
}

async function show(): Promise<Rig> {
  const el = document.createElement("div");
  document.body.replaceChildren(el);
  const rig: Rig = { el, created: [], chosen: { count: 0 }, cancelled: 0, folder: "empty-folder", answer: { ok: true } };
  await act(() => {
    mountNewProject(el, {
      chooseDestination: () => { rig.chosen.count += 1; return Promise.resolve(rig.folder); },
      onCreate: (settings) => { rig.created.push(settings); return Promise.resolve(rig.answer); },
      onCancel: () => { rig.cancelled += 1; },
    });
  });
  return rig;
}

const field = (rig: Rig, label: string): HTMLInputElement => {
  const target = [...rig.el.querySelectorAll("label")].find((candidate) => candidate.textContent === label);
  const found = target === undefined ? null : rig.el.querySelector<HTMLInputElement>(`#${CSS.escape(target.htmlFor)}`);
  if (found === null) throw new Error(`no field labelled ${label}`);
  return found;
};
const type = async (input: HTMLInputElement, text: string): Promise<void> => {
  await act(() => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
};
const click = (button: Element): Promise<void> | void => act(async () => {
  (button as HTMLButtonElement).click();
  await Promise.resolve();
});
const submit = (rig: Rig): Promise<void> | void => act(async () => {
  rig.el.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
});
const alerts = (rig: Rig): string[] => [...rig.el.querySelectorAll('[role="alert"]')].map((node) => node.textContent ?? "");
const choose = async (rig: Rig): Promise<void> => {
  await click(rig.el.querySelector(".tkr-new-project-choose")!);
  await act(async () => { await Promise.resolve(); });
};

test("every field has a visible label, nothing is ticked, and no problem is shown before the first attempt", async () => {
  const rig = await show();
  equal(field(rig, "Game name").value, "");
  equal(field(rig, "Main file").value, "");
  for (const label of ["Start-up program", "Empty start board", "Empty first character", "Built-in menu and battle", "Default tiles", "System programs", "BASIC DEMO! music and sound effects"]) {
    equal(field(rig, label).type, "checkbox", `${label} is a labelled checkbox`);
    equal(field(rig, label).checked, false, `${label} starts unticked: nothing is copied unless asked for`);
  }
  deepEqual(alerts(rig), []);
  equal(rig.el.querySelector(".tkr-new-project-starters [role=status]")?.textContent, "Blank project");
});

test("the main file follows the name until it is typed in", async () => {
  const rig = await show();
  await type(field(rig, "Game name"), "My Quest");
  equal(field(rig, "Main file").value, "MyQuest.gam");
  await type(field(rig, "Main file"), "quest.gam");
  await type(field(rig, "Game name"), "My Quest 2");
  equal(field(rig, "Main file").value, "quest.gam", "a typed main file is not overwritten");
});

test("unavailable starter items say why and cannot be ticked; available ones say what they write and where they came from", async () => {
  const rig = await show();
  const programs = field(rig, "System programs");
  ok(programs.disabled);
  match(rig.el.querySelector(`#${CSS.escape(programs.id)}-detail`)?.textContent ?? "", /Not available: No rights-cleared system programs are shipped/);
  const tiles = field(rig, "Default tiles");
  equal(tiles.disabled, false);
  const detail = rig.el.querySelector(`#${CSS.escape(tiles.id)}-detail`)?.textContent ?? "";
  match(detail, /Writes: Tiles\/starter\.tst/);
  match(detail, /Provenance: Original geometric art generated by this repository; MIT/);
  const extras = field(rig, "People and creatures extras");
  equal(extras.disabled, false, "the optional extras can still be ticked");
  const extrasDetail = rig.el.querySelector(`#${CSS.escape(extras.id)}-detail`)?.textContent ?? "";
  match(extrasDetail, /Provenance: CC0-1\.0/, "the creator reads the recorded CC0 provenance");
  doesNotMatch(extrasDetail, /not for release/, "project-created extras no longer claim uncleared rights");
});

test("the music and sound effects pack can be ticked, says what it writes and which terms were not recorded, and is passed on with the other choices", async () => {
  const rig = await show();
  const music = field(rig, "BASIC DEMO! music and sound effects");
  equal(music.disabled, false);
  equal(music.checked, false, "nothing is copied unless it is ticked");
  const detail = rig.el.querySelector(`#${CSS.escape(music.id)}-detail`)?.textContent ?? "";
  doesNotMatch(detail, /Not available/);
  ok(detail.includes(`Writes: ${expectedMusicWrites()}`), `the detail states the pack's real inventory: ${detail}`);
  match(detail, /Provenance: CC0-1\.0 and MIT.*Some source terms were not recorded/);
  await type(field(rig, "Game name"), "Quest");
  await choose(rig);
  await act(() => { music.checked = true; music.dispatchEvent(new Event("change", { bubbles: true })); });
  const demo = field(rig, "BASIC DEMO! adventure");
  equal(demo.disabled, false, "ticking the music does not block the Demo: they set different parts of the game");
  await act(() => { const box = field(rig, "Start-up program"); box.checked = true; box.dispatchEvent(new Event("change", { bubbles: true })); });
  equal(demo.disabled, true, "the plain items still exclude the Demo");
  equal(music.checked, true, "and ticking another item leaves the music ticked");
  equal(rig.el.querySelector(".tkr-new-project-starters [role=status]")?.textContent, "2 selected");
  await submit(rig);
  deepEqual(rig.created, [{ gameName: "Quest", mainFile: "Quest.gam", starters: ["music", "start-program"] }]);
});

test("a problem is said beside its field and nothing is created until the questions are answered and a folder is chosen", async () => {
  const rig = await show();
  await submit(rig);
  match(alerts(rig).join(" "), /Give the game a name/);
  match(alerts(rig).join(" "), /Choose the folder to make the project in/);
  equal(rig.created.length, 0);
  await type(field(rig, "Game name"), "Quest");
  await type(field(rig, "Main file"), "a/b");
  await submit(rig);
  match(alerts(rig).join(" "), /folder separator/);
  equal(field(rig, "Main file").getAttribute("aria-invalid"), "true");
  equal(rig.created.length, 0);
  await type(field(rig, "Main file"), "Quest");
  await submit(rig);
  equal(rig.created.length, 0, "still no folder");
});

test("creating passes exactly what was asked for, in tick order, and cancelling the folder dialog chooses nothing", async () => {
  const rig = await show();
  await type(field(rig, "Game name"), "Quest");
  rig.folder = null;
  await choose(rig);
  match(rig.el.querySelector(".tkr-new-project-destination")?.textContent ?? "", /No folder chosen/);
  rig.folder = "my-games";
  await choose(rig);
  equal(rig.el.querySelector(".tkr-new-project-destination")?.textContent, "my-games");
  await act(() => { const box = field(rig, "Empty first character"); box.checked = true; box.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(() => { const box = field(rig, "Start-up program"); box.checked = true; box.dispatchEvent(new Event("change", { bubbles: true })); });
  await submit(rig);
  deepEqual(rig.created, [{ gameName: "Quest", mainFile: "Quest.gam", starters: ["start-character", "start-program"] }]);
});

test("a failed creation lists what it is about, keeps what was typed and lets the person try again", async () => {
  const rig = await show();
  rig.answer = { ok: false, message: "2 paths would be replaced. Nothing was written.", details: ["Main/Quest.gam", "Prg/start.prg"] };
  await type(field(rig, "Game name"), "Quest");
  await choose(rig);
  await submit(rig);
  equal(rig.created.length, 1);
  match(rig.el.querySelector(".tkr-new-project-failure > p")!.textContent!, /Nothing was written/);
  deepEqual([...rig.el.querySelectorAll(".tkr-new-project-failure li")].map((item) => item.textContent), ["Main/Quest.gam", "Prg/start.prg"]);
  equal(field(rig, "Game name").value, "Quest");
  rig.answer = { ok: true };
  await submit(rig);
  equal(rig.created.length, 2);
  equal(rig.el.querySelector(".tkr-new-project-failure"), null, "a new attempt clears the old failure");
});

test("a failed write takes the keyboard to its explanation, not back to the name (#5408)", async () => {
  const el = document.createElement("div");
  document.body.replaceChildren(el);
  let finish!: (result: { ok: false; message: string; details: readonly string[] }) => void;
  await act(() => {
    mountNewProject(el, {
      chooseDestination: null,
      onCreate: () => new Promise((resolve) => { finish = resolve; }),
      onCancel: () => {},
    });
  });
  await type(el.querySelector<HTMLInputElement>('input[type="text"]')!, "Quest");
  // Its own act, so the busy wizard is drawn before the write fails, as it is in a browser.
  await act(() => { el.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await act(async () => {
    finish({ ok: false, message: "The write failed.", details: ["Main/Quest.gam"] });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const failure = el.querySelector<HTMLElement>(".tkr-new-project-failure");
  ok(failure !== null && document.activeElement === failure, "the failure has the keyboard");
  // Focus reads it once: a named group, described by its paths, and no live region that would read it again (#5420).
  const named = (attribute: string): string | null => el.querySelector(`[id="${failure.getAttribute(attribute)}"]`)?.textContent ?? null;
  deepEqual([failure.getAttribute("role"), named("aria-labelledby"), named("aria-describedby")], ["group", "The write failed.", "Main/Quest.gam"]);
  equal(el.querySelector('[role="alert"]'), null);
});

test("Cancel and Escape create nothing", async () => {
  const rig = await show();
  await type(field(rig, "Game name"), "Quest");
  await choose(rig);
  await click(rig.el.querySelector(".tkr-new-project-cancel")!);
  equal(rig.cancelled, 1);
  await act(() => { rig.el.querySelector("form")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  equal(rig.cancelled, 2);
  equal(rig.created.length, 0);
});
test("rejected folder-picker and create promises are shown and leave the wizard usable", async () => {
  const pickerEl = document.createElement("div");
  document.body.replaceChildren(pickerEl);
  await act(() => {
    mountNewProject(pickerEl, {
      chooseDestination: () => Promise.reject(new Error("Folder access denied")),
      onCreate: () => Promise.resolve({ ok: true }),
      onCancel: () => {},
    });
  });
  await act(async () => {
    pickerEl.querySelector<HTMLButtonElement>(".tkr-new-project-choose")!.click();
    await Promise.resolve();
    await Promise.resolve();
  });
  match(pickerEl.querySelector('[role="alert"]')?.textContent ?? "", /Folder access denied/);
  equal(pickerEl.querySelector<HTMLButtonElement>(".tkr-new-project-choose")!.disabled, false);

  const createEl = document.createElement("div");
  document.body.replaceChildren(createEl);
  await act(() => {
    mountNewProject(createEl, {
      chooseDestination: () => Promise.resolve("empty-folder"),
      onCreate: () => Promise.reject(new Error("Storage unavailable")),
      onCancel: () => {},
    });
  });
  await type(createEl.querySelector<HTMLInputElement>('input[type="text"]')!, "Quest");
  await act(() => { createEl.querySelector<HTMLButtonElement>(".tkr-new-project-choose")!.click(); });
  await act(async () => { await Promise.resolve(); });
  await act(async () => {
    createEl.querySelector<HTMLFormElement>("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await Promise.resolve();
    await Promise.resolve();
  });
  match(createEl.querySelector(".tkr-new-project-failure")?.textContent ?? "", /Storage unavailable/);
  equal(createEl.querySelector<HTMLButtonElement>(".tkr-new-project-create")!.disabled, false);
});
