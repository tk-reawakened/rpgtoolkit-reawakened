import { strict as assert } from "node:assert";
import { test } from "node:test";
import { platformError, platformOk, type FileSystemService, type RunStartGuard } from "@tk-reawakened/platform-services";
import { createWebRunService } from "../src/run.ts";

test("a rejected ready handshake clears the player startup timeout", async () => {
  const projectFile = new TextEncoder().encode("game");
  const fs = {
    async list(path: string) {
      return platformOk(path === "" ? [{ name: "Main", kind: "directory" as const }]
        : path === "Main" ? [{ name: "game.gam", kind: "file" as const }] : []);
    },
    async readProject(_projectId: string, path: string) {
      assert.equal(path, "Main/game.gam");
      return platformOk(projectFile);
    },
  } as unknown as FileSystemService;

  let timeoutId: number | null = null;
  const cleared: number[] = [];
  let onMessage: ((event: MessageEvent<unknown>) => void) | null = null;
  const playerWindow = {};
  const frame = { contentWindow: playerWindow };
  let hidden = false;
  const fakeWindow = {
    location: { href: "https://editor.example/", origin: "https://editor.example" },
    setTimeout(callback: () => void) { timeoutId = 42; void callback; return timeoutId; },
    clearTimeout(id: number) { cleared.push(id); },
    addEventListener(_type: string, listener: (event: MessageEvent<unknown>) => void) { onMessage = listener; },
    removeEventListener(_type: string, listener: (event: MessageEvent<unknown>) => void) {
      if (onMessage === listener) onMessage = null;
    },
  };
  const fakeDocument = {
    createElement: () => frame,
    addEventListener() {},
    removeEventListener() {},
  };
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "window", { configurable: true, value: fakeWindow });
  Object.defineProperty(globalThis, "document", { configurable: true, value: fakeDocument });
  try {
    let denied = false;
    const guard: RunStartGuard = {
      signal: null,
      check: () => denied ? platformError("io-error", "The project changed before launch.") : platformOk(undefined),
    };
    const service = createWebRunService(fs, "project", "https://editor.example/player/index.html", () => ({
      show() { return () => { hidden = true; }; },
    }));
    const started = await service.startGame({ kind: "game", main: "Main/game.gam", projectFolder: "" }, guard);
    assert.ok(started.ok);
    assert.notEqual(timeoutId, null);
    assert.notEqual(onMessage, null);

    denied = true;
    onMessage!({
      origin: "https://editor.example",
      source: playerWindow,
      data: "tkr-player-ready",
    } as MessageEvent<unknown>);

    assert.deepEqual(cleared, [42]);
    assert.equal(started.value.status().state, "failed");
    assert.equal(started.value.status().message, "The project changed before launch.");
    assert.equal(hidden, true);
    started.value.stop();
  } finally {
    if (previousWindow === undefined) Reflect.deleteProperty(globalThis, "window");
    else Object.defineProperty(globalThis, "window", previousWindow);
    if (previousDocument === undefined) Reflect.deleteProperty(globalThis, "document");
    else Object.defineProperty(globalThis, "document", previousDocument);
  }
});
