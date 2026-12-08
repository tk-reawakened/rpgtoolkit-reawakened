import { readFileSync } from "node:fs";
import { reviewAppleAudioAttestation } from "./apple-audio-attestation.mjs";

const [reportPath, attestationPath] = process.argv.slice(2);
if (!reportPath || !attestationPath || process.argv.length !== 4) {
  console.error("Usage: node tools/mobile/review-apple-audio-attestation.mjs <report.json> <operator-attestation.json>");
  process.exitCode = 2;
} else {
  try {
    const report = readFileSync(reportPath);
    const attestation = JSON.parse(readFileSync(attestationPath, "utf8"));
    console.log(JSON.stringify(reviewAppleAudioAttestation(report, attestation), null, 2));
  } catch (error) {
    console.error(`Apple audio evidence rejected: ${error.message}`);
    process.exitCode = 1;
  }
}
