import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { once } from "node:events";
import { runInNewContext } from "node:vm";
import { APPLE_PROOF_ASSET_PATHS, readAppleProofAssetSnapshot, serveAppleProofSnapshotAsset } from "../apple-host-audio-proof-assets.mjs";
import { projectAppleProofAssetIdentity } from "../apple-host-audio-proof-provenance.mjs";

const root = mkdtempSync(join(tmpdir(), "apple-proof-assets-"));
const playerPath = "apps/mobile/player-mobile.js";
const workletPath = "apps/mobile/audio-worklet.js";
const playerBefore = Buffer.from('globalThis.proofAssetMarker = "captured-player";');
const playerAfter = Buffer.from('globalThis.proofAssetMarker = "changed-player";');
const workletBefore = Buffer.from('registerProcessor("captured-worklet", class {});');
const workletAfter = Buffer.from('registerProcessor("changed-worklet", class {});');
let server;
try {
  for (const relativePath of APPLE_PROOF_ASSET_PATHS) {
    const bytes = relativePath === playerPath ? playerBefore
      : relativePath === workletPath ? workletBefore : Buffer.from(`fixture:${relativePath}`);
    mkdirSync(join(root, dirname(relativePath)), { recursive: true });
    writeFileSync(join(root, relativePath), bytes);
  }
  const snapshot = readAppleProofAssetSnapshot(root);
  server = createServer((request, response) => {
    const relativePath = decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname).slice(1);
    if (!serveAppleProofSnapshotAsset(response, relativePath, snapshot)) {
      response.writeHead(404);
      response.end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

  // This is the page's actual external-script response; execute those exact response bytes.
  const pagePlayerRequest = await fetch(`${origin}/${playerPath}`);
  assert.equal(pagePlayerRequest.status, 200);
  assert.equal(pagePlayerRequest.headers.get("X-TKR-Proof-Delivery"), "run-snapshot");
  const executedPlayerBytes = Buffer.from(await pagePlayerRequest.arrayBuffer());
  const page = { proofAssetMarker: null };
  runInNewContext(executedPlayerBytes.toString("utf8"), page);
  assert.equal(page.proofAssetMarker, "captured-player");

  // This response models the worklet bytes consumed by addModule before provenance acquisition.
  const addModuleResponse = await fetch(`${origin}/${workletPath}`);
  assert.equal(addModuleResponse.status, 200);
  const consumedWorkletBytes = Buffer.from(await addModuleResponse.arrayBuffer());

  // Mutating the build directory between execution and independent verification must not create
  // a false hash-to-runtime association. Query/case aliases still resolve to this run's snapshot.
  writeFileSync(join(root, playerPath), playerAfter);
  writeFileSync(join(root, workletPath), workletAfter);
  const [verifiedPlayerResponse, verifiedWorkletResponse] = await Promise.all([
    fetch(`${origin}/apps/mobile/%50LAYER-MOBILE.js?proof-check=1`),
    fetch(`${origin}/apps/mobile/foo/../audio-worklet.js?proof-check=1`),
  ]);
  assert.equal(verifiedPlayerResponse.status, 200);
  assert.equal(verifiedWorkletResponse.status, 200);
  const [verifiedPlayerBytes, verifiedWorkletBytes] = await Promise.all([
    verifiedPlayerResponse.bytes(), verifiedWorkletResponse.bytes(),
  ]);
  assert.equal(sha256(executedPlayerBytes), sha256(verifiedPlayerBytes));
  assert.equal(sha256(consumedWorkletBytes), sha256(verifiedWorkletBytes));
  assert.deepEqual(Buffer.from(verifiedPlayerBytes), playerBefore);
  assert.deepEqual(Buffer.from(verifiedWorkletBytes), workletBefore);

const observedOnly = projectAppleProofAssetIdentity({
  status: "resource-observation-only",
  resourceObservations: {
    player: { sha256: "a".repeat(64), size: 10 },
    worklet: { sha256: "b".repeat(64), size: 20 },
  },
}, { playerExecuted: true, workletExecuted: true });
assert.equal(observedOnly.executableIdentityStatus, "unverified");
assert.equal(observedOnly.playerSha256, null);
assert.equal(observedOnly.workletSha256, null);
assert.equal(observedOnly.resourceObservations.player.sha256, "a".repeat(64));
assert.equal(observedOnly.resourceObservations.worklet.sha256, "b".repeat(64));

const snapshotBeforeWorkletExecution = projectAppleProofAssetIdentity({
  status: "controlled-loopback-fixture-snapshot",
  resourceObservations: observedOnly.resourceObservations,
}, { playerExecuted: true, workletExecuted: false });
assert.equal(snapshotBeforeWorkletExecution.playerSha256, "a".repeat(64));
assert.equal(snapshotBeforeWorkletExecution.workletSha256, null);
assert.equal(snapshotBeforeWorkletExecution.executableIdentityStatus, "unverified");

const fullyObservedSnapshot = projectAppleProofAssetIdentity({
  status: "controlled-loopback-fixture-snapshot",
  resourceObservations: observedOnly.resourceObservations,
}, { playerExecuted: true, workletExecuted: true });
assert.equal(fullyObservedSnapshot.executableIdentityStatus, "verified");
assert.equal(fullyObservedSnapshot.playerSha256, "a".repeat(64));
assert.equal(fullyObservedSnapshot.workletSha256, "b".repeat(64));

rmSync(join(root, "public/demo.tpk"));
assert.throws(() => readAppleProofAssetSnapshot(root), /proof-critical asset is missing.*public\/demo\.tpk/u);
} finally {
  if (server?.listening) {
    server.close();
    await once(server, "close");
  }
  rmSync(root, { recursive: true, force: true });
}
