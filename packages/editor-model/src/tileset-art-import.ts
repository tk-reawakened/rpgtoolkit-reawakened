import { decodeTexture, type DecodedTexture } from "@tk-reawakened/core";
import { platformError, platformOk, type OutsideFile, type PlatformResult } from "@tk-reawakened/platform-services";

/** Decode an image by its bytes, not its host-provided filename. */
export function decodeTilesetImport(file: OutsideFile): PlatformResult<DecodedTexture> {
  const bytes = file.bytes;

  // These formats are recognizable by their headers but are not among the image formats core decodes.
  if (bytes.length >= 4 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0) {
    return platformError("invalid-request", `Cannot import ${file.name}: ICO images are not supported.`);
  }
  if (isWmf(bytes)) {
    return platformError("invalid-request", `Cannot import ${file.name}: Windows Metafile (WMF) images are not supported.`);
  }

  const decoded = decodeTexture(bytes, file.name);
  if (!decoded.ok) {
    return platformError("invalid-request", `Cannot import ${file.name}: ${decoded.error.message}`);
  }
  return platformOk(decoded.value);
}

/** Recognize the placeable and standard Windows Metafile headers. */
function isWmf(bytes: Uint8Array): boolean {
  const placeable = bytes.length >= 4 && bytes[0] === 0xd7 && bytes[1] === 0xcd && bytes[2] === 0xc6 && bytes[3] === 0x9a;
  const standard = bytes.length >= 6 && (bytes[0] === 1 || bytes[0] === 2) && bytes[1] === 0 &&
    bytes[2] === 9 && bytes[3] === 0 && bytes[4] === 0 && bytes[5] === 1;
  return placeable || standard;
}

/** Copy a contained square from the RGBA raster in row-major order, without changing pixel values. */
export function cropTilesetImport(
  image: DecodedTexture,
  size: number,
  x: number,
  y: number,
): PlatformResult<Uint8Array> {
  const { w: width, h: height, rgba } = image;
  if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0 ||
      !Number.isSafeInteger(size) || size <= 0 || !Number.isSafeInteger(x) || x < 0 ||
      !Number.isSafeInteger(y) || y < 0 || x + size > width || y + size > height) {
    return platformError("invalid-request", "Image crop must be a positive, whole-pixel square contained within the source image.");
  }

  const sourceLength = width * height * 4;
  if (!Number.isSafeInteger(sourceLength) || rgba.length !== sourceLength) {
    return platformError("invalid-request", "Image raster dimensions or pixel data are invalid.");
  }

  const stride = size * 4;
  const result = new Uint8Array(size * stride);
  for (let row = 0; row < size; row += 1) {
    const start = ((y + row) * width + x) * 4;
    result.set(rgba.subarray(start, start + stride), row * stride);
  }
  return platformOk(result);
}
