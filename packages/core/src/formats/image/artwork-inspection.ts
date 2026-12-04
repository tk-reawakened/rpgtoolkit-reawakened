/** Bounded header and canonical-PNG inspection shared by native artwork tooling. */
export type ImageDimensions = { readonly width: number; readonly height: number };
export type CanonicalArtworkPngInspection = ImageDimensions | { readonly issue: string };

/** Dimensions from a PNG, BMP, GIF or JPEG header; null when the prefix names none of them. */
export function imageDimensions(bytes: Uint8Array): ImageDimensions | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 33 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
    && bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52) {
    return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
  }
  if (bytes.length >= 26 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    const width = view.getInt32(18, true);
    const height = view.getInt32(22, true);
    return width > 0 && height !== 0 ? { width, height: Math.abs(height) } : null;
  }
  if (bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) return null;
      const marker = bytes[offset + 1]!;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        offset += 2;
        continue;
      }
      if (marker === 0xd9 || marker === 0xda) return null;
      const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
      if (length < 2) return null;
      const isFrameHeader = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isFrameHeader && offset + 9 <= bytes.length) {
        const height = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
        const width = (bytes[offset + 7]! << 8) | bytes[offset + 8]!;
        return width > 0 && height > 0 ? { width, height } : null;
      }
      offset += 2 + length;
    }
  }
  return null;
}

function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = (value & 1) === 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  }
  return (value ^ 0xffffffff) >>> 0;
}

function chunkCrcIssue(bytes: Uint8Array, view: DataView, offset: number, chunkEnd: number, type: string): string | null {
  const stored = view.getUint32(chunkEnd - 4, false);
  return stored === crc32(bytes.subarray(offset + 4, chunkEnd - 4)) ? null : `${type} chunk CRC mismatch`;
}

/** Validate the immutable PNG wire required by native artwork payloads. */
export function inspectCanonicalArtworkPng(bytes: Uint8Array): CanonicalArtworkPngInspection {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < signature.length || !signature.every((byte, index) => bytes[index] === byte)) return { issue: "PNG signature is missing" };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = signature.length;
  let chunks = 0;
  let width = 0;
  let height = 0;
  let sawIdat = false;
  while (offset < bytes.length) {
    if (bytes.length - offset < 12) return { issue: "truncated PNG chunk" };
    const length = view.getUint32(offset, false);
    const dataStart = offset + 8;
    const chunkEnd = dataStart + length + 4;
    if (chunkEnd > bytes.length) return { issue: "PNG chunk extends past the file" };
    const type = String.fromCharCode(bytes[offset + 4]!, bytes[offset + 5]!, bytes[offset + 6]!, bytes[offset + 7]!);
    if (chunks === 0) {
      if (type !== "IHDR" || length !== 13) return { issue: "IHDR must be the first 13-byte chunk" };
      width = view.getUint32(dataStart, false);
      height = view.getUint32(dataStart + 4, false);
      if (width < 1 || height < 1 || width > 8192 || height > 8192 || width * height > 16_777_216) {
        return { issue: "PNG dimensions exceed the artwork-source raster bounds" };
      }
      if (bytes[dataStart + 8] !== 8 || bytes[dataStart + 9] !== 6
        || bytes[dataStart + 10] !== 0 || bytes[dataStart + 11] !== 0 || bytes[dataStart + 12] !== 0) {
        return { issue: "PNG must be static, non-interlaced 8-bit RGBA" };
      }
      const crcIssue = chunkCrcIssue(bytes, view, offset, chunkEnd, type);
      if (crcIssue !== null) return { issue: crcIssue };
    } else if (type === "IDAT") {
      const crcIssue = chunkCrcIssue(bytes, view, offset, chunkEnd, type);
      if (crcIssue !== null) return { issue: crcIssue };
      sawIdat = true;
    } else if (type === "IEND") {
      if (length !== 0 || !sawIdat) return { issue: "IEND must follow one or more IDAT chunks" };
      if (chunkEnd !== bytes.length) return { issue: "PNG has bytes after IEND" };
      const crcIssue = chunkCrcIssue(bytes, view, offset, chunkEnd, type);
      if (crcIssue !== null) return { issue: crcIssue };
      return { width, height };
    } else {
      return { issue: `non-canonical PNG chunk ${type}` };
    }
    offset = chunkEnd;
    chunks += 1;
  }
  return { issue: "PNG has no IEND chunk" };
}
