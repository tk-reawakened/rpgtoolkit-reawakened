/**
 * `tkr-native-check`: the command-line front end of the native document checker.
 *
 * It reads a folder and reports problems. It never writes, moves or repairs a
 * file. Exit codes: 0 nothing to report, 1 problems found, 2 usage error, 3 the
 * folder could not be read.
 */

import { createHash } from "node:crypto";
import { closeSync, fstatSync, openSync, readSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkDocuments, checkProjectArtAssets, foldId, formatReport, REGISTRY, validateConfig, type CheckConfig, type CheckReport } from "@tk-reawakened/native-data";
import { decodeTexture } from "@tk-reawakened/core";
import { collectDocuments } from "./walk.ts";

export const RESULT_SCHEMA = "tkr-native-check/1";

export type CliResult = {
  readonly exitCode: 0 | 1 | 2 | 3;
  readonly stdout: string;
  readonly stderr: string;
};

const REGISTERED = REGISTRY.map((entry) => entry.extension).join(", ");

export const HELP = `tkr-native-check: find broken documents in a folder of native game data

In plain words: it reads every native document in a folder and reports missing or
malformed stamps, duplicate IDs, paths that fold to one ID, extension/contract
mismatches, and malformed plugin-data blocks. Plugin data is preserved and only its
envelope is checked. It only reports and never changes a file. Classic legacy files
(.anm, .brd, .tem, .itm, .ene, .tst and the rest) are not native documents: it does
not read or report them, so a legacy file and a native document with the same name
can sit in one folder.

Exactly: reads files under the folder whose names end in a native document extension
(${REGISTERED}), as UTF-8 YAML, and writes nothing. A file with any other extension
is skipped unread, an unregistered tkr extension included. A document's ID is its
path below the folder, separated by "/", with the extension kept:
"clips/walk.tkranm". IDs are compared with only the letters A to Z folded to a to z.

Usage:
  tkr-native-check [options] FOLDER

Options:
  --ext .EXT            read files with this extension as documents instead; repeat for
                        several (default: ${REGISTERED})
  --json                print one JSON result instead of lines of text
  --help                print this text

Exit codes: 0 nothing to report, 1 problems found, 2 usage error, 3 folder not readable.
`;

type Parsed =
  | { readonly ok: true; readonly folder: string; readonly config: CheckConfig; readonly json: boolean }
  | { readonly ok: false; readonly help: boolean; readonly message: string };

function parse(argv: readonly string[]): Parsed {
  const extensions: string[] = [];
  let json = false;
  const positional: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (argument === "--help" || argument === "-h") return { ok: false, help: true, message: "" };
    if (argument === "--json") json = true;
    else if (argument === "--ext") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) return { ok: false, help: false, message: `${argument} needs a value` };
      index += 1;
      extensions.push(value);
    } else if (argument.startsWith("-")) return { ok: false, help: false, message: `unknown option ${argument}` };
    else positional.push(argument);
  }
  if (positional.length !== 1) return { ok: false, help: false, message: "give exactly one folder to check" };
  const config: CheckConfig = extensions.length === 0 ? {} : { documentExtensions: extensions };
  try {
    validateConfig(config);
  } catch (error) {
    return { ok: false, help: false, message: error instanceof Error ? error.message : String(error) };
  }
  return { ok: true, folder: positional[0]!, config, json };
}

function describe(reports: readonly CheckReport[], documents: number): string {
  return `${documents} document${documents === 1 ? "" : "s"} checked, ${reports.length} problem${reports.length === 1 ? "" : "s"} found`;
}

type ImageSize = {
  readonly width: number;
  readonly height: number;
  readonly encodedBytes?: number;
  readonly issue?: string;
  readonly verify?: () => ImageSize | null;
};

export type FolderEntry = { readonly name: string; readonly directory: boolean };

const MAX_MANAGED_PNG_BYTES = 128 * 1024 * 1024;
const MAX_HEADER_BYTES = 64 * 1024;
const MAX_RASTER_HEADER_BYTES = 16 * 1024 * 1024;

type BoundedFile = { readonly bytes: Buffer } | { readonly issue: "too-large" | "changed" | "unreadable" };

function readBoundedFile(file: string, maxBytes: number): BoundedFile {
  let descriptor: number | null = null;
  try {
    descriptor = openSync(file, "r");
    const before = fstatSync(descriptor);
    if (!before.isFile()) return { issue: "unreadable" };
    if (before.size > maxBytes) return { issue: "too-large" };
    const bytes = Buffer.allocUnsafe(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(descriptor, bytes, offset, bytes.length - offset, offset);
      if (count === 0) break;
      offset += count;
    }
    const extra = Buffer.allocUnsafe(1);
    const extraBytes = readSync(descriptor, extra, 0, 1, offset);
    const after = fstatSync(descriptor);
    if (offset !== before.size || extraBytes !== 0 || after.size !== before.size
      || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) return { issue: "changed" };
    return { bytes };
  } catch {
    return { issue: "unreadable" };
  } finally {
    if (descriptor !== null) {
      try { closeSync(descriptor); } catch { /* A closed descriptor cannot change the bytes already read. */ }
    }
  }
}

/** Read just enough of a file for a header, never the whole body. */
function readBoundedPrefix(file: string, maxBytes: number): { readonly bytes: Buffer } | { readonly issue: "changed" | "unreadable" } {
  let descriptor: number | null = null;
  try {
    descriptor = openSync(file, "r");
    const before = fstatSync(descriptor);
    if (!before.isFile()) return { issue: "unreadable" };
    const length = Math.min(before.size, maxBytes);
    const bytes = Buffer.allocUnsafe(length);
    let offset = 0;
    while (offset < length) {
      const count = readSync(descriptor, bytes, offset, length - offset, offset);
      if (count === 0) break;
      offset += count;
    }
    const after = fstatSync(descriptor);
    if (offset !== length || after.size !== before.size
      || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) return { issue: "changed" };
    return { bytes };
  } catch {
    return { issue: "unreadable" };
  } finally {
    if (descriptor !== null) {
      try { closeSync(descriptor); } catch { /* A closed descriptor cannot change the bytes already read. */ }
    }
  }
}

/** Dimensions from a PNG, BMP, GIF or JPEG header; `null` when the prefix names none of them. */
function imageDimensions(bytes: Uint8Array): { readonly width: number; readonly height: number } | null {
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

/** CRC-32 as PNG defines it, for the accepted payload's canonical chunk check. */
function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = (value & 1) === 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  }
  return (value ^ 0xffffffff) >>> 0;
}

/**
 * The one folder entry a path component selects. Two entries whose names fold
 * alike are ambiguous, never a reason to prefer the exact spelling or the first.
 */
export type ProjectEntryMatch = { readonly entry: FolderEntry } | { readonly ambiguous: readonly string[] } | null;

export function matchProjectEntry(entries: readonly FolderEntry[], segment: string, directory: boolean): ProjectEntryMatch {
  const folded = foldId(segment);
  const matches = entries.filter((entry) => entry.directory === directory && foldId(entry.name) === folded);
  if (matches.length === 0) return null;
  if (matches.length > 1) return { ambiguous: matches.map((entry) => entry.name).sort() };
  return { entry: matches[0]! };
}

function chunkCrcIssue(bytes: Uint8Array, view: DataView, offset: number, chunkEnd: number, type: string): string | null {
  const stored = view.getUint32(chunkEnd - 4, false);
  return stored === crc32(bytes.subarray(offset + 4, chunkEnd - 4)) ? null : `${type} chunk CRC mismatch`;
}

function inspectCanonicalArtworkPng(bytes: Uint8Array): { readonly width: number; readonly height: number } | { readonly issue: string } {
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

/**
 * The size lookup for source images. A project-relative `/` path is resolved one component at a
 * time under the project folder, each component matched with only A to Z folded whatever the
 * host's own casing rule. Two names that fold alike are ambiguous and reported, never resolved by
 * exact spelling or first position. `.` segments are harmless and skipped; an absolute path or one
 * with `..` is not project-relative and never resolves. A missing, unreadable or unsupported image
 * is `null`. Metadata comes from a stat or a bounded header read; the pixels, digest and chunk CRCs
 * are read only through `verify`, after the aggregate bounds accept the reference. Folder listings
 * and results are cached.
 */
function projectImageLookup(root: string): (path: string) => ImageSize | null {
  const listings = new Map<string, Map<string, FolderEntry[]>>();
  const results = new Map<string, ImageSize | null>();
  const list = (folder: string): Map<string, FolderEntry[]> => {
    let listing = listings.get(folder);
    if (listing === undefined) {
      listing = new Map();
      try {
        for (const entry of readdirSync(folder, { withFileTypes: true })) {
          if (!entry.isDirectory() && !entry.isFile()) continue;
          const key = foldId(entry.name);
          const bucket = listing.get(key);
          const item = { name: entry.name, directory: entry.isDirectory() };
          if (bucket === undefined) listing.set(key, [item]);
          else bucket.push(item);
        }
      } catch {
        listing = new Map();
      }
      listings.set(folder, listing);
    }
    return listing;
  };
  const resolveFile = (segments: readonly string[]): { readonly file: string } | { readonly issue: string } | null => {
    let folder = root;
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index]!;
      const last = index === segments.length - 1;
      const match = matchProjectEntry(list(folder).get(foldId(segment)) ?? [], segment, !last);
      if (match === null) return null;
      if ("ambiguous" in match) {
        return { issue: `project path ${segments.join("/")} is ambiguous: ${match.ambiguous.join(", ")} fold to the same name` };
      }
      folder = join(folder, match.entry.name);
    }
    return { file: folder };
  };
  return (path) => {
    if (path.startsWith("/") || path.includes("\\") || /^[A-Za-z]:/.test(path)) return null;
    const segments = path.split("/").filter((segment) => segment !== "" && segment !== ".");
    if (segments.length === 0 || segments.includes("..")) return null;
    const key = foldId(segments.join("/"));
    if (results.has(key)) return results.get(key)!;
    let size: ImageSize | null = null;
    const resolution = resolveFile(segments);
    if (resolution !== null && "issue" in resolution) {
      size = { width: 0, height: 0, issue: resolution.issue };
    } else if (resolution !== null) {
      const payload = /^\.tkr-artwork-pixels\/([a-f0-9]{64})\.png$/.exec(segments.join("/"));
      size = payload === null
        ? preflightRaster(resolution.file, path)
        : preflightManagedPayload(resolution.file, path, payload[1]!);
    }
    results.set(key, size);
    return size;
  };
}

/** Cheap payload metadata: a stat for the encoded size and a bounded header for any raster dimensions. */
function preflightManagedPayload(file: string, path: string, digest: string): ImageSize | null {
  try {
    const stat = statSync(file);
    if (!stat.isFile()) return null;
    if (stat.size > MAX_MANAGED_PNG_BYTES) return { width: 0, height: 0, issue: `managed PNG payload ${path} exceeds 128 MiB` };
    const prefix = readBoundedPrefix(file, MAX_HEADER_BYTES);
    const dimensions = "bytes" in prefix ? imageDimensions(prefix.bytes) : null;
    return {
      width: dimensions?.width ?? 0,
      height: dimensions?.height ?? 0,
      encodedBytes: stat.size,
      verify: () => verifyManagedPayload(file, path, digest),
    };
  } catch {
    return null;
  }
}

/** Cheap payload checks are done; read the accepted bytes whole for the digest, CRCs and pixels. */
function verifyManagedPayload(file: string, path: string, digest: string): ImageSize {
  const read = readBoundedFile(file, MAX_MANAGED_PNG_BYTES);
  if ("issue" in read) {
    const detail = read.issue === "too-large" ? "exceeds 128 MiB" : read.issue === "changed" ? "changed while being checked" : "could not be read";
    return { width: 0, height: 0, issue: `managed PNG payload ${path} ${detail}` };
  }
  const { bytes } = read;
  const encodedBytes = bytes.length;
  if (createHash("sha256").update(bytes).digest("hex") !== digest) {
    return { width: 0, height: 0, encodedBytes, issue: `managed PNG payload ${path} does not match its SHA-256 filename` };
  }
  const canonical = inspectCanonicalArtworkPng(bytes);
  if ("issue" in canonical) {
    return { width: 0, height: 0, encodedBytes, issue: `managed PNG payload ${path} is invalid: ${canonical.issue}` };
  }
  const decoded = decodeTexture(bytes, path);
  return decoded.ok
    ? { width: decoded.value.w, height: decoded.value.h, encodedBytes }
    : { width: 0, height: 0, encodedBytes, issue: `managed PNG payload ${path} is invalid: ${decoded.error.message}` };
}

/** Whether a prefix starts with one of the signatures `decodeTexture` knows. */
function hasImageSignature(bytes: Uint8Array): boolean {
  const startsWith = (signature: readonly number[]): boolean =>
    bytes.length >= signature.length && signature.every((byte, index) => bytes[index] === byte);
  return startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    || startsWith([0xff, 0xd8, 0xff]) || startsWith([0x42, 0x4d]) || startsWith([0x47, 0x49, 0x46, 0x38]);
}

/** Cheap raster metadata from a bounded header read; the pixels are decoded only after acceptance. */
function preflightRaster(file: string, path: string): ImageSize | null {
  const prefix = readBoundedPrefix(file, MAX_RASTER_HEADER_BYTES);
  if ("issue" in prefix) {
    return prefix.issue === "changed" ? { width: 0, height: 0, issue: `source image ${path} changed while being checked` } : null;
  }
  const dimensions = imageDimensions(prefix.bytes);
  // Recognized formats with a header beyond this bound are not decoded as a
  // preflight fallback: aggregate pixel limits must be checked before decoding.
  if (dimensions === null) return hasImageSignature(prefix.bytes)
    ? { width: 0, height: 0, issue: `source image ${path} has no dimensions in the bounded image header` }
    : null;
  return { width: dimensions.width, height: dimensions.height, verify: () => verifyRaster(file, path) };
}

function verifyRaster(file: string, path: string): ImageSize | null {
  try {
    const bytes = readFileSync(file);
    const decoded = decodeTexture(bytes, path);
    return decoded.ok
      ? { width: decoded.value.w, height: decoded.value.h, encodedBytes: bytes.length }
      : { width: 0, height: 0, encodedBytes: bytes.length, issue: `source image ${path} is unreadable: ${decoded.error.message}` };
  } catch {
    return null;
  }
}

export function runCli(argv: readonly string[]): CliResult {
  const parsed = parse(argv);
  if (!parsed.ok) {
    if (parsed.help) return { exitCode: 0, stdout: HELP, stderr: "" };
    return { exitCode: 2, stdout: "", stderr: `tkr-native-check: ${parsed.message}\n\n${HELP}` };
  }
  const root = resolve(parsed.folder);
  try {
    if (!statSync(root).isDirectory()) throw new Error("not a folder");
  } catch (error) {
    return { exitCode: 3, stdout: "", stderr: `tkr-native-check: cannot read the folder ${parsed.folder}: ${error instanceof Error ? error.message : String(error)}\n` };
  }
  let documents;
  try {
    documents = collectDocuments(root, parsed.config.documentExtensions);
  } catch (error) {
    return { exitCode: 3, stdout: "", stderr: `tkr-native-check: cannot read ${parsed.folder}: ${error instanceof Error ? error.message : String(error)}\n` };
  }
  const reports = [...checkDocuments(documents, parsed.config), ...checkProjectArtAssets(documents, projectImageLookup(root))];
  const exitCode = reports.length === 0 ? 0 : 1;
  if (parsed.json) {
    const result = { schema: RESULT_SCHEMA, documents: documents.length, problems: reports.length, reports };
    return { exitCode, stdout: `${JSON.stringify(result, null, 2)}\n`, stderr: "" };
  }
  const lines = reports.map(formatReport);
  return { exitCode, stdout: `${[...lines, describe(reports, documents.length)].join("\n")}\n`, stderr: "" };
}
