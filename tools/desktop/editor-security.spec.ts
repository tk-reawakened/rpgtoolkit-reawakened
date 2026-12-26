// The real editor application, attacked. Every assertion below is a boundary decision from `src/security.ts` observed in
// the running window: a page with no Node, a served policy that refuses remote code, no foreign navigation or new window,
// no permission beyond the clipboard, and no file request outside the one bound project.

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { newProjectMainFile, writeMainFile } from "@tk-reawakened/core";
import { finishEditor, launchEditor } from "./editor-app.ts";

const ABOUT_LINK_COMMAND_IDS = {
  license: "help.about.openProjectLicense",
  notices: "help.about.openThirdPartyNotices",
  codicons: "help.about.openCodicons",
  creativeCommons: "help.about.openCreativeCommonsLicense",
} as const;
const ABOUT_LINKS = {
  license: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/LICENSE",
  notices: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/THIRD_PARTY_NOTICES",
  codicons: "https://github.com/microsoft/vscode-codicons",
  creativeCommons: "https://creativecommons.org/licenses/by/4.0/",
} as const;

type BridgeResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: { readonly code: string } };

interface DesktopBridge {
  aboutVersion(): Promise<BridgeResult<string>>;
  openAboutLink(url: string): Promise<BridgeResult<void>>;
  initialProject(): Promise<{ readonly ok: boolean; readonly value?: { readonly candidateId: string; readonly project: { readonly id: string } }; readonly error?: { readonly code: string } } | null>;
  discardProjectEntry(request: { readonly candidateId: string }): Promise<{ readonly ok: boolean }>;
  recentProjects(): Promise<{ readonly ok: boolean; readonly value?: readonly { readonly project: { readonly id: string; readonly name: string }; readonly label: string }[]; readonly error?: { readonly code: string } }>;
  reopenProject(request: { readonly projectId: string }): Promise<{ readonly ok: boolean; readonly error?: { readonly code: string } }>;
  fs(request: unknown): Promise<{ readonly ok: boolean; readonly value?: unknown; readonly error?: { readonly code: string } }>;
}

test.describe("the desktop editor's process boundary", () => {
  test.describe.configure({ mode: "serial" });

  let app: ElectronApplication;
  let page: Page;
  let base = "";
  let project = "";
  let projectId = "";
  const problems: string[] = [];

  async function clickNativeMenuItem(id: string): Promise<void> {
    await expect.poll(() => app.evaluate(({ Menu }, itemId) => (
      Menu.getApplicationMenu()?.getMenuItemById(itemId)?.id ?? null
    ), id)).toBe(id);
    await app.evaluate(({ BrowserWindow, Menu }, itemId) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById(itemId);
      const window = BrowserWindow.getFocusedWindow();
      if (item?.click === undefined || window === null) throw new Error(`The native About menu item ${itemId} is not installed`);
      item.click(item, window, { preventDefault() {} });
    }, id);
  }

  async function expectProjectCommandsPublished(): Promise<void> {
    await expect.poll(() => app.evaluate(({ Menu }) => ({
      save: Menu.getApplicationMenu()?.getMenuItemById("tkr:command:file.save")?.id ?? null,
      about: Menu.getApplicationMenu()?.getMenuItemById("tkr:command:help.about")?.id ?? null,
    }))).toEqual({
      save: "tkr:command:file.save",
      about: "tkr:command:help.about",
    });
  }

  test.beforeAll(async () => {
    base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-security-")));
    project = join(base, "project");
    const outside = join(base, "outside");
    mkdirSync(join(project, "Main"), { recursive: true });
    mkdirSync(outside);
    const main = writeMainFile(newProjectMainFile());
    if (!main.ok) throw new Error("the security fixture main file did not serialize");
    writeFileSync(join(project, "Main", "game.gam"), main.value);
    writeFileSync(join(project, "notes.txt"), "inside");
    writeFileSync(join(outside, "secret.txt"), "outside");
    // A folder link from inside the project to the folder beside it: the case a file operation must never follow.
    symlinkSync(outside, join(project, "escape"), process.platform === "win32" ? "junction" : "dir");
    ({ app, page } = await launchEditor(null, join(base, "user-data")));
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") problems.push(message.text()); });
    await expect(page.locator("#open-project")).toBeVisible();
    await expect(page.getByRole("button", { name: "Show notifications" })).toBeVisible();
  });

  test.afterAll(async () => {
    await finishEditor(app, base);
  });

  test("Help > About is available before a project opens", async () => {
    const initial = await page.evaluate(async () => {
      const globals = globalThis as unknown as { readonly tkrEditor: DesktopBridge };
      return globals.tkrEditor.initialProject();
    });
    expect(initial).toBeNull();

    const helpAboutId = "tkr:command:help.about";
    await clickNativeMenuItem(helpAboutId);
    const aboutDialog = () => page.getByRole("dialog", { name: "About TK Reawakened" });
    await expect(aboutDialog()).toBeVisible();
    await aboutDialog().getByRole("button", { name: "Close" }).click();

    if (process.platform === "darwin") {
      await clickNativeMenuItem("tkr:app:about");
      await expect(aboutDialog()).toBeVisible();
      await aboutDialog().getByRole("button", { name: "Close" }).click();
    }

    await app.evaluate(({ dialog }, folder: string) => {
      const state = globalThis as typeof globalThis & {
        tkrOriginalShowOpenDialog?: typeof dialog.showOpenDialog;
      };
      state.tkrOriginalShowOpenDialog = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder], bookmarks: [] });
    }, project);
    try {
      await page.locator("#open-project").click();
      await expect(page.getByLabel("Game title")).toBeVisible();
    } finally {
      await app.evaluate(({ dialog }) => {
        const state = globalThis as typeof globalThis & {
          tkrOriginalShowOpenDialog?: typeof dialog.showOpenDialog;
        };
        if (state.tkrOriginalShowOpenDialog !== undefined) dialog.showOpenDialog = state.tkrOriginalShowOpenDialog;
        delete state.tkrOriginalShowOpenDialog;
      });
    }
    // The open project's own stable ID, asked of the main process, not read back out of the recent list. Activation
    // records the project before the workbench can show, so the list holds it now or never will (#5263).
    const opened = await page.evaluate(async () => {
      const globals = globalThis as unknown as { readonly tkrEditor: DesktopBridge };
      const current = await globals.tkrEditor.initialProject();
      if (current?.value === undefined) return null;
      await globals.tkrEditor.discardProjectEntry({ candidateId: current.value.candidateId });
      const recent = await globals.tkrEditor.recentProjects();
      return { id: current.value.project.id, recent: recent.value?.map(({ project: listed }) => listed.id) ?? recent.error };
    });
    projectId = opened?.id ?? "";
    expect(projectId).not.toBe("");
    expect(opened?.recent, "the opened project is in the recent list").toEqual([projectId]);
    await expect.poll(() => app.evaluate(({ Menu }) => ({
      workbenchCommand: Menu.getApplicationMenu()?.getMenuItemById("tkr:command:file.save")?.id ?? null,
      sharedAbout: Menu.getApplicationMenu()?.getMenuItemById("tkr:command:help.about")?.id ?? null,
    }))).toEqual({
      workbenchCommand: "tkr:command:file.save",
      sharedAbout: "tkr:command:help.about",
    });
    await clickNativeMenuItem(helpAboutId);
    const workbenchAboutDialog = page.getByRole("dialog", { name: "About TK Reawakened" });
    await expect(workbenchAboutDialog).toBeVisible();
    await workbenchAboutDialog.getByRole("button", { name: "Close" }).click();
  });

  test("the editor page runs with no Node access and only the named bridge calls", async () => {
    expect(projectId).not.toBe("");
    const shape = await page.evaluate(() => {
      const globals = globalThis as unknown as Record<string, unknown>;
      const exposed = globals.tkrEditor;
      return {
        require: typeof globals.require,
        process: typeof globals.process,
        module: typeof globals.module,
        buffer: typeof globals.Buffer,
        bridge: typeof exposed === "object" && exposed !== null ? Object.keys(exposed).sort() : [],
        origin: location.origin,
      };
    });
    expect(shape).toEqual({
      require: "undefined",
      process: "undefined",
      module: "undefined",
      buffer: "undefined",
      bridge: [
        "aboutVersion", "activateProject", "associationGuidance", "discardProjectEntry", "fs",
        "initialProject", "onFileChange", "onProjectEntryNotice", "openAboutLink", "openProject",
        "pickSavePath", "recentProjects", "reopenProject", "unwatch", "verifyProjectEntry", "watch",
        "windowsPathSemantics",
      ],
      origin: "app://editor",
    });
    const recent = await page.evaluate(async () => {
      const globals = globalThis as unknown as { readonly tkrEditor: DesktopBridge };
      const result = await globals.tkrEditor.recentProjects();
      return result.ok ? result.value : null;
    });
    expect(recent).toEqual([expect.objectContaining({
      project: expect.objectContaining({ id: projectId }),
      label: expect.any(String),
    })]);
    expect(Object.keys(recent![0]!).sort()).toEqual(["label", "project"]);
    expect(Object.keys(recent![0]!.project).sort()).toEqual(["id", "name"]);
    expect(JSON.stringify(recent)).not.toContain(project);
    const unknownRecent = await page.evaluate(async () => {
      const globals = globalThis as unknown as { readonly tkrEditor: DesktopBridge };
      return globals.tkrEditor.reopenProject({ projectId: "desktop:unknown" });
    });
    expect(unknownRecent).toMatchObject({ ok: false, error: { code: "unavailable" } });
    // The shared workbench still boots under the policy: a broken CSP shows up here as a refused stylesheet or script.
    expect(await page.locator("#host-status").textContent()).not.toBe("");
    expect(problems).toEqual([]);
  });

  test("the document is served with the strict policy as a header", async () => {
    const seen: { readonly url: string; readonly headers: Readonly<Record<string, string>> }[] = [];
    const record = (response: { url(): string; headers(): Record<string, string> }): void => {
      seen.push({ url: response.url(), headers: response.headers() });
    };
    page.on("response", record);
    await page.reload();
    page.off("response", record);

    const document = seen.find((response) => response.url === "app://editor/index.html");
    expect(document).toBeDefined();
    const policy = document?.headers["content-security-policy"] ?? "";
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("worker-src 'self'");
    expect(policy).toContain("font-src 'self'");
    expect(policy).toContain("style-src 'self' 'unsafe-inline'");
    expect(policy).toContain("frame-src app://player/index.html");
    expect(policy).not.toContain("unsafe-eval");
    expect(document?.headers["x-content-type-options"]).toBe("nosniff");
    expect(document?.headers["referrer-policy"]).toBe("no-referrer");
  });

  test("navigation, redirects and new windows stay on the editor document", async () => {
    const aboutMenuItemId = process.platform === "darwin" ? "tkr:app:about" : "tkr:command:help.about";
    await expectProjectCommandsPublished();
    await expect.poll(() => app.evaluate(({ Menu }, id) => (
      Menu.getApplicationMenu()?.getMenuItemById(id)?.id ?? null
    ), aboutMenuItemId)).toBe(aboutMenuItemId);
    const windows = app.windows().length;
    const opened = await page.evaluate(() => window.open("https://example.com/") === null);
    expect(opened).toBe(true);
    expect(app.windows()).toHaveLength(windows);

    // Neither an external URL nor an `app://` path other than the document may replace it; the refusal is an event that
    // must not arrive rather than a sleep.
    for (const target of ["https://example.com/", "app://editor/%2e%2e/%2e%2e/package.json", "app://editor/renderer.js"]) {
      const navigated = page.waitForEvent("framenavigated", { timeout: 1_000 }).then(() => true, () => false);
      await page.evaluate((url) => { window.location.href = url; }, target);
      expect(await navigated, target).toBe(false);
      expect(page.url()).toBe("app://editor/index.html");
      await expectProjectCommandsPublished();
      await expect.poll(() => app.evaluate(({ Menu }, id) => (
        Menu.getApplicationMenu()?.getMenuItemById(id)?.id ?? null
      ), aboutMenuItemId)).toBe(aboutMenuItemId);
    }

    // Only the exact player document may be framed. The trailing slash aliases its index page but is not the admitted URL.
    const messages: string[] = [];
    const collect = (message: { text(): string }): void => { messages.push(message.text()); };
    page.on("console", collect);
    await page.evaluate(() => {
      const frame = document.createElement("iframe");
      frame.id = "boundary-probe";
      frame.src = "app://editor/index.html";
      document.body.append(frame);
    });
    await expect.poll(() => messages.some((message) => /frame-src|Refused to frame/i.test(message)), { timeout: 2_000 }).toBe(true);
    expect(page.frames().filter((frame) => frame.url() === "app://editor/index.html")).toHaveLength(1);

    const blockedMessages = messages.length;
    await page.evaluate(() => {
      const frame = document.createElement("iframe");
      frame.id = "wrong-player-document";
      frame.src = "app://player/";
      document.body.append(frame);
    });
    await expect.poll(() => messages, { timeout: 2_000 }).toContainEqual(expect.stringContaining("frame-src app://player/index.html"));
    expect(page.frames().filter((frame) => frame.url().startsWith("app://player/"))).toHaveLength(0);
    page.off("console", collect);
    await page.evaluate(() => document.getElementById("boundary-probe")?.remove());
  });

  test("remote fetches and service workers are refused", async () => {
    const result = await page.evaluate(async () => {
      let remote = "allowed";
      try {
        await fetch("https://example.com/");
      } catch {
        remote = "refused";
      }
      // A scheme that cannot host a worker refuses either the registration or the query; both are refusals, a resolved
      // registration is the failure this test exists to catch.
      let worker = "registered";
      if (navigator.serviceWorker === undefined) {
        worker = "unavailable";
      } else {
        try {
          await navigator.serviceWorker.register("app://editor/sw.js");
        } catch (error) {
          worker = `refused:${error instanceof Error ? error.name : String(error)}`;
        }
      }
      let registrations: number | string = 0;
      if (navigator.serviceWorker !== undefined) {
        try {
          registrations = (await navigator.serviceWorker.getRegistrations()).length;
        } catch {
          registrations = "unavailable";
        }
      }
      return { remote, worker, registrations };
    });
    expect(result.remote).toBe("refused");
    expect(result.worker).toMatch(/^refused:/);
    // On this scheme the worker container itself is not usable; either way no registration exists.
    expect([0, "unavailable"]).toContain(result.registrations);
  });

  test("permission requests beyond the clipboard are denied", async () => {
    const geolocation = await page.evaluate(async () => {
      return new Promise<string>((done) => {
        navigator.geolocation.getCurrentPosition(
          () => done("granted"),
          (error) => done(String(error.code)),
          { timeout: 2_000 },
        );
      });
    });
    expect(geolocation).toBe("1"); // PERMISSION_DENIED
    expect(await page.evaluate(async () => { await navigator.clipboard.writeText("tkr"); return navigator.clipboard.readText(); })).toBe("tkr");
  });

  test("the bridge accepts the bound project and refuses malformed or foreign requests", async () => {
    const results = await page.evaluate(async (id) => {
      // The preload's page-facing surface; the boundary is the subject of this test, not the cast.
      const globals = globalThis as unknown as { readonly tkrEditor: DesktopBridge };
      const client = globals.tkrEditor;
      const code = async (request: unknown): Promise<string> => {
        const result = await client.fs(request);
        return result.ok ? "ok" : result.error?.code ?? "missing-code";
      };
      return {
        list: await code({ op: "list", projectId: id, path: "" }),
        unknownOp: await code({ op: "exec", projectId: id, path: "" }),
        wrongType: await code({ op: "read", projectId: id, path: 5 }),
        missingField: await code({ op: "read", projectId: id }),
        extraField: await code({ op: "read", projectId: id, path: "notes.txt", extra: true }),
        foreign: await code({ op: "read", projectId: "desktop:other", path: "notes.txt" }),
        traversal: await code({ op: "read", projectId: id, path: "../outside/secret.txt" }),
        absolute: await code({ op: "read", projectId: id, path: "/etc/passwd" }),
        backslash: await code({ op: "read", projectId: id, path: "Main\\game.gam" }),
        nul: await code({ op: "read", projectId: id, path: "notes\0.txt" }),
        longPath: await code({ op: "read", projectId: id, path: "a".repeat(5_000) }),
        boundedNegative: await code({ op: "readBounded", projectId: id, path: "notes.txt", maxBytes: -1 }),
        boundedFraction: await code({ op: "readBounded", projectId: id, path: "notes.txt", maxBytes: 1.5 }),
        renameEscape: await code({ op: "rename", projectId: id, path: "notes.txt", to: "../escape.txt" }),
        nullRequest: await code(null),
      };
    }, projectId);

    expect(results).toEqual({
      list: "ok",
      unknownOp: "invalid-request",
      wrongType: "invalid-request",
      missingField: "invalid-request",
      extraField: "invalid-request",
      foreign: "unavailable",
      traversal: "invalid-path",
      absolute: "invalid-path",
      backslash: "invalid-path",
      nul: "invalid-path",
      longPath: "invalid-path",
      boundedNegative: "invalid-request",
      boundedFraction: "invalid-request",
      renameEscape: "invalid-path",
      nullRequest: "invalid-request",
    });
  });

  test("a link inside the project cannot lead out of it", async () => {
    const result = await page.evaluate(async (id) => {
      // The preload's page-facing surface; the boundary is the subject of this test, not the cast.
      const globals = globalThis as unknown as { readonly tkrEditor: DesktopBridge };
      const client = globals.tkrEditor;
      const read = await client.fs({ op: "read", projectId: id, path: "escape/secret.txt" });
      const stat = await client.fs({ op: "stat", projectId: id, path: "escape" });
      const kind = stat.ok && typeof stat.value === "object" && stat.value !== null && "kind" in stat.value
        ? String(stat.value.kind)
        : "missing";
      return {
        read: read.ok ? "read" : read.error?.code,
        kind,
      };
    }, projectId);
    expect(result.read).toBe("permission-denied");
    expect(result.kind).toBe("link");
  });

  test("Help > About opens the desktop dialog and delegates only approved external links", async ({}, testInfo) => {
    const problemCount = problems.length;
    // The preceding navigation test deliberately attempts forbidden navigations; reload the admitted document to
    // clear any browser-level pending navigation before testing the native menu dispatch.
    await page.reload();
    // A project-only command proves this is the reloaded workbench menu, not merely the static About item.
    await expectProjectCommandsPublished();
    const menuItemId = process.platform === "darwin" ? "tkr:app:about" : "tkr:command:help.about";
    await clickNativeMenuItem(menuItemId);

    const dialog = page.getByRole("dialog", { name: "About TK Reawakened" });
    await expect(dialog).toBeVisible();
    const version = await page.evaluate(async () => {
      const globals = globalThis as unknown as { readonly tkrEditor: DesktopBridge };
      const result = await globals.tkrEditor.aboutVersion();
      return result.ok ? result.value : null;
    });
    const hasVersion = version !== null && version !== "" && version !== "0.0.0";
    await expect(dialog.locator(".tkr-about-build")).toHaveText(hasVersion ? "Release build" : "Development build");
    if (!hasVersion) {
      await expect(dialog.locator(".tkr-about-version")).toHaveCount(0);
    } else {
      await expect(dialog.locator(".tkr-about-version")).toHaveText(version);
    }
    await expect(dialog.getByRole("button", { name: "Read the project license" })).toHaveAttribute("data-command", ABOUT_LINK_COMMAND_IDS.license);
    await expect(dialog.getByRole("button", { name: "Read all third-party notices" })).toHaveAttribute("data-command", ABOUT_LINK_COMMAND_IDS.notices);
    await expect(dialog.getByRole("button", { name: "Codicons icon font" })).toHaveAttribute("data-command", ABOUT_LINK_COMMAND_IDS.codicons);
    await expect(dialog.getByRole("button", { name: "CC BY 4.0" })).toHaveAttribute("data-command", ABOUT_LINK_COMMAND_IDS.creativeCommons);

    const screenshotPath = process.env.TKR_DESKTOP_ABOUT_SCREENSHOT ?? testInfo.outputPath("desktop-about.png");
    await page.screenshot({ path: screenshotPath });

    await app.evaluate(({ shell }) => {
      const state = globalThis as typeof globalThis & {
        tkrAboutCalls?: string[];
        tkrOriginalOpenExternal?: typeof shell.openExternal;
      };
      Object.assign(state, { tkrAboutCalls: [], tkrOriginalOpenExternal: shell.openExternal });
      shell.openExternal = async (url: string) => {
        (state.tkrAboutCalls as string[]).push(url);
      };
    });
    try {
      const windows = app.windows().length;
      const approvedLinks = [
        ["Read the project license", ABOUT_LINKS.license],
        ["Read all third-party notices", ABOUT_LINKS.notices],
        ["Codicons icon font", ABOUT_LINKS.codicons],
        ["CC BY 4.0", ABOUT_LINKS.creativeCommons],
      ] as const;
      for (const [index, [label, url]] of approvedLinks.entries()) {
        await dialog.getByRole("button", { name: label }).click();
        await expect.poll(() => app.evaluate(() => {
          const state = globalThis as typeof globalThis & { readonly tkrAboutCalls?: readonly string[] };
          return state.tkrAboutCalls ?? [];
        })).toEqual(approvedLinks.slice(0, index + 1).map(([, approvedUrl]) => approvedUrl));
        expect(app.windows()).toHaveLength(windows);
      }

      // The Help menu's own entries stay enabled over the dialog, so they work there too; the palette runs them without it (#5154).
      const opened = (): Promise<readonly string[]> => app.evaluate(() => (globalThis as typeof globalThis & { readonly tkrAboutCalls?: readonly string[] }).tkrAboutCalls ?? []);
      const sofar = approvedLinks.map(([, approvedUrl]): string => approvedUrl);
      const codicons = `tkr:command:${ABOUT_LINK_COMMAND_IDS.codicons}`;
      expect(await app.evaluate(({ Menu }, id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.enabled, codicons)).toBe(true);
      await clickNativeMenuItem(codicons);
      sofar.push(ABOUT_LINKS.codicons);
      await expect.poll(opened).toEqual(sofar);
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Close" }).click();
      await page.getByRole("button", { name: "Command palette" }).press("Enter");
      await page.getByLabel("Search commands and files").fill(">View project license");
      await page.getByRole("option", { name: /View project license/ }).first().waitFor();
      await page.keyboard.press("Enter");
      sofar.push(ABOUT_LINKS.license);
      await expect.poll(opened).toEqual(sofar);

      const invalid = await page.evaluate(async () => {
        const globals = globalThis as unknown as { readonly tkrEditor: DesktopBridge };
        return globals.tkrEditor.openAboutLink("https://example.com/");
      });
      expect(invalid).toMatchObject({ ok: false, error: { code: "invalid-request" } });
      expect(await app.evaluate(() => {
        const state = globalThis as typeof globalThis & { readonly tkrAboutCalls?: readonly string[] };
        return state.tkrAboutCalls ?? [];
      })).toEqual(sofar);
    } finally {
      await app.evaluate(({ shell }) => {
        const state = globalThis as typeof globalThis & {
          tkrAboutCalls?: string[];
          tkrOriginalOpenExternal?: typeof shell.openExternal;
        };
        if (state.tkrOriginalOpenExternal !== undefined) shell.openExternal = state.tkrOriginalOpenExternal;
        delete state.tkrAboutCalls;
        delete state.tkrOriginalOpenExternal;
      });
    }
    expect(problems.slice(problemCount)).toEqual([]);
  });
});
