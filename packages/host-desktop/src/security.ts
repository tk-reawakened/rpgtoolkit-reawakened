// The desktop editor's process boundary, expressed as data instead of as callbacks: which document may drive the page,
// which URL it may navigate to, which permission it may ask for, which file request it may send, and which bundled file
// an `app://` URL names.
//
// Every decision here is a pure function, so the boundary is attacked in ordinary unit tests without launching Electron;
// `main.ts` applies the same decisions to the running window, and `tools/desktop/editor-security.spec.ts` proves them in
// the real application.

import { resolve, sep } from "node:path";

import { ABOUT_LINKS } from "@tk-reawakened/editor-ui";

import type { FsRequest } from "./ipc.ts";

/** The editor and isolated player origins. */
export const EDITOR_ORIGIN = "app://editor";
export const PLAYER_ORIGIN = "app://player";
export const PLAYER_DOCUMENT_URL = `${PLAYER_ORIGIN}/index.html`;

/** The one document the window loads. In-page navigation may add a query or a fragment. */
export const EDITOR_DOCUMENT_URL = `${EDITOR_ORIGIN}/index.html`;
const allowedAboutLinks: ReadonlySet<string> = new Set(Object.values(ABOUT_LINKS));

/** Only the fixed links rendered by the About dialog may leave the editor through the shell. */
export function isAllowedAboutLink(value: unknown): value is string {
  return typeof value === "string" && allowedAboutLinks.has(value);
}


/**
 * The editor-page policy. The standalone Monaco exception from ADR 0029 allows own-origin inline styles and fonts;
 * scripts remain self-only, and only packaged same-origin workers are permitted. `main.ts` separately refuses
 * service-worker requests, and `frame-src` permits only the separately isolated packaged player.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "img-src 'self' data:",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "connect-src 'none'",
  "object-src 'none'",
  `frame-src ${PLAYER_DOCUMENT_URL}`,
  "worker-src 'self'",
  "child-src 'none'",
  "manifest-src 'none'",
].join("; ");

/** The editor's child player uses the runner's narrow decoder-WASM exception and bundled worker/audio assets. */
export const PLAYER_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors app://editor",
  "img-src 'self' data: blob:",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "object-src 'none'",
  "frame-src 'none'",
  "worker-src 'self' blob:",
  "child-src 'none'",
  "manifest-src 'none'",
].join("; ");

const securityHeaders = (policy: string): Readonly<Record<string, string>> => ({
  "content-security-policy": policy,
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
});

/** Headers every editor response carries. */
export const SECURITY_HEADERS = securityHeaders(CONTENT_SECURITY_POLICY);
export const PLAYER_SECURITY_HEADERS = securityHeaders(PLAYER_CONTENT_SECURITY_POLICY);

/** A project path is bounded, so one request cannot ask the main process to walk an enormous name. */
export const MAX_PATH_LENGTH = 4096;
export const MAX_PATH_SEGMENTS = 256;

/** One IPC file request may carry at most this many bytes, for a write or for a bounded read's limit. */
export const MAX_PAYLOAD_BYTES = 256 * 1024 * 1024;

/**
 * The segments of a project-relative path, or `null` when it is not one. `""` is the project root, and only the calls
 * that accept it pass `allowRoot`.
 *
 * `platform` is a parameter so the Windows rules (a colon names a drive or an alternate data stream; a trailing dot or
 * space is dropped by Win32) are proved on every host rather than only where the test runs.
 */
export function projectSegments(
  path: unknown,
  allowRoot: boolean,
  platform: NodeJS.Platform = process.platform,
): readonly string[] | null {
  if (typeof path !== "string") return null;
  if (path === "") return allowRoot ? [] : null;
  if (path.length > MAX_PATH_LENGTH) return null;
  // A backslash is Windows' separator and never a project path's, and a control character (NUL included) ends a host
  // path early or hides the rest of it.
  if (path.includes("\\") || /[\u0000-\u001f\u007f]/.test(path)) return null;
  const parts = path.split("/");
  if (parts.length > MAX_PATH_SEGMENTS) return null;
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
  if (platform === "win32") {
    if (parts.some((part) => /[<>:"|?*]/.test(part) || part.endsWith(".") || part.endsWith(" "))) return null;
  }
  return parts;
}

/** The parsed URL when it belongs to the editor's `app://editor` origin, or `null`. */
function editorUrl(url: string): URL | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "app:" && parsed.host === "editor" && parsed.username === "" && parsed.password === "" && parsed.port === ""
      ? parsed
      : null;
  } catch {
    return null;
  }
}

/** Whether `url` is the editor document itself, ignoring a query or fragment from in-page navigation. */
export function isEditorDocumentUrl(url: string): boolean {
  return editorUrl(url)?.pathname === "/index.html";
}
/** Whether an IPC invocation came from the top-level editor document in the current live window. */
export function isTrustedEditorIpcSender(
  frame: { readonly url: string; readonly parent: unknown } | null,
  senderWindow: object | null,
  mainWindow: object | null,
  senderWindowDestroyed: boolean,
): boolean {
  return frame !== null && frame.parent === null && isEditorDocumentUrl(frame.url)
    && senderWindow !== null && senderWindow === mainWindow && !senderWindowDestroyed;
}

const CLIPBOARD_PERMISSIONS: Readonly<Record<string, true>> = {
  "clipboard-read": true,
  "clipboard-sanitized-write": true,
};

/** The editor page may use the clipboard for copy and paste on boards and in forms; no other permission is granted. */
export function isAllowedPermission(permission: string, requestingUrl: string): boolean {
  return CLIPBOARD_PERMISSIONS[permission] === true && editorUrl(requestingUrl) !== null;
}

/**
 * The bundled file an `app://editor/...` request names, or a refusal. The path is decoded before its segments are
 * checked, so an encoded `..`, an encoded separator or an encoded NUL is refused instead of becoming a host path.
 */
export function appAssetPath(
  root: string,
  requestUrl: string,
  host: "editor" | "player" = "editor",
): { readonly ok: true; readonly file: string } | { readonly ok: false } {
  let url: URL;
  try {
    url = new URL(requestUrl);
  } catch {
    return { ok: false };
  }
  if (url.protocol !== "app:" || url.host !== host || url.username !== "" || url.password !== "" || url.port !== "") {
    return { ok: false };
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return { ok: false };
  }
  if (pathname === "/") pathname = "/index.html";
  if (!pathname.startsWith("/")) return { ok: false };
  const parts = pathname.slice(1).split("/");
  if (parts.length > MAX_PATH_SEGMENTS) return { ok: false };
  if (parts.some((part) => part === "" || part === "." || part === ".." || part.length > MAX_PATH_LENGTH
    || part.includes("\\") || part.includes("\0") || part.includes(":"))) {
    return { ok: false };
  }
  const file = resolve(root, ...parts);
  return file.startsWith(`${root}${sep}`) ? { ok: true, file } : { ok: false };
}

/** What the page asked for, or why it is refused. */
export type FsRequestCheck =
  | { readonly ok: true; readonly request: FsRequest }
  | { readonly ok: false; readonly code: "invalid-request" | "invalid-path" | "unavailable"; readonly message: string };

const OPERATIONS: Readonly<Record<FsRequest["op"], { readonly fields: readonly string[]; readonly root: boolean }>> = {
  list: { fields: ["op", "projectId", "path"], root: true },
  read: { fields: ["op", "projectId", "path"], root: false },
  readLink: { fields: ["op", "projectId", "path"], root: false },
  readBounded: { fields: ["op", "projectId", "path", "maxBytes"], root: false },
  write: { fields: ["op", "projectId", "path", "bytes"], root: false },
  createFolder: { fields: ["op", "projectId", "path"], root: false },
  stat: { fields: ["op", "projectId", "path"], root: true },
  delete: { fields: ["op", "projectId", "path"], root: false },
  rename: { fields: ["op", "projectId", "path", "to"], root: false },
};

const malformed = () => ({ ok: false, code: "invalid-request", message: "Malformed file request." }) as const;
const invalidPath = (path: unknown) => ({
  ok: false,
  code: "invalid-path",
  message: `Invalid project path: ${String(path)}`,
}) as const;
const unavailable = () => ({
  ok: false,
  code: "unavailable",
  message: "The document's project is unavailable.",
}) as const;

/** The result of checking a request that is not a file operation. */
export type ProjectRequestCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: "invalid-request" | "invalid-path" | "unavailable"; readonly message: string };

/**
 * Checks a watch or save-window request: exactly `fields`, all strings, for the bound project. `suggested`, when asked
 * for, must be a project path.
 */
export function validateProjectRequest(
  value: unknown,
  projectId: string | null,
  fields: readonly ("projectId" | "suggested")[],
): ProjectRequestCheck {
  if (projectId === null) return unavailable();
  if (typeof value !== "object" || value === null || Array.isArray(value)) return malformed();
  const request = value as Record<string, unknown>;
  if (Object.keys(request).length !== fields.length || !fields.every((field) => typeof request[field] === "string")) {
    return malformed();
  }
  if (request.projectId !== projectId) return unavailable();
  if (fields.includes("suggested") && projectSegments(request.suggested, false) === null) return invalidPath(request.suggested);
  return { ok: true };
}

/**
 * Checks one IPC file request against the operation's exact shape and the project this window may touch. Nothing is
 * coerced: an unknown operation, a missing or extra field, a wrong type, an over-long path or an oversized payload is
 * refused with a typed error, and the project binding is the one held when the request arrived.
 */
export function validateFsRequest(value: unknown, projectId: string | null): FsRequestCheck {
  if (projectId === null) return unavailable();
  if (typeof value !== "object" || value === null || Array.isArray(value)) return malformed();
  const request = value as Record<string, unknown>;
  if (typeof request.op !== "string" || !Object.hasOwn(OPERATIONS, request.op)) return malformed();
  const op = request.op as FsRequest["op"];
  const shape = OPERATIONS[op];
  const fields = Object.keys(request);
  if (fields.length !== shape.fields.length || !shape.fields.every((field) => Object.hasOwn(request, field))) {
    return malformed();
  }
  if (typeof request.projectId !== "string") return malformed();
  if (request.projectId !== projectId) return unavailable();
  if (typeof request.path !== "string") return malformed();
  if (projectSegments(request.path, shape.root) === null) return invalidPath(request.path);
  switch (op) {
    case "readBounded": {
      const maxBytes = request.maxBytes;
      if (typeof maxBytes !== "number" || !Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > MAX_PAYLOAD_BYTES) {
        return malformed();
      }
      break;
    }
    case "write": {
      const bytes = request.bytes;
      if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_PAYLOAD_BYTES) return malformed();
      break;
    }
    case "rename":
      if (typeof request.to !== "string") return malformed();
      if (projectSegments(request.to, false) === null) return invalidPath(request.to);
      break;
    default:
      break;
  }
  // The exact-field check above means the object already has the shape of this operation.
  return { ok: true, request: request as unknown as FsRequest };
}
