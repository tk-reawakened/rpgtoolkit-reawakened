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

type ImageSize = { readonly width: number; readonly height: number; readonly encodedBytes?: number; readonly issue?: string };
type FolderEntry = { readonly name: string; readonly directory: boolean };

const MAX_MANAGED_PNG_BYTES = 128 * 1024 * 1024;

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
    } else if (type === "IDAT") {
      sawIdat = true;
    } else if (type === "IEND") {
      if (length !== 0 || !sawIdat) return { issue: "IEND must follow one or more IDAT chunks" };
      if (chunkEnd !== bytes.length) return { issue: "PNG has bytes after IEND" };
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
 * host's own casing rule (an exact-case name wins when two fold alike). `.` segments are harmless
 * and skipped; an absolute path or one with `..` is not project-relative and never resolves. A
 * missing, unreadable or unsupported image is `null`. Folder listings and results are cached.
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
  const resolveFile = (segments: readonly string[]): string | null => {
    let folder = root;
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index]!;
      const last = index === segments.length - 1;
      const matches = (list(folder).get(foldId(segment)) ?? []).filter((entry) => entry.directory !== last);
      const match = matches.find((entry) => entry.name === segment) ?? matches.sort((left, right) => (left.name < right.name ? -1 : 1))[0];
      if (match === undefined) return null;
      folder = join(folder, match.name);
    }
    return folder;
  };
  return (path) => {
    if (path.startsWith("/") || path.includes("\\") || /^[A-Za-z]:/.test(path)) return null;
    const segments = path.split("/").filter((segment) => segment !== "" && segment !== ".");
    if (segments.length === 0 || segments.includes("..")) return null;
    const key = foldId(segments.join("/"));
    if (results.has(key)) return results.get(key)!;
    let size: ImageSize | null = null;
    const file = resolveFile(segments);
    if (file !== null) {
      try {
        const payload = /^\.tkr-artwork-pixels\/([a-f0-9]{64})\.png$/.exec(segments.join("/"));
        if (payload !== null) {
          const read = readBoundedFile(file, MAX_MANAGED_PNG_BYTES);
          if ("issue" in read) {
            const detail = read.issue === "too-large" ? "exceeds 128 MiB" : read.issue === "changed" ? "changed while being checked" : "could not be read";
            size = { width: 0, height: 0, issue: `managed PNG payload ${path} ${detail}` };
          } else {
            const { bytes } = read;
            const encodedBytes = bytes.length;
            if (createHash("sha256").update(bytes).digest("hex") !== payload[1]) {
              size = { width: 0, height: 0, encodedBytes, issue: `managed PNG payload ${path} does not match its SHA-256 filename` };
            } else {
              const canonical = inspectCanonicalArtworkPng(bytes);
              if ("issue" in canonical) {
                size = { width: 0, height: 0, encodedBytes, issue: `managed PNG payload ${path} is invalid: ${canonical.issue}` };
              } else {
                const decoded = decodeTexture(bytes, path);
                size = decoded.ok
                  ? { width: decoded.value.w, height: decoded.value.h, encodedBytes }
                  : { width: 0, height: 0, encodedBytes, issue: `managed PNG payload ${path} is invalid: ${decoded.error.message}` };
              }
            }
          }
        } else {
          const decoded = decodeTexture(readFileSync(file), path);
          if (decoded.ok) size = { width: decoded.value.w, height: decoded.value.h };
        }
      } catch {
        size = null;
      }
    }
    results.set(key, size);
    return size;
  };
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
