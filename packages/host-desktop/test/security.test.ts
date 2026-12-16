import assert from "node:assert/strict";
import { resolve, sep } from "node:path";
import test from "node:test";

import { ABOUT_LINKS } from "@tk-reawakened/editor-ui";

import {
  CONTENT_SECURITY_POLICY,
  PLAYER_CONTENT_SECURITY_POLICY,
  PLAYER_SECURITY_HEADERS,
  MAX_PATH_LENGTH,
  MAX_PAYLOAD_BYTES,
  SECURITY_HEADERS,
  appAssetPath,
  isAllowedAboutLink,
  isAllowedPermission,
  isEditorDocumentUrl,
  projectSegments,
  validateFsRequest,
  validateProjectRequest,
} from "../src/security.ts";

const PROJECT = "desktop:abc";
// The resolver joins with the host's separator, so the fixture root must be a host path: on Windows a bare POSIX string
// would not match the joined result even though the production root comes from `__dirname` and is native already.
const APP_ROOT = resolve("/srv/tkr/app/renderer");

test("the About shell bridge allows only exact published destinations", () => {
  for (const url of Object.values(ABOUT_LINKS)) assert.equal(isAllowedAboutLink(url), true, url);
  for (const url of [
    "https://example.com/",
    `${ABOUT_LINKS.license}?redirect=https://example.com/`,
    `${ABOUT_LINKS.codicons}/../other`,
    "javascript:alert(1)",
    null,
    7,
  ]) assert.equal(isAllowedAboutLink(url), false, String(url));
});

/** A request the page is allowed to send, changed per case. */
function request(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { op: "read", projectId: PROJECT, path: "Main/game.gam", ...overrides };
}

test("project paths are project-relative with no escape or hidden meaning", () => {
  for (const path of ["Main/game.gam", "a", "a.b/c-d_e", "gonzo/games/one"]) {
    assert.notEqual(projectSegments(path, false), null, path);
  }
  assert.deepEqual(projectSegments("", true), []);
  assert.equal(projectSegments("", false), null);

  for (const path of [
    ".",
    "..",
    "a/../b",
    "a/./b",
    "a//b",
    "a/",
    "/etc/passwd",
    "//server/share",
    "\\windows\\system32",
    "a\\b",
    "a\0b",
    "a\nb",
    "a".repeat(MAX_PATH_LENGTH + 1),
  ]) {
    assert.equal(projectSegments(path, false), null, JSON.stringify(path));
  }
  for (const value of [null, undefined, 5, {}, []]) {
    assert.equal(projectSegments(value, true), null);
  }
});

test("the Windows rules are decided by the platform parameter, not the host", () => {
  // A colon names a drive or an alternate data stream, and Win32 drops a trailing dot or space.
  for (const path of ["file.txt:stream", "C:", "C:/Users", "dir./x", "dir /x", "a<b", "a|b", "a?b", "a*b"]) {
    assert.equal(projectSegments(path, false, "win32"), null, path);
  }
  assert.notEqual(projectSegments("file.txt:stream", false, "linux"), null);
  assert.notEqual(projectSegments("Main/game.gam", false, "win32"), null);
});

test("an app:// URL resolves only a bundled asset inside the renderer folder", () => {
  const inside = (url: string): string => {
    const asset = appAssetPath(APP_ROOT, url);
    assert.equal(asset.ok, true, url);
    const file = asset.ok ? asset.file : "";
    assert.equal(file.startsWith(`${APP_ROOT}${sep}`), true, url);
    return file;
  };
  assert.equal(inside("app://editor/index.html"), resolve(APP_ROOT, "index.html"));
  assert.equal(inside("app://editor/"), resolve(APP_ROOT, "index.html"));
  assert.equal(inside("app://editor/renderer.js"), resolve(APP_ROOT, "renderer.js"));
  const player = appAssetPath(APP_ROOT, "app://player/index.html", "player");
  assert.equal(player.ok, true);
  if (player.ok) assert.equal(player.file, resolve(APP_ROOT, "index.html"));
  assert.equal(appAssetPath(APP_ROOT, "app://editor/index.html", "player").ok, false);
  assert.equal(appAssetPath(APP_ROOT, "app://player.evil/index.html", "player").ok, false);

  for (const url of [
    "https://editor/index.html",
    "app://other/index.html",
    "app://user:pass@editor/index.html",
    "app://editor:8443/index.html",
    "app://editor/a%2f..%2f..%2fpackage.json",
    "app://editor/%00index.html",
    "app://editor/%5c..%5cpackage.json",
    "app://editor//etc/passwd",
    "app://editor/C:/secret",
    "not a url",
  ]) {
    assert.equal(appAssetPath(APP_ROOT, url).ok, false, url);
  }
  // What the URL parser has already folded to `..` still cannot leave the folder.
  const folded = appAssetPath(APP_ROOT, "app://editor/%2e%2e/%2e%2e/package.json");
  if (folded.ok) assert.equal(folded.file.startsWith(`${APP_ROOT}${sep}`), true);
});

test("only the editor document may drive the page, and only the clipboard is granted", () => {
  for (const url of ["app://editor/index.html", "app://editor/index.html?tab=1", "app://editor/index.html#board"]) {
    assert.equal(isEditorDocumentUrl(url), true, url);
  }
  for (const url of [
    "app://editor/",
    "app://editor/other.html",
    "app://editor.evil/index.html",
    "app://editor@evil/index.html",
    "app://editor:8080/index.html",
    "https://editor/index.html",
    "about:blank",
  ]) {
    assert.equal(isEditorDocumentUrl(url), false, url);
  }

  assert.equal(isAllowedPermission("clipboard-read", "app://editor/index.html"), true);
  assert.equal(isAllowedPermission("clipboard-sanitized-write", "app://editor"), true);
  assert.equal(isAllowedPermission("geolocation", "app://editor/index.html"), false);
  assert.equal(isAllowedPermission("media", "app://editor/index.html"), false);
  assert.equal(isAllowedPermission("clipboard-read", "https://editor/index.html"), false);
});

test("every allowed operation passes the schema and the bound project", () => {
  const allowed: readonly Record<string, unknown>[] = [
    { op: "list", projectId: PROJECT, path: "" },
    { op: "list", projectId: PROJECT, path: "Main" },
    { op: "read", projectId: PROJECT, path: "Main/game.gam" },
    { op: "readLink", projectId: PROJECT, path: "Main/link" },
    { op: "readBounded", projectId: PROJECT, path: "Main/game.gam", maxBytes: 0 },
    { op: "readBounded", projectId: PROJECT, path: "Main/game.gam", maxBytes: 4096 },
    { op: "write", projectId: PROJECT, path: "Main/game.gam", bytes: new Uint8Array(0) },
    { op: "createFolder", projectId: PROJECT, path: "Art" },
    { op: "stat", projectId: PROJECT, path: "" },
    { op: "delete", projectId: PROJECT, path: "Art/old.png" },
    { op: "rename", projectId: PROJECT, path: "a.png", to: "b.png" },
  ];
  for (const value of allowed) {
    const checked = validateFsRequest(value, PROJECT);
    assert.equal(checked.ok, true, JSON.stringify(value));
    if (checked.ok) assert.equal(checked.request.op, value.op);
  }
});

test("malformed, unknown, foreign and oversized file requests are refused", () => {
  const code = (value: unknown, projectId: string | null = PROJECT): string => {
    const checked = validateFsRequest(value, projectId);
    return checked.ok ? "ok" : checked.code;
  };

  for (const value of [null, undefined, [], "read", 5, {}, request({ op: "exec" }), request({ op: "../read" })]) {
    assert.equal(code(value), "invalid-request", JSON.stringify(value));
  }
  // An extra field, a missing one, or a wrong type is not silently ignored.
  assert.equal(code(request({ extra: 1 })), "invalid-request");
  assert.equal(code(request({ path: undefined })), "invalid-request");
  assert.equal(code(request({ path: 5 })), "invalid-request");
  assert.equal(code({ op: "read", path: "a" }), "invalid-request");
  assert.equal(code({ op: "read", projectId: PROJECT }), "invalid-request");
  assert.equal(code(request({ projectId: 5 })), "invalid-request");
  assert.equal(code(request({ projectId: "desktop:other" })), "unavailable");
  assert.equal(code(request(), null), "unavailable");
  assert.equal(code(request({ path: "../outside/secret.txt" })), "invalid-path");
  assert.equal(code(request({ path: "/etc/passwd" })), "invalid-path");
  assert.equal(code({ op: "read", projectId: PROJECT, path: "" }), "invalid-path");
  assert.equal(code({ op: "rename", projectId: PROJECT, path: "a", to: "../b" }), "invalid-path");
  assert.equal(code({ op: "write", projectId: PROJECT, path: "a", bytes: "text" }), "invalid-request");
  for (const maxBytes of [-1, 1.5, "10", Number.MAX_SAFE_INTEGER + 1, MAX_PAYLOAD_BYTES + 1]) {
    assert.equal(code({ op: "readBounded", projectId: PROJECT, path: "a", maxBytes }), "invalid-request", String(maxBytes));
  }
  // The validator is the last check before the main process touches the bytes; a view that reports an oversized length
  // must be refused without allocating the payload twice.
  const oversized = new Uint8Array(0);
  Object.defineProperty(oversized, "byteLength", { value: MAX_PAYLOAD_BYTES + 1 });
  assert.equal(code({ op: "write", projectId: PROJECT, path: "a", bytes: oversized }), "invalid-request");
});

test("the editor permits only the isolated player while its policy keeps packaged assets and workers", () => {
  assert.match(CONTENT_SECURITY_POLICY, /(^|; )default-src 'none'(;|$)/);
  assert.match(CONTENT_SECURITY_POLICY, /script-src 'self'/);
  assert.match(CONTENT_SECURITY_POLICY, /style-src 'self' 'unsafe-inline'/);
  assert.match(CONTENT_SECURITY_POLICY, /font-src 'self'/);
  assert.match(CONTENT_SECURITY_POLICY, /worker-src 'self'/);
  assert.ok(CONTENT_SECURITY_POLICY.split("; ").includes("frame-src app://player/index.html"));
  assert.doesNotMatch(CONTENT_SECURITY_POLICY, /unsafe-eval|https?:|blob:/);
  assert.match(PLAYER_CONTENT_SECURITY_POLICY, /script-src 'self' 'wasm-unsafe-eval'/);
  assert.match(PLAYER_CONTENT_SECURITY_POLICY, /connect-src 'self'/);
  assert.match(PLAYER_CONTENT_SECURITY_POLICY, /worker-src 'self' blob:/);
  assert.match(PLAYER_CONTENT_SECURITY_POLICY, /frame-ancestors app:\/\/editor/);
  assert.match(PLAYER_CONTENT_SECURITY_POLICY, /frame-src 'none'/);
  assert.equal(SECURITY_HEADERS["content-security-policy"], CONTENT_SECURITY_POLICY);
  assert.equal(PLAYER_SECURITY_HEADERS["content-security-policy"], PLAYER_CONTENT_SECURITY_POLICY);

  assert.equal(SECURITY_HEADERS["x-content-type-options"], "nosniff");
});

test("a watch or save-window request names exactly its fields, the bound project and a project path", () => {
  const check = (value: unknown, id: string | null = "p") => {
    const result = validateProjectRequest(value, id, ["projectId", "suggested"]);
    return result.ok ? "ok" : result.code;
  };
  assert.equal(check({ projectId: "p", suggested: "Misc/a.anm" }), "ok");
  assert.equal(check({ projectId: "p", suggested: "../a.anm" }), "invalid-path");
  assert.equal(check({ projectId: "other", suggested: "a" }), "unavailable");
  assert.equal(check({ projectId: "p", suggested: "a" }, null), "unavailable");
  for (const value of [null, [], { projectId: "p" }, { projectId: "p", suggested: 1 }, { projectId: "p", suggested: "a", extra: true }]) {
    assert.equal(check(value), "invalid-request");
  }
  assert.equal(validateProjectRequest({ projectId: "p" }, "p", ["projectId"]).ok, true);
});
