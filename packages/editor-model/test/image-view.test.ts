// The read-only image viewer's model (T-83, docs/spec/formats/images.md#viewing-an-image). The fixtures are the
// authored ones the image decoders already use, so the viewer is proved over the engine's own decode: the viewer never
// has a second reader to disagree with.
import { deepEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as model from "../src/index.ts";

const authored = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(new URL(`../../core/test/fixtures/authored/${name}`, import.meta.url)));

const jpeg = (): Uint8Array =>
  new Uint8Array(readFileSync(new URL("./fixtures/jpeg-2x2.jpg", import.meta.url)));

const rgbaAt = (rgba: Uint8Array, width: number, x: number, y: number): number[] => {
  const at = (y * width + x) * 4;
  return [rgba[at]!, rgba[at + 1]!, rgba[at + 2]!, rgba[at + 3]!];
};

test("a PNG is the engine's own decode, and a viewer decode changes no byte of the file", () => {
  const rgba = new Uint8Array([
    7, 8, 9, 0, 7, 8, 9, 128, 7, 8, 9, 255,
    200, 10, 40, 64, 255, 0, 255, 255, 1, 2, 3, 255,
  ]);
  const png = model.encodeScenePng({ w: 3, h: 2, rgba });
  const before = png.slice();
  const view = model.decodeImageView(png, "Bitmap/picture.png");
  equal(view.kind, "still");
  equal(view.width, 3);
  equal(view.height, 2);
  equal(view.frames.length, 1);
  deepEqual(view.frames[0]!.rgba, rgba);
  equal(view.reason, null);
  deepEqual(png, before, "the viewer decodes a copy and never writes the asset bytes");
});

test("a Windows bitmap shows the engine's pixels, its dimensions and its named size", () => {
  const bmp = authored("bmp-rgb24.bmp");
  const view = model.decodeImageView(bmp, "Bitmap/picture.bmp");
  equal(view.kind, "still");
  equal(view.width, 3);
  equal(view.height, 2);
  deepEqual(rgbaAt(view.frames[0]!.rgba, 3, 0, 0), [100, 110, 120, 255]);
  deepEqual(rgbaAt(view.frames[0]!.rgba, 3, 2, 1), [70, 80, 90, 255]);
  equal(model.formatFileSize(bmp.length), `${bmp.length} bytes`);
});

test("a JPEG is a still picture with the engine's dimensions", () => {
  const view = model.decodeImageView(jpeg(), "Bitmap/photo.jpg");
  equal(view.kind, "still");
  equal(view.width, 2);
  equal(view.height, 2);
  equal(view.frames.length, 1);
  equal(view.reason, null);
});

test("an animated GIF keeps every page in file order, and the engine's timing is one delay from the first page", () => {
  const gif = authored("gif-anim89a.gif");
  const view = model.decodeImageView(gif, "Bitmap/walk.gif");
  equal(view.kind, "animated");
  equal(view.width, 4);
  equal(view.height, 3);
  equal(view.frames.length, 3);
  deepEqual(view.transparent, { r: 40, g: 50, b: 60 });

  // R-10 reads the delay from the first page only (docs/spec/formats/animation.md#animated-gif): 0.1 s is 6 ticks.
  const delay = model.frameDelayTicks(view.frames);
  equal(delay, 6);
  const shown = (tick: number): number => model.frameIndexAtTick(tick, delay, view.frames.length);
  equal(shown(0), 0);
  equal(shown(5), 0);
  equal(shown(6), 1);
  equal(shown(11), 1);
  equal(shown(12), 2);
  equal(shown(17), 2);
  equal(shown(18), 0, "the animation wraps after delay × pages ticks");
});

test("a still picture is the same first-page timing: one frame, one tick, always page 0", () => {
  const view = model.decodeImageView(authored("bmp-rgb24.bmp"), "Bitmap/picture.bmp");
  equal(model.frameDelayTicks(view.frames), 1);
  equal(model.frameIndexAtTick(0, 1, view.frames.length), 0);
  equal(model.frameIndexAtTick(999, 1, view.frames.length), 0);
});

test("a corrupt file is a located reason, never a throw and never a guessed picture", () => {
  const empty = model.decodeImageView(new Uint8Array(), "Bitmap/broken.png");
  equal(empty.kind, "unreadable");
  equal(empty.frames.length, 0);
  ok(empty.reason?.includes("unrecognised image signature"));
  ok(empty.reason?.includes("at byte 0"));
  ok(empty.reason?.includes("docs/spec/formats/images.md#the-shared-decode-contract"));

  const png = model.encodeScenePng({ w: 2, h: 2, rgba: new Uint8Array(16).fill(255) });
  const cut = model.decodeImageView(png.subarray(0, 20), "Bitmap/short.png");
  equal(cut.kind, "unreadable");
  ok(cut.reason !== null && cut.reason.includes("at byte"));
  ok(cut.reason.includes("docs/spec/formats/images.md#the-shared-decode-contract"));
});

test("a colour key makes exactly its pixels transparent in a fresh copy, and the decode is untouched", () => {
  const rgba = new Uint8Array([255, 0, 255, 255, 1, 2, 3, 255, 255, 0, 255, 128]);
  const keyed = model.colourKeyRgba(rgba, { r: 255, g: 0, b: 255 });
  deepEqual(rgbaAt(keyed, 3, 0, 0), [255, 0, 255, 0]);
  deepEqual(rgbaAt(keyed, 3, 1, 0), [1, 2, 3, 255]);
  deepEqual(rgbaAt(keyed, 3, 2, 0), [255, 0, 255, 0]);
  deepEqual(rgba, new Uint8Array([255, 0, 255, 255, 1, 2, 3, 255, 255, 0, 255, 128]));
});

test("a typed colour key is six hex digits and nothing else", () => {
  deepEqual(model.parseColourKey("#A1b2C3"), { r: 0xa1, g: 0xb2, b: 0xc3 });
  deepEqual(model.parseColourKey("a1b2c3"), { r: 0xa1, g: 0xb2, b: 0xc3 });
  deepEqual(model.parseColourKey(" 0xA1B2C3 "), { r: 0xa1, g: 0xb2, b: 0xc3 });
  equal(model.parseColourKey("abc"), null);
  equal(model.parseColourKey("#abcdef0"), null);
  equal(model.colourKeyText({ r: 0, g: 10, b: 255 }), "#000aff");
});

test("zoom steps stay on whole pixels and fit never shrinks below 1:1", () => {
  equal(model.nextZoom(1, 1), 2);
  equal(model.nextZoom(16, 1), 16);
  equal(model.nextZoom(1, -1), 1);
  equal(model.nextZoom(4, -1), 3);
  equal(model.fitZoom(4, 3, 100, 100), 16);
  equal(model.fitZoom(1000, 1000, 100, 100), 1);
  equal(model.fitZoom(4, 3, 0, 0), 1);
});

test("a thumbnail is nearest-pixel and never larger than the picture", () => {
  const rgba = new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255, 10, 11, 12, 255]);
  const same = model.thumbnailPixels(rgba, 2, 2);
  equal(same.width, 2);
  equal(same.height, 2);
  const small = model.thumbnailPixels(rgba, 2, 2, 1, 1);
  equal(small.width, 1);
  equal(small.height, 1);
  deepEqual(rgbaAt(small.rgba, 1, 0, 0), [1, 2, 3, 255]);
});

test("the viewer claims exactly the four format extensions, judged by bytes at open time", () => {
  for (const path of ["a.bmp", "a.PNG", "a.gif", "a.jpg", "a.jpeg", "dir/x.BmP"]) ok(model.isViewableImagePath(path), path);
  for (const path of ["a.tst", "a.png.bak", "a", "a.tkrart"]) equal(model.isViewableImagePath(path), false, path);
  equal(model.imageViewName("Bitmap/deep/hero.png"), "hero.png");
  equal(model.imageViewName("hero.png"), "hero.png");
});
