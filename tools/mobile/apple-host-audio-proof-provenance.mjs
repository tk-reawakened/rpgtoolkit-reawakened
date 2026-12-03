const isSha256 = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

async function sha256(bytes) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function verifyAppleProofArtifactProvenance(manifest, originalPlayerBytes, instrumentedWorkletBytes, workletProvenance) {
  const provenance = manifest?.provenance;
  if (!isSha256(provenance?.playerOriginalSha256) || !isSha256(provenance?.workletOriginalSha256)
    || !Number.isSafeInteger(provenance?.workletPrefixBytes) || provenance.workletPrefixBytes <= 0) {
    throw new Error("Apple proof manifest lacks exact original player/worklet provenance");
  }
  const [playerHash, instrumentedWorkletHash] = await Promise.all([
    sha256(originalPlayerBytes), sha256(instrumentedWorkletBytes),
  ]);
  if (playerHash !== provenance.playerOriginalSha256) {
    throw new Error("recovered original player bytes differ from the manifest SHA-256");
  }
  if (!isSha256(manifest.playerSha256) || !isSha256(manifest.workletSha256)
    || instrumentedWorkletHash !== manifest.workletSha256) {
    throw new Error("running instrumented worklet bytes differ from the manifest SHA-256");
  }
  const { prefixBytes, unmodifiedSha256, instrumentedSha256, recoveredSha256, playerOriginalSha256, playerInstrumentedSha256 } = workletProvenance ?? {};
  if (!Number.isSafeInteger(prefixBytes) || prefixBytes <= 0 || prefixBytes >= instrumentedWorkletBytes.byteLength
    || prefixBytes !== provenance.workletPrefixBytes
    || playerOriginalSha256 !== provenance.playerOriginalSha256
    || playerInstrumentedSha256 !== manifest.playerSha256
    || !isSha256(unmodifiedSha256) || !isSha256(instrumentedSha256) || !isSha256(recoveredSha256)
    || unmodifiedSha256 !== provenance.workletOriginalSha256
    || instrumentedSha256 !== instrumentedWorkletHash) {
    throw new Error("worklet provenance metadata does not match the Apple proof manifest");
  }
  const recoveredWorkletHash = await sha256(instrumentedWorkletBytes.subarray(prefixBytes));
  if (recoveredWorkletHash !== unmodifiedSha256 || recoveredWorkletHash !== recoveredSha256) {
    throw new Error("stripping the exact instrumentation prefix does not recover the approved original worklet bytes");
  }
  return { playerOriginalSha256: playerHash, workletOriginalSha256: recoveredWorkletHash, workletPrefixBytes: prefixBytes };
}
