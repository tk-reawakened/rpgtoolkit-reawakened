import { deepEqual, equal, rejects } from "node:assert/strict";
import { test } from "node:test";

import { evaluateWithRetry } from "../evaluate-retry.mjs";

const timeout = () => new Error("Runtime.evaluate did not answer within 1500 ms");

test("a request-bound timeout is retried with bounded backoff", async () => {
  const delays = [];
  let calls = 0;
  const value = await evaluateWithRetry(async () => {
    calls += 1;
    if (calls < 3) throw timeout();
    return 7;
  }, "1 + 1", {}, { sleep: async (ms) => { delays.push(ms); } });
  equal(value, 7);
  equal(calls, 3);
  deepEqual(delays, [100, 200]);
});

test("a real evaluation error is not retried", async () => {
  let calls = 0;
  await rejects(evaluateWithRetry(async () => {
    calls += 1;
    throw new Error("evaluation failed");
  }, "throw new Error('bad')", {}, { sleep: async () => {} }), /evaluation failed/);
  equal(calls, 1);
});

test("the retry count is finite and the last timeout is reported", async () => {
  const delays = [];
  let calls = 0;
  await rejects(evaluateWithRetry(async () => {
    calls += 1;
    throw timeout();
  }, "1 + 1", {}, { sleep: async (ms) => { delays.push(ms); } }), /did not answer within 1500 ms/);
  equal(calls, 4);
  deepEqual(delays, [100, 200, 400]);
});
