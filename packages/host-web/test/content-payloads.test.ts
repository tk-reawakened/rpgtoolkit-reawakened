import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createFetchPayloadReader, webStarterDefinitions } from "../src/content-payloads.ts";

const entry = (asset: string) => ({ pack: "basic-demo-title", path: "Media/movies/basic-demo-classic.mp4", asset, bytes: 3, sha256: "0".repeat(64) });

test("the fetch reader requests the host payload asset and reports missing bytes as undefined", async () => {
  const requested: string[] = [];
  const fetchImpl = (async (url: string) => {
    requested.push(url);
    if (url.includes("missing")) return new Response(null, { status: 404 });
    return new Response(new Uint8Array([1, 2, 3]));
  }) as unknown as typeof fetch;
  const reader = createFetchPayloadReader("./dist/content/", fetchImpl);
  deepEqual(Array.from((await reader(entry("basic-demo-title/Media/movies/basic-demo-classic.mp4"))) ?? []), [1, 2, 3]);
  equal(requested[0], "./dist/content/basic-demo-title/Media/movies/basic-demo-classic.mp4");
  equal(await reader(entry("missing/Media/movies/basic-demo-classic.mp4")), undefined);
});

test("the web starters offer the Demo with the title when this build ships the payload", () => {
  const starters = webStarterDefinitions();
  const demo = starters.find((item) => item.id === "basic-demo");
  ok(demo !== undefined, "the Demo item exists");
  ok(demo?.label.includes("title screen"), "the Demo item carries the title");
  equal(demo?.unavailable, null, "the payload reader makes the title available");
});

test("the combined Demo+title starter verifies and contributes through the web payload reader", async () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const mp4 = new Uint8Array(readFileSync(join(root, "content", "basic-demo", "title", "files", "Media", "movies", "basic-demo-classic.mp4")));
  const requested: string[] = [];
  const fetchImpl = (async (url: string) => {
    requested.push(url);
    return new Response(mp4);
  }) as unknown as typeof fetch;
  const starters = webStarterDefinitions("./dist/content/", fetchImpl);
  const demo = starters.find((item) => item.id === "basic-demo");
  ok(demo !== undefined && demo.verify !== undefined && demo.contribute !== null);
  if (demo === undefined || demo.verify === undefined || demo.contribute === null) return;
  equal(await demo.verify(), null, "the real payload passes verification through the web reader");
  equal(requested[0], "./dist/content/basic-demo-title/Media/movies/basic-demo-classic.mp4");
  const contribution = demo.contribute();
  const video = contribution.files.find((file) => file.path === "Media/movies/basic-demo-classic.mp4");
  ok(video !== undefined, "the MP4 is part of the contribution");
  equal(video?.bytes.byteLength, 43961967);
  equal(contribution.main.startupPrg, "title.prg");
});

test("the production default payload base is what the browser editor uses", async () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const mp4 = new Uint8Array(readFileSync(join(root, "content", "basic-demo", "title", "files", "Media", "movies", "basic-demo-classic.mp4")));
  const requested: string[] = [];
  const fetchImpl = (async (url: string) => {
    requested.push(url);
    return new Response(mp4);
  }) as unknown as typeof fetch;
  // The editor calls webStarterDefinitions() with no base; the default must address dist/content.
  const starters = webStarterDefinitions(undefined, fetchImpl);
  const demo = starters.find((item) => item.id === "basic-demo");
  ok(demo?.verify !== undefined);
  if (demo?.verify === undefined) return;
  equal(await demo.verify(), null);
  equal(requested[0], "./dist/content/basic-demo-title/Media/movies/basic-demo-classic.mp4");
});
