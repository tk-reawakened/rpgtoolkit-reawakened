import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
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
