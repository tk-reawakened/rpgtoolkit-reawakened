import type { expect as playwrightExpect, Frame, Page } from "@playwright/test";
import { openNativeQuickOpenFile } from "./native-quick-open.ts";

type Expect = typeof playwrightExpect;
export const VISUAL_EVENTS_PROOF_PATH = "Game/Example/Prg/start.prg";

/** Prove the native pane edits and opens the existing TextDocument without changing opaque source. */
export async function runVscodeVisualEventsProof(
  page: Page,
  expect: Expect,
  workbenchUrl: string,
  readBacking: (path: string) => Promise<Uint8Array>,
  writeOperationEvents: () => readonly { readonly kind: string; readonly path: string }[],
): Promise<void> {
  await page.goto(workbenchUrl, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".monaco-workbench")).toBeVisible({ timeout: 60_000 });
  const widget = page.locator(".quick-input-widget");
  const palette = widget.locator("input:visible");
  const command = async (title: string): Promise<void> => {
    await page.keyboard.press("ControlOrMeta+Shift+P");
    await expect(palette).toHaveCount(1);
    await palette.fill(`>${title}`);
    await widget.getByRole("option", { name: new RegExp(`^${title}(?:,|$)`) }).click();
    await expect(widget).toBeHidden();
  };
  const editorStatePath = "__tkr-visual-events-editor-state.json";
  type NativeEditorState = {
    readonly capture: number;
    readonly uri: string | null;
    readonly line: number | null;
    readonly column: number | null;
    readonly version: number | null;
    readonly dirty: boolean | null;
    readonly lineCount: number | null;
    readonly visible: {
      readonly uri: string;
      readonly line: number;
      readonly column: number;
      readonly version: number;
      readonly dirty: boolean;
      readonly lineCount: number;
    } | null;
  };
  let lastCapture = 0;
  const readNativeEditorState = async (): Promise<NativeEditorState | null> => {
    try {
      return JSON.parse(new TextDecoder().decode(await readBacking(editorStatePath))) as NativeEditorState;
    } catch {
      return null;
    }
  };
  const domFocusDiagnostic = async (): Promise<string> => JSON.stringify(await page.evaluate(() => ({
    activeElement: {
      tag: document.activeElement?.tagName ?? null,
      id: document.activeElement?.id ?? null,
      className: typeof document.activeElement?.className === "string" ? document.activeElement.className : null,
    },
    selectedTab: document.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim() ?? null,
    status: [...document.querySelectorAll(".statusbar-item")].map((item) => item.textContent?.trim()).filter((text) => text?.includes("Ln ")),
  })));
  const matchesExpectedState = (state: NativeEditorState, expected: Partial<NativeEditorState>) =>
    Object.entries(expected).every(([key, value]) => state[key as keyof NativeEditorState] === value);
  const captureEditorState = async (
    expected: Partial<NativeEditorState> = {},
    accepts: (state: NativeEditorState) => boolean = () => true,
  ): Promise<NativeEditorState> => {
    let state: NativeEditorState | null = null;
    try {
      await expect.poll(async () => {
        state = await readNativeEditorState();
        return state !== null && state.capture > lastCapture && matchesExpectedState(state, expected) && accepts(state)
          ? state : null;
      }, { timeout: 5_000, intervals: [50, 100, 200, 400] }).not.toBeNull();
    } catch (error) {
      throw new Error(`Timed out waiting for native state ${JSON.stringify(expected)}; last snapshot=${JSON.stringify(await readNativeEditorState())}; DOM focus/status=${await domFocusDiagnostic()}; ${error instanceof Error ? error.message : String(error)}`);
    }
    const matchedState = state as NativeEditorState | null;
    if (matchedState === null || matchedState.capture <= lastCapture) {
      throw new Error(`Native editor snapshot is stale; last snapshot=${JSON.stringify(matchedState)}; DOM focus/status=${await domFocusDiagnostic()}`);
    }
    lastCapture = matchedState.capture;
    return matchedState;
  };
  const sourceWriteEvents = () => writeOperationEvents().filter((event) => event.path === `/${VISUAL_EVENTS_PROOF_PATH}`);
  const expectNoSourceWritesSince = (baseline: readonly { readonly kind: string; readonly path: string }[]) => {
    expect(sourceWriteEvents().slice(baseline.length)).toEqual([]);
  };
  const cursorAt = (line: number, column: number) => page.locator(".statusbar-item").filter({ hasText: new RegExp(`Ln ${line},\\s*Col ${column}(?!\\d)`) });
  await openNativeQuickOpenFile(page, expect, VISUAL_EVENTS_PROOF_PATH);
  const sourceTab = page.getByRole("tab").filter({ hasText: "start.prg" });
  await expect(sourceTab).toBeVisible();
  const programEditor = page.locator(".monaco-workbench .monaco-editor:visible").last();
  const text = programEditor.locator(".view-lines");
  const expectVisibleNavigation = async (state: NativeEditorState, line: number) => {
    try {
      await expect(sourceTab).toHaveAttribute("aria-selected", "true");
      await expect(cursorAt(line, 1)).toBeVisible();
      await expect.poll(() => programEditor.evaluate((node) => node.contains(node.ownerDocument.activeElement))).toBe(true);
    } catch (error) {
      throw new Error(`Visible navigation to line ${line} failed; captured native=${JSON.stringify(state)}; latest raw native=${JSON.stringify(await readNativeEditorState())}; DOM focus/status=${await domFocusDiagnostic()}; ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  await expect(text).toContainText("handwritten opaque line");
  const initialBacking = await readBacking(VISUAL_EVENTS_PROOF_PATH);
  const top = process.platform === "darwin" ? "Meta+ArrowUp" : "Control+Home";
  const bottom = process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End";
  const undoShortcut = process.platform === "darwin" ? "Meta+z" : "Control+z";
  const redoShortcut = process.platform === "darwin" ? "Meta+Shift+z" : "Control+Shift+z";
  await command("Test: Start Visual Events Native State Probe");
  await text.click();
  const initialNative = await captureEditorState({ dirty: false }, (state) => state.uri?.endsWith(`/${VISUAL_EVENTS_PROOF_PATH}`) === true);
  expect(initialNative.uri).toMatch(/\/Game\/Example\/Prg\/start\.prg$/);
  await page.keyboard.press(top);
  await page.keyboard.insertText("tkr-redo-probe");
  await expect(text).toContainText("tkr-redo-probe");
  await command("Undo");
  await expect(text).not.toContainText("tkr-redo-probe");
  await expect.poll(() => readBacking(VISUAL_EVENTS_PROOF_PATH)).toEqual(initialBacking);
  await text.click();
  await page.keyboard.press(bottom);
  const cleanBeforeOpen = await captureEditorState(
    { uri: initialNative.uri, dirty: false },
    (state) => state.version !== initialNative.version && state.line === state.lineCount && state.column === 1,
  );
  expect(cleanBeforeOpen.line).toBe(cleanBeforeOpen.lineCount);
  expect(cleanBeforeOpen.column).toBe(1);
  const cleanDocumentUri = cleanBeforeOpen.uri;
  expect(cleanBeforeOpen.version).not.toBeNull();
  expect(cleanBeforeOpen.dirty).toBe(false);
  await command("RPG Toolkit: Show Visual events");
  const pane = await paneFrame(page, expect);
  await expect(pane.getByRole("heading", { name: "Visual events", exact: true })).toBeVisible();
  await expect(pane.getByText("handwritten opaque line", { exact: false })).toBeVisible();

  // A clean document with Redo available must reopen the same native editor at the selected opaque block.
  const initialOpaque = pane.locator("fieldset").filter({ hasText: "handwritten opaque line" });
  await expect(initialOpaque).toHaveCount(1);
  await text.click();
  await page.keyboard.press(bottom);
  const cleanNavigationStart = await captureEditorState(
    {
      uri: cleanBeforeOpen.uri,
      dirty: false,
      version: cleanBeforeOpen.version,
    },
    (state) => state.line === state.lineCount && state.column === 1,
  );
  expect(cleanNavigationStart.line).toBe(cleanNavigationStart.lineCount);
  expect(cleanNavigationStart.column).toBe(1);
  const cleanWritesBeforeOpen = sourceWriteEvents();
  await initialOpaque.getByRole("button", { name: "Open in editor", exact: true }).click();
  const cleanAfterOpen = await captureEditorState({
    uri: cleanBeforeOpen.uri,
    line: 1,
    column: 1,
    version: cleanBeforeOpen.version,
    dirty: false,
  });
  expectNoSourceWritesSince(cleanWritesBeforeOpen);
  await expectVisibleNavigation(cleanAfterOpen, 1);
  expect(cleanAfterOpen.uri).toBe(cleanBeforeOpen.uri);
  expect(cleanAfterOpen.version).toBe(cleanBeforeOpen.version);
  expect(cleanAfterOpen.dirty).toBe(false);
  expect(cleanAfterOpen.line).toBe(1);
  expect(cleanAfterOpen.column).toBe(1);
  await expect(page.getByRole("tab").filter({ hasText: "start.prg" })).toHaveCount(1);
  await expect.poll(() => readBacking(VISUAL_EVENTS_PROOF_PATH)).toEqual(initialBacking);
  await command("Redo");
  await expect(text).toContainText("tkr-redo-probe");
  const redone = await captureEditorState({ uri: cleanDocumentUri, dirty: true });
  expect(redone.uri).toBe(cleanDocumentUri);
  expect(redone.dirty).toBe(true);
  await command("Undo");
  await expect(text).not.toContainText("tkr-redo-probe");
  await expect.poll(() => readBacking(VISUAL_EVENTS_PROOF_PATH)).toEqual(initialBacking);

  await pane.getByRole("button", { name: "Add Show message", exact: true }).click();
  const message = pane.getByRole("textbox", { name: "Message" });
  await expect(message).toHaveValue("Welcome to the village.");
  await message.fill("Native tracer event");
  await message.press("Enter");
  await expect(pane.getByRole("textbox", { name: "Message" })).toHaveValue("Native tracer event");


  // The opaque block's command must focus the native text editor for this exact URI, not a copy or new document.
  await text.click();
  await page.keyboard.press(bottom);
  const dirtyBeforeOpen = await captureEditorState(
    { uri: cleanDocumentUri, dirty: true },
    (state) => state.line === state.lineCount && state.column === 1,
  );
  expect(dirtyBeforeOpen.uri).toBe(cleanDocumentUri);
  expect(dirtyBeforeOpen.line).toBe(dirtyBeforeOpen.lineCount);
  expect(dirtyBeforeOpen.column).toBe(1);
  expect(dirtyBeforeOpen.version).not.toBe(cleanBeforeOpen.version);
  expect(dirtyBeforeOpen.dirty).toBe(true);
  expect(await readBacking(VISUAL_EVENTS_PROOF_PATH)).toEqual(initialBacking);
  const dirtyWritesBeforeOpen = sourceWriteEvents();
  await pane.locator("fieldset").filter({ hasText: "native visual event proof // handwritten" })
    .getByRole("button", { name: "Open in editor", exact: true }).click();
  const dirtyAfterOpen = await captureEditorState({
    uri: dirtyBeforeOpen.uri,
    line: 1,
    column: 1,
    version: dirtyBeforeOpen.version,
    dirty: true,
  });
  expectNoSourceWritesSince(dirtyWritesBeforeOpen);
  await expectVisibleNavigation(dirtyAfterOpen, 1);
  await expect(text).toContainText("handwritten opaque line");
  await expect(text).toContainText("Native tracer event");

  expect(dirtyAfterOpen.uri).toBe(dirtyBeforeOpen.uri);
  expect(dirtyAfterOpen.version).toBe(dirtyBeforeOpen.version);
  expect(dirtyAfterOpen.dirty).toBe(true);
  expect(dirtyAfterOpen.line).toBe(1);
  expect(dirtyAfterOpen.column).toBe(1);
  await text.click();
  await page.keyboard.press(bottom);
  await page.keyboard.insertText("// dirty redo probe\n");
  await expect(text).toContainText("dirty redo probe");
  const dirtyRedoCreated = await captureEditorState(
    { uri: cleanDocumentUri, dirty: true },
    (state) => state.line === state.lineCount && state.column === 1,
  );
  await page.keyboard.press(undoShortcut);
  await expect(text).not.toContainText("dirty redo probe");
  const dirtyRedoBaseline = await captureEditorState(
    { uri: cleanDocumentUri, dirty: true },
    (state) => state.line === state.lineCount && state.column === 1,
  );
  expect(dirtyRedoBaseline.version).not.toBe(dirtyRedoCreated.version);
  const redoProbeWrites = sourceWriteEvents();
  await pane.locator("fieldset").filter({ hasText: "native visual event proof // handwritten" })
    .getByRole("button", { name: "Open in editor", exact: true }).click();
  const dirtyAfterRedoProbeOpen = await captureEditorState({
    uri: cleanDocumentUri,
    line: 1,
    column: 1,
    version: dirtyRedoBaseline.version,
    dirty: true,
  });
  expectNoSourceWritesSince(redoProbeWrites);
  await expectVisibleNavigation(dirtyAfterRedoProbeOpen, 1);
  await page.keyboard.press(redoShortcut);
  await expect(text).toContainText("dirty redo probe");
  await page.keyboard.press(undoShortcut);
  await expect(text).not.toContainText("dirty redo probe");
  await expect.poll(() => readBacking(VISUAL_EVENTS_PROOF_PATH)).toEqual(initialBacking);
  await command("Undo");
  await expect(message).toHaveValue("Welcome to the village.");
  await command("Undo");
  await expect(message).toHaveCount(0);
  await command("Redo");
  await expect(message).toHaveValue("Welcome to the village.");
  await command("Redo");
  await expect(message).toHaveValue("Native tracer event");
  await expect(page.getByRole("tab").filter({ hasText: "start.prg" })).toHaveCount(1);

  const problems = programEditor.locator(".squiggly-error, .squiggly-warning");
  await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
  await page.keyboard.type("@");
  await expect(problems.first()).toBeVisible();
  await command("Undo");
  await expect(problems).toHaveCount(0);
  await expect(message).toHaveValue("Native tracer event");

  // A valid edit made in the native text editor must reach the live card, not only a reopened pane.
  await page.keyboard.press(top);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.insertText(" via text");
  await expect(text).toContainText('mwin("Native tracer event via text")');
  await expect(pane.getByRole("textbox", { name: "Message" })).toHaveValue("Native tracer event via text");
  await expect(pane.getByRole("textbox", { name: "Message" })).toHaveCount(1);
  await page.keyboard.press(bottom);
  await page.keyboard.insertText("// tail opaque block\n");
  await expect(text).toContainText("tail opaque block");
  await expect(pane.getByText("tail opaque block", { exact: false })).toBeVisible();
  await expect(problems).toHaveCount(0);

  // Open in editor must place the native selection at the exact start of the chosen opaque block (not merely focus the tab).
  const openButtons = pane.getByRole("button", { name: "Open in editor", exact: true });
  await expect(openButtons).toHaveCount(2);
  await expect(cursorAt(7, 1)).toBeVisible();
  const dirtyBeforeRepeatedOpen = await captureEditorState({
    uri: cleanDocumentUri,
    line: 7,
    column: 1,
    dirty: true,
  });
  expect(dirtyBeforeRepeatedOpen.uri).toBe(cleanDocumentUri);
  expect(dirtyBeforeRepeatedOpen.dirty).toBe(true);
  expect(dirtyBeforeRepeatedOpen.version).not.toBeNull();
  const dirtyVersion = dirtyBeforeRepeatedOpen.version;
  const repeatedOpenWrites = sourceWriteEvents();
  await openButtons.first().click();
  const dirtyAfterRepeatedOpen = await captureEditorState({
    uri: dirtyBeforeRepeatedOpen.uri,
    line: 1,
    column: 1,
    version: dirtyVersion,
    dirty: true,
  });
  expectNoSourceWritesSince(repeatedOpenWrites);
  await expectVisibleNavigation(dirtyAfterRepeatedOpen, 1);
  expect(dirtyAfterRepeatedOpen.uri).toBe(dirtyBeforeRepeatedOpen.uri);
  expect(dirtyAfterRepeatedOpen.version).toBe(dirtyVersion);
  expect(dirtyAfterRepeatedOpen.dirty).toBe(true);
  expect(dirtyAfterRepeatedOpen.line).toBe(1);
  expect(dirtyAfterRepeatedOpen.column).toBe(1);

  // Tail navigation must preserve Redo on this already-dirty document too.
  await sourceTab.click();
  await text.click();
  await page.keyboard.press(bottom);
  await page.keyboard.insertText("// tail redo probe\n");
  await expect(text).toContainText("tail redo probe");
  const tailRedoCreated = await captureEditorState(
    { uri: cleanDocumentUri, dirty: true },
    (state) => state.line === state.lineCount && state.column === 1,
  );
  await page.keyboard.press(undoShortcut);
  await expect(text).not.toContainText("tail redo probe");
  const tailRedoBaseline = await captureEditorState(
    { uri: cleanDocumentUri, dirty: true },
    (state) => state.line === state.lineCount && state.column === 1,
  );
  expect(tailRedoBaseline.version).not.toBe(tailRedoCreated.version);
  const tailOpenWrites = sourceWriteEvents();
  const tailOpaque = pane.locator("fieldset").filter({ hasText: "tail opaque block" });
  await tailOpaque.getByRole("button", { name: "Open in editor", exact: true }).click();
  const dirtyAfterTailOpen = await captureEditorState({
    uri: cleanDocumentUri,
    line: 6,
    column: 1,
    version: tailRedoBaseline.version,
    dirty: true,
  });
  expectNoSourceWritesSince(tailOpenWrites);
  await expectVisibleNavigation(dirtyAfterTailOpen, 6);
  expect(dirtyAfterTailOpen.uri).toBe(cleanDocumentUri);
  expect(dirtyAfterTailOpen.version).toBe(tailRedoBaseline.version);
  expect(dirtyAfterTailOpen.dirty).toBe(true);
  expect(dirtyAfterTailOpen.line).toBe(6);
  expect(dirtyAfterTailOpen.column).toBe(1);
  await page.keyboard.press(redoShortcut);
  await expect(text).toContainText("tail redo probe");
  await page.keyboard.press(undoShortcut);
  await expect(text).not.toContainText("tail redo probe");
  await expect.poll(() => readBacking(VISUAL_EVENTS_PROOF_PATH)).toEqual(initialBacking);
  await expect(text).toContainText('mwin("Native tracer event via text")');
  await expect(page.getByRole("tab").filter({ hasText: "start.prg" })).toHaveCount(1);

  await command("File: Save");
  const expected = "// native visual event proof\r\n// handwritten opaque line\r\nmwin(\"Native tracer event via text\")\r\nwait()\r\nmwincls()\r\n// tail opaque block\r\n";
  await expect.poll(() => readBacking(VISUAL_EVENTS_PROOF_PATH)).toEqual(new TextEncoder().encode(expected));
  const visualTab = page.getByRole("tab", { name: /^Visual events/ });
  await visualTab.hover();
  await visualTab.getByRole("button", { name: /^Close/ }).click();
  await expect(visualTab).toHaveCount(0);
  await expect.poll(() => pane.isDetached()).toBe(true);
  await sourceTab.hover();
  await sourceTab.getByRole("button", { name: /^Close/ }).click();
  await expect(sourceTab).toHaveCount(0);
  await openNativeQuickOpenFile(page, expect, VISUAL_EVENTS_PROOF_PATH);
  const reopenedSourceTab = page.getByRole("tab").filter({ hasText: "start.prg" });
  await expect(reopenedSourceTab).toHaveCount(1);
  await expect(reopenedSourceTab).toBeVisible();
  const reopenedProgramEditor = page.locator(".monaco-workbench .monaco-editor:visible").last();
  await expect(reopenedProgramEditor.locator(".view-lines")).toContainText("handwritten opaque line");
  await expect(reopenedProgramEditor.locator(".view-lines")).toContainText('mwin("Native tracer event via text")');
  await command("RPG Toolkit: Show Visual events");
  const reopenedPane = await paneFrame(page, expect);
  await expect(reopenedPane.getByRole("textbox", { name: "Message" })).toHaveValue("Native tracer event via text");
  await expect(reopenedPane.getByText("handwritten opaque line", { exact: false })).toBeVisible();
  await expect.poll(() => readBacking(VISUAL_EVENTS_PROOF_PATH)).toEqual(new TextEncoder().encode(expected));
  const program = await runStructuredAuthoring(page, expect, command, reopenedPane, readBacking);
  await command("Test: Run Example Program");
  const player = await playerFrame(page, expect);
  const drawn = async () => await player.evaluate(() => {
    const session = Reflect.get(window, "__session") as { engine: { drawList(): { commands: Array<{ kind: string; text?: string; x?: number; y?: number }> } } } | undefined;
    return session?.engine.drawList().commands.filter((item) => item.kind === "text").map((item) => ({ text: item.text ?? "", x: item.x, y: item.y })) ?? [];
  });
  const output = async () => (await drawn()).map((item) => item.text).join(" ");
  await expect.poll(output, { timeout: 30_000 }).toContain("Native tracer event");
  // The saved program draws where its cards say: font size 16 makes cell (2, 2) the pixel origin (16, 16).
  expect(await drawn()).toEqual(expect.arrayContaining([expect.objectContaining({ text: "Native canvas", x: 16, y: 16 })]));
  const saved = new TextDecoder().decode(await readBacking(VISUAL_EVENTS_PROOF_PATH));
  expect(saved.replaceAll("\r\n", "\n").trimEnd()).toBe(program);
  expect(/(^|[^\r])\n/.test(saved)).toBe(false);
  await player.locator("#screen").press("Enter");
  await expect.poll(output, { timeout: 30_000 }).not.toContain("Native tracer event");
}

/** Structured authoring in the native document: every category, pointer/keyboard/numeric placement, ordering, undo and save. */
async function runStructuredAuthoring(
  page: Page,
  expect: Expect,
  command: (title: string) => Promise<void>,
  pane: Frame,
  readBacking: (path: string) => Promise<Uint8Array>,
): Promise<string> {
  const sourceEditor = page.locator(".monaco-workbench .monaco-editor:visible").last();
  const lines = sourceEditor.locator(".view-lines");
  const card = (name: string) => pane.getByRole("group", { name, exact: true });
  let cardsBeforeMessage = 0;
  const add = async (category: string, template: string): Promise<void> => {
    await pane.getByLabel("Category", { exact: true }).selectOption(category);
    await pane.getByLabel("Command", { exact: true }).selectOption(template);
    await pane.getByLabel("Insert", { exact: true }).selectOption({ index: cardsBeforeMessage + 1 });
    await pane.getByRole("button", { name: "Add command", exact: true }).click();
    cardsBeforeMessage += 1;
  };
  const bodyText = async (): Promise<string> => (await sourceEditor.evaluate((node) => [...node.querySelectorAll<HTMLElement>(".view-lines .view-line")]
    .sort((left, right) => parseFloat(left.style.top) - parseFloat(right.style.top)).map((line) => line.innerText.replace(/\u00a0/g, " ")).join("\n"))).trimEnd();
  const text = bodyText;

  await add("Text", "font-size");
  await add("Text", "text");
  await card("Draw text").getByRole("textbox", { name: "Text", exact: true }).fill("Native canvas");
  await card("Draw text").getByRole("button", { name: "Apply Draw text" }).click();
  await expect(lines).toContainText('text(1, 1, "Native canvas")');

  // Pointer placement over the webview: whole cells, one card edit.
  const canvas = pane.getByRole("group", { name: /^Layout canvas/ });
  const item = canvas.getByRole("button", { name: /^Draw text "Native canvas"/ });
  await item.scrollIntoViewIfNeeded();
  const surface = (await canvas.boundingBox())!;
  const start = (await item.boundingBox())!;
  const cell = (16 / 640) * surface.width;
  await page.mouse.move(start.x + 2, start.y + 2);
  await page.mouse.down();
  await page.mouse.move(start.x + 2 + cell * 1.5, start.y + 2 + cell, { steps: 4 });
  await page.mouse.move(start.x + 2 + cell * 3, start.y + 2 + cell * 2, { steps: 4 });
  await page.mouse.up();
  await expect(lines).toContainText('text(4, 3, "Native canvas")');
  await item.focus();
  await page.keyboard.press("ArrowRight");
  await expect(lines).toContainText('text(5, 3, "Native canvas")');
  await page.keyboard.press("Shift+ArrowDown");
  await expect(lines).toContainText('text(5, 13, "Native canvas")');
  await pane.getByLabel("Placed X").fill("0");
  await pane.getByRole("button", { name: "Apply placement" }).click();
  await expect(pane.getByRole("alert")).toContainText(/X must be at least 1/);
  await expect(lines).toContainText('text(5, 13, "Native canvas")');
  await pane.getByLabel("Placed X").fill("2");
  await pane.getByLabel("Placed Y").fill("2");
  await pane.getByRole("button", { name: "Apply placement" }).click();
  await expect(lines).toContainText('text(2, 2, "Native canvas")');

  // One native undo step per card edit, from the same text document.
  const handwrittenRegion = pane.locator("fieldset").filter({ hasText: "handwritten opaque line" });
  await expect(handwrittenRegion).toHaveCount(1);
  await handwrittenRegion.getByRole("button", { name: "Open in editor", exact: true }).click();
  await expect.poll(() => sourceEditor.evaluate((node) => node.contains(node.ownerDocument.activeElement))).toBe(true);
  await command("Undo");
  await expect(lines).toContainText('text(5, 13, "Native canvas")');
  await command("Redo");
  await expect(lines).toContainText('text(2, 2, "Native canvas")');

  for (const [category, template, legend] of [
    ["Display", "bitmap", "Draw bitmap"], ["Player", "player-stance", "Play player stance"], ["Fight", "fight", "Start a skill fight"],
    ["Control", "condition", "If condition"], ["Items", "give-item", "Give item"], ["Variables", "set-variable", "Set variable"],
    ["Input", "delay", "Delay"], ["Info", "get-gold", "Read gold"],
  ] as const) {
    await add(category, template);
    await expect(card(legend)).toBeVisible();
    await expect(card(legend).getByLabel("Generated code")).not.toBeEmpty();
  }
  // The typed asset input asks the extension host for the project's matching files and stores the folder-relative link.
  await card("Draw bitmap").getByRole("button", { name: "Choose bitmap file" }).click();
  const widget = page.locator(".quick-input-widget");
  await widget.getByRole("option", { name: /window\.png/ }).first().click();
  await expect(widget).toBeHidden();
  await card("Draw bitmap").getByRole("button", { name: "Apply Draw bitmap" }).click();
  await expect(lines).toContainText('bitmap("window.png")');
  for (const legend of ["Draw bitmap", "Play player stance", "Start a skill fight", "Give item"]) {
    await card(legend).getByRole("button", { name: `Remove ${legend}` }).click();
    await expect(card(legend)).toHaveCount(0);
  }
  await card("Set variable").getByRole("spinbutton", { name: "Number" }).fill("25");
  await card("Set variable").getByRole("button", { name: "Apply Set variable" }).click();
  await card("Delay").getByRole("spinbutton", { name: "Seconds" }).fill("0");
  await card("Delay").getByRole("button", { name: "Apply Delay" }).click();
  await pane.getByRole("button", { name: "Move Read gold up" }).click();
  const program = '// native visual event proof\n// handwritten opaque line\nfontsize(16)\ntext(2, 2, "Native canvas")\nif (gold > 10) {\n}\ngold = 25\ngetgp(gold)\ndelay(0)\nmwin("Native tracer event via text")\nwait()\nmwincls()\n// tail opaque block';
  await expect.poll(text).toBe(program);
  // Save from the focused text editor itself, as a person does; the palette command would act on the webview.
  await handwrittenRegion.getByRole("button", { name: "Open in editor", exact: true }).click();
  await expect.poll(() => sourceEditor.evaluate((node) => node.contains(node.ownerDocument.activeElement))).toBe(true);
  await page.keyboard.press("ControlOrMeta+S");
  await expect.poll(async () => new TextDecoder().decode(await readBacking(VISUAL_EVENTS_PROOF_PATH)), { timeout: 20_000 }).toBe(`${program.replaceAll("\n", "\r\n")}\r\n`);
  await expect(handwrittenRegion).toContainText("handwritten opaque line");
  return program;
}

async function paneFrame(page: Page, expect: Expect): Promise<Frame> {
  let result: Frame | undefined;
  await expect.poll(async () => {
    for (const frame of page.frames()) {
      if (await frame.getByRole("region", { name: "Visual events", exact: true }).isVisible().catch(() => false)) {
        result = frame;
        return true;
      }
    }
    return false;
  }, { timeout: 20_000 }).toBe(true);
  if (result === undefined) throw new Error("VS Code did not render the Visual events pane");
  return result;
}

async function playerFrame(page: Page, expect: Expect): Promise<Frame> {
  let result: Frame | undefined;
  await expect.poll(async () => {
    for (const frame of page.frames()) {
      if (await frame.locator("#screen").count().catch(() => 0) > 0) {
        result = frame;
        return true;
      }
    }
    return false;
  }, { timeout: 30_000 }).toBe(true);
  if (result === undefined) throw new Error("The native Test Program command did not open its player frame");
  return result;
}
