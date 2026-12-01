import { deepEqual, equal, match, ok, rejects } from "node:assert/strict";
import { test } from "node:test";
import { createArtworkSourcePixels } from "../src/artwork-source-pixels.ts";

test("browser artwork pixel staging is in-memory and round-trips straight RGBA including hidden RGB", async () => {
  let reads = 0;
  const pixels = createArtworkSourcePixels({ async read() { reads += 1; throw new Error("staging must not read disk"); } });
  const original = new Uint8Array([13, 27, 41, 0, 90, 120, 150, 255]);
  const lease = await pixels.stage({ width: 2, height: 1, pixels: original });
  const path = lease.path;
  match(path, /^\.tkr-artwork-pixels\/[a-f0-9]{64}\.png$/);
  equal(reads, 0);
  const decoded = await pixels.read(path);
  deepEqual([...decoded.pixels], [...original]);
  equal(decoded.width, 2);
  equal(decoded.height, 1);
  lease.accept();
  equal(reads, 0);

  const persistedBytes = pixels.stagedBytes(path);
  if (persistedBytes === null) throw new Error("Staged native payload was not retained.");
  const persistedReader = createArtworkSourcePixels({ async read(_path, maxBytes) {
    equal(maxBytes, 128 * 1024 * 1024);
    return persistedBytes.slice();
  } });
  deepEqual([...(await persistedReader.read(path)).pixels], [...original]);
  await rejects(() => persistedReader.read(path, 0), /remaining 0-pixel decode budget/);
});

test("browser artwork pixel staging rejects incorrect RGBA lengths and unsafe payload names", async () => {
  const pixels = createArtworkSourcePixels({ async read() { return new Uint8Array(); } });
  await rejects(() => pixels.stage({ width: 1, height: 1, pixels: new Uint8Array(3) }), /RGBA byte length/);
  await rejects(() => pixels.read("../outside.png"), /Invalid native artwork payload path/);
});

test("pixel payload leases isolate cancellation and keep accepted bytes for undo and redo", async () => {
  const pixels = createArtworkSourcePixels({ async read() { throw new Error("unexpected disk read"); } });
  const raster = { width: 1, height: 1, pixels: new Uint8Array([1, 2, 3, 0]) };
  const first = await pixels.stage(raster);
  const second = await pixels.stage(raster);
  first.discard();
  ok(pixels.stagedBytes(first.path) !== null);
  second.accept();
  second.discard();
  ok(pixels.stagedBytes(first.path) !== null);
  const third = await pixels.stage({ width: 1, height: 1, pixels: new Uint8Array([4, 5, 6, 0]) });
  third.discard();
  equal(pixels.stagedBytes(third.path), null);
});
