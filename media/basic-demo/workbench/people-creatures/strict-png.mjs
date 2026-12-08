// PNG-only decode for the people-creatures proofs.
//
// Core's public `decodeTexture` also accepts JPEG, BMP and GIF, so a mislabelled `.png` would pass a check meant to
// fail it. These proofs verify committed PNG art, so a file that is not a PNG is an error here, as it was when they
// called core's PNG decoder directly. The decoded pixels are core's own: a PNG goes through the same decoder.
import { decodeTexture } from "@tk-reawakened/core";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Decode a PNG to straight RGBA, or return a located failure; any other image format is a failure. */
export function decodePng(bytes, path) {
  if (bytes.length < PNG_SIGNATURE.length || PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)) {
    return { ok: false, error: { path, offset: 0, section: "docs/spec/formats/images.md#png", message: "not a PNG file (missing the PNG signature)" } };
  }
  return decodeTexture(bytes, path);
}
