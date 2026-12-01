import { rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { routeFetchWithRetry } from "./route-fetch-retry.mjs";

test("retries one extension asset connection reset and returns the fetched response", async () => {
  let attempts = 0;
  const response = { status: 200 };
  const actual = await routeFetchWithRetry({
    async fetch() {
      attempts += 1;
      if (attempts === 1) {
        const error = new Error("route.fetch: socket hang up");
        error.code = "ECONNRESET";
        throw error;
      }
      return response;
    },
  });
  strictEqual(actual, response);
  strictEqual(attempts, 2);
});

test("does not retry non-transport errors or an exhausted reset", async () => {
  let attempts = 0;
  const invalid = new Error("unexpected body");
  await rejects(routeFetchWithRetry({ async fetch() { attempts += 1; throw invalid; } }), invalid);
  strictEqual(attempts, 1);

  attempts = 0;
  const reset = Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
  await rejects(routeFetchWithRetry({ async fetch() { attempts += 1; throw reset; } }), reset);
  strictEqual(attempts, 3);
});
