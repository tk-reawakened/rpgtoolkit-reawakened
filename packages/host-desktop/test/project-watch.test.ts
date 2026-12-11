// The real watcher over a real folder, in this system's own mode and in the per-folder mode Linux uses. Each wait ends
// on the event itself; the test runner's timeout bounds it.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import type { FileChange } from "@tk-reawakened/platform-services";

import { watchProject } from "../src/project-watch.ts";

const MODES: readonly NodeJS.Platform[] = [...new Set<NodeJS.Platform>([process.platform, "linux"])];

/**
 * Repeat `write` until the watch hears of it. A system watcher (macOS under load) can still be starting when its call
 * returns, and a write made before it listens is never reported.
 */
async function listening(heard: Promise<void>, write: () => Promise<void>): Promise<void> {
  const again = setInterval(() => void write(), 100);
  again.unref();
  try {
    await write();
    await heard;
  } finally {
    clearInterval(again);
  }
}

async function watched(t: TestContext, platform: NodeJS.Platform) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "tkr-project-watch-")));
  await mkdir(join(root, "Boards"));
  await writeFile(join(root, "Boards", "a.brd"), "one");
  const seen: FileChange[] = [];
  let wake = (): void => {};
  const watch = await watchProject(root, (change) => { seen.push(change); wake(); }, { platform, quietMs: 20 });
  t.after(async () => {
    watch.dispose();
    await rm(root, { recursive: true, force: true });
  });
  /** Wait until a change for `path` of `kind` has been reported. */
  const reported = async (path: string, kind: FileChange["kind"]): Promise<void> => {
    while (!seen.some((change) => change.path === path && change.kind === kind)) {
      await new Promise<void>((done) => { wake = done; });
    }
  };
  await listening(reported("armed", "changed"), () => writeFile(join(root, "armed"), "ready"));
  return { root, seen, watch, reported };
}

for (const platform of MODES) {
  test(`${platform}: an edit, a replacement by rename and a delete are reported`, { timeout: 5000 }, async (t) => {
    const { root, seen, reported } = await watched(t, platform);
    const board = join(root, "Boards", "a.brd");

    await writeFile(board, "two");
    await reported("Boards/a.brd", "changed");

    // The editor's own temporary file is not reported; the rename over the target is.
    seen.length = 0;
    const temporary = join(root, "Boards", ".a.brd.tkr-1-1.tmp");
    await writeFile(temporary, "three");
    await rename(temporary, board);
    await reported("Boards/a.brd", "changed");
    assert.ok(!seen.some((change) => change.path.endsWith(".tmp")), "no temporary file is reported");

    seen.length = 0;
    await rm(board);
    await reported("Boards/a.brd", "deleted");
  });

  test(`${platform}: a folder made, renamed or removed is followed`, { timeout: 5000 }, async (t) => {
    const { root, seen, reported } = await watched(t, platform);

    await mkdir(join(root, "Media"));
    await reported("Media", "changed");
    await writeFile(join(root, "Media", "s.wav"), "sound");
    await reported("Media/s.wav", "changed");

    seen.length = 0;
    await rename(join(root, "Boards"), join(root, "Maps"));
    await reported("Boards", "deleted");
    await reported("Maps", "changed");
    await writeFile(join(root, "Maps", "b.brd"), "new");
    await reported("Maps/b.brd", "changed");

    seen.length = 0;
    await rm(join(root, "Media"), { recursive: true });
    await reported("Media", "deleted");
  });
}

test("a disposed watch reports nothing more", { timeout: 5000 }, async (t) => {
  const first = await watched(t, process.platform);
  first.watch.dispose();
  first.seen.length = 0;
  const second = await watchProject(first.root, () => {}, { quietMs: 20 });
  t.after(() => second.dispose());
  let heard: (() => void) | null = null;
  const marker = new Promise<void>((done) => { heard = done; });
  const third = await watchProject(first.root, () => heard?.(), { quietMs: 40 });
  t.after(() => third.dispose());

  await listening(marker, () => writeFile(join(first.root, "Boards", "a.brd"), "after"));
  assert.deepEqual(first.seen, []);
});

test("a folder that is not there cannot be watched", async () => {
  await assert.rejects(watchProject(join(tmpdir(), "tkr-no-such-folder"), () => {}));
});
