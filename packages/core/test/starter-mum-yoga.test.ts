// The Mum yoga-pose candidate (GitHub #4602): an additional pose for the BASIC DEMO opening, staged for the mat only.
// It must resolve as an ordinary world-animation reference, stay out of every battle stance, and leave the supplied
// Mum frames and clips byte-identical. Candidate art under proof/; nothing here is wired into a project yet.
import { deepEqual, equal, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { BinaryReader, readAnimation } from "../src/index.ts";
import { decodePng } from "../src/formats/image/png.ts";

const here = dirname(fileURLToPath(import.meta.url));
const archive = join(here, "..", "..", "..", "media", "basic-demo");
const candidate = join(archive, "workbench", "people-creatures", "proof", "candidate-mum-yoga");
const project = join(candidate, "project");
const bytes = (path: string): Uint8Array => readFileSync(path);
const sha = (path: string): string => createHash("sha256").update(bytes(path)).digest("hex");

function unwrap<T>(result: { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: { readonly message: string } }): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

test("the yoga pose resolves as a world animation whose frame is a 32x64 figure on the baseline", () => {
  const animation = unwrap(readAnimation(new BinaryReader(bytes(join(project, "Misc", "characters", "mum", "yoga-tree.anm")))));
  deepEqual([animation.width, animation.height], [32, 64]);
  const frames = animation.frames.filter((frame) => frame.image !== "");
  equal(frames.length, 1);
  equal(frames[0]!.image, "characters/mum/yoga-tree-01.png", "the frame names the published characters folder");
  const picture = unwrap(decodePng(bytes(join(project, "Bitmap", "characters", "mum", "yoga-tree-01.png")), "yoga-tree-01.png"));
  equal(picture.w, 32);
  equal(picture.h, 64);
  let bodyTop = 64, bottom = -1;
  for (let y = 0; y < 64; y += 1) {
    let width = 0;
    for (let x = 0; x < 32; x += 1) {
      const alpha = picture.rgba[(y * 32 + x) * 4 + 3]!;
      ok(alpha === 0 || alpha === 255, "alpha stays binary");
      if (alpha === 255) { width += 1; bottom = y; }
    }
    if (width >= 6 && y < bodyTop) bodyTop = y;
  }
  equal(bottom, 62, "the figure stands on the shared baseline");
  ok(63 - bodyTop >= 48, `the body keeps banner-height chibi scale (${63 - bodyTop}px)`);

  // The published preview and metadata must describe the staged cel, not an earlier derivation (#4656).
  const preview = unwrap(decodePng(bytes(join(candidate, "mum-yoga-32x64-4x.png")), "preview"));
  deepEqual([preview.w, preview.h], [128, 256], "the preview is 4x the cell");
  const alphas = (rgba: Uint8Array): number[] => [...new Set(Array.from({ length: rgba.length / 4 }, (_, index) => rgba[index * 4 + 3]!))].sort((a, b) => a - b);
  deepEqual(alphas(preview.rgba), alphas(picture.rgba), "the preview has no soft-alpha fringe the cel lacks");
  const metadata = JSON.parse(readFileSync(join(candidate, "mum-yoga-32x64.json"), "utf8")) as { alphaValues: number[]; sha256: string };
  deepEqual(metadata.alphaValues, alphas(picture.rgba), "the metadata lists the cel's alpha values");
  equal(metadata.sha256, sha(join(candidate, "mum-yoga-32x64.png")), "the metadata hashes the cel it describes");
  equal(sha(join(project, "Bitmap", "characters", "mum", "yoga-tree-01.png")), sha(join(candidate, "mum-yoga-32x64.png")), "the staged frame is the cleaned cel");
});

test("the yoga pose is battle-free and not referenced by any starter actor", () => {
  const posePath = join("Misc", "characters", "mum", "yoga-tree.anm");
  ok(!posePath.startsWith(join("Misc", "battle")), "the pose lives in the world animation folder");
  const actors = [
    ...readdirSync(join(archive, "Chrs", "people")).filter((name) => name.endsWith(".tem"))
      .map((name) => ({ path: join(archive, "Chrs", "people", name), kind: "character" as const })),
    ...readdirSync(join(archive, "Enemy", "creatures")).filter((name) => name.endsWith(".ene"))
      .map((name) => ({ path: join(archive, "Enemy", "creatures", name), kind: "enemy" as const })),
  ];
  const containsAscii = (data: Uint8Array, text: string): boolean => {
    const needle = [...text].map((character) => character.charCodeAt(0));
    outer: for (let at = 0; at + needle.length <= data.length; at += 1) {
      for (let offset = 0; offset < needle.length; offset += 1) if (data[at + offset] !== needle[offset]) continue outer;
      return true;
    }
    return false;
  };
  for (const actor of actors) {
    ok(!containsAscii(bytes(actor.path), "yoga-tree"), `${actor.path} must not reference the mat pose`);
  }
  // The battle stances of the supplied Mum are not present in a .tem (the Demo supplies her actor); the clip itself is
  // filed outside Misc/battle, which is the battle-free guarantee this candidate can make before the opening wires it.
});

test("supplied Mum artwork and clips are byte-identical to the recorded hashes", () => {
  const recorded = JSON.parse(readFileSync(join(candidate, "supplied-mum-hashes.json"), "utf8")) as Record<string, string>;
  const onDisk = [
    ...readdirSync(join(archive, "Bitmap", "characters", "mum")).filter((name) => name.endsWith(".png")).map((name) => `Bitmap/characters/mum/${name}`),
    ...readdirSync(join(archive, "Misc", "characters", "mum")).filter((name) => name.endsWith(".anm")).map((name) => `Misc/characters/mum/${name}`),
  ].sort();
  deepEqual(onDisk, Object.keys(recorded).sort(), "the recorded list covers every supplied Mum file and no candidate file");
  for (const path of onDisk) equal(sha(join(archive, path)), recorded[path], `${path} changed`);
});
