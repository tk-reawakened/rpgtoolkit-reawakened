import assert from "node:assert/strict";
import test from "node:test";

import { ActivationArbiter } from "../src/activation-arbiter.ts";

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

test("the newest pending activation commits and retires every earlier request", async () => {
  const arbiter = new ActivationArbiter();
  const earlier = arbiter.begin("earlier");
  const middle = arbiter.begin("middle");
  const latest = arbiter.begin("latest");
  const earlierTurn = arbiter.waitForTurn(earlier);
  const middleTurn = arbiter.waitForTurn(middle);

  assert.equal(await arbiter.waitForTurn(latest), true);
  assert.equal(arbiter.commit(latest), true);
  assert.equal(arbiter.isSuperseded(earlier), true);
  assert.equal(arbiter.isSuperseded(latest), false);
  assert.equal(await earlierTurn, false);
  assert.equal(await middleTurn, false);
  assert.equal(arbiter.commit(earlier), false);
});

test("an invalid later candidate releases an earlier valid activation", async () => {
  const arbiter = new ActivationArbiter();
  const earlier = arbiter.begin("valid-candidate");
  const later = arbiter.begin("invalid-candidate");
  const earlierTurn = arbiter.waitForTurn(earlier);

  arbiter.invalidateCandidate(later.candidateId);

  assert.equal(await earlierTurn, true);
  assert.equal(arbiter.isPending(later), false);
  assert.equal(arbiter.commit(earlier), true);
});

test("an older read error cannot invalidate a later valid activation of the same candidate", async () => {
  const arbiter = new ActivationArbiter();
  const earlier = arbiter.begin("same-candidate");
  const firstRead = deferred<{ readonly ok: boolean }>();
  const readStarted = deferred<void>();
  let readCount = 0;
  const earlierRun = arbiter.run(
    earlier,
    async () => {
      readCount += 1;
      if (readCount === 1) {
        readStarted.resolve();
        return firstRead.promise;
      }
      return { ok: true };
    },
    (result) => result.ok,
    () => true,
  ).finally(() => arbiter.finish(earlier));

  await readStarted.promise;
  const later = arbiter.begin("same-candidate");
  const laterRun = arbiter.run(later, async () => ({ ok: true }), (result) => result.ok, () => true)
    .finally(() => arbiter.finish(later));
  firstRead.resolve({ ok: false });

  const [earlierResult, laterResult] = await Promise.all([earlierRun, laterRun]);
  assert.equal(laterResult.kind, "ready");
  assert.equal(earlierResult.kind, "rejected");
  assert.equal(readCount, 1);
});

test("an earlier activation rereads after a later candidate fails during its read", async () => {
  const arbiter = new ActivationArbiter();
  const earlier = arbiter.begin("valid-candidate");
  const firstRead = deferred<string>();
  const readStarted = deferred<void>();
  let readCount = 0;
  const earlierRun = arbiter.run(
    earlier,
    async () => {
      readCount += 1;
      if (readCount === 1) {
        readStarted.resolve();
        return firstRead.promise;
      }
      return "valid";
    },
    (value) => value === "valid",
    () => true,
  );

  await readStarted.promise;
  const later = arbiter.begin("invalid-candidate");
  const laterRun = arbiter.run(later, async () => "invalid", (value) => value === "valid", () => true);
  firstRead.resolve("changed");

  const laterResult = await laterRun;
  assert.equal(laterResult.kind, "invalid");
  arbiter.finish(later);
  const earlierResult = await earlierRun;
  assert.deepEqual(earlierResult, { kind: "ready", value: "valid" });
  assert.equal(readCount, 2);
  arbiter.finish(earlier);
});

test("a newer commit wakes an older request even while an intermediate request remains pending", async () => {
  const arbiter = new ActivationArbiter();
  const earlier = arbiter.begin("earlier");
  const intermediate = arbiter.begin("intermediate");
  const latest = arbiter.begin("latest");
  const earlierTurn = arbiter.waitForTurn(earlier);
  const intermediateTurn = arbiter.waitForTurn(intermediate);

  assert.equal(await arbiter.waitForTurn(latest), true);
  assert.equal(arbiter.commit(latest), true);

  assert.equal(await earlierTurn, false);
  assert.equal(await intermediateTurn, false);
  assert.equal(arbiter.isPending(intermediate), true);
  assert.equal(arbiter.isSuperseded(intermediate), true);
});
