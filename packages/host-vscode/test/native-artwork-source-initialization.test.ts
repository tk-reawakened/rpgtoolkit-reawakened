import { deepEqual } from "node:assert/strict";
import { test } from "node:test";
import { initializeNativeArtworkSource } from "../src/native-artwork-source-initialization.ts";

test("a second artwork view captures its snapshot and version after delayed session lookup", async () => {
  let releaseLookup!: () => void;
  const lookupGate = new Promise<void>((resolve) => { releaseLookup = resolve; });
  let version = 4;
  let snapshot = { geometry: "old" };
  const initialization = initializeNativeArtworkSource(
    async () => { await lookupGate; return { id: "shared-session" }; },
    () => true,
    () => ({ snapshot, revision: version }),
  );

  version = 5;
  snapshot = { geometry: "accepted-after-open" };
  releaseLookup();

  const result = await initialization;
  deepEqual(result, {
    session: { id: "shared-session" },
    snapshot: { geometry: "accepted-after-open" },
    revision: 5,
  });
});
