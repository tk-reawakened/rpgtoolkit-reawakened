// #4467 and T-83: the shared editor stylesheets shipped in `packages/editor-ui/src/` must reach every host. The browser
// editor, the browser service-worker shell, the VS Code extension, the packaged editor and the desktop editor each carry
// their own explicit asset list; one dropped entry is a 404 and an unstyled curator or image viewer, with no build error.
// These tests read the asset lists and fail if any stops naming the stylesheet. The viewer's own rules live in
// `tileset-browser.css` (the stylesheet every host ships for the workbench), so the guard names that file too.
//
// The lists are local to CLI build scripts, so there is nothing to import without moving build code. A quoted path
// literal ending in the stylesheet name is the entry itself; comments are stripped first so a commented-out entry
// cannot pass.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..", "..");

const STYLESHEETS = ["tileset-curation.css", "tileset-browser.css"];

/** Each host build script that must name the stylesheet, and what that host ships. */
const HOST_ASSET_LISTS = [
  {
    host: "browser editor",
    file: "tools/browser/bundles.mjs",
    because: "copyEditorStatics copies it next to the editor bundles",
  },
  {
    host: "browser service worker",
    file: "tools/browser/build.mjs",
    because: "the editor shell precache list must fetch it offline",
  },
  {
    host: "VS Code extension",
    file: "packages/host-vscode/build.mjs",
    because: "the extension copies it into its own dist",
  },
  {
    host: "packaged editor",
    file: "extensions/editor/build.mjs",
    because: "the packaged extension copies it from the VS Code dist",
  },
  {
    host: "desktop editor",
    file: "tools/desktop/build-editor.mjs",
    because: "the Electron shell copies it next to its renderer",
  },
];

/**
 * The quoted string literals in a script, with comments removed first.
 * Only literal entries count: a computed path cannot prove the build still ships the file.
 */
function quotedLiterals(source) {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  return [...withoutComments.matchAll(/(["'`])((?:\\.|(?!\1)[^\\])*)\1/g)].map((match) => match[2]);
}

for (const stylesheet of STYLESHEETS) {
  for (const { host, file, because } of HOST_ASSET_LISTS) {
    test(`${host} ships the ${stylesheet}`, () => {
      const literals = quotedLiterals(readFileSync(join(repoRoot, file), "utf8"));
      assert.ok(
        literals.some((literal) => literal === stylesheet || literal.endsWith(`/${stylesheet}`)),
        `${file} must include a string path ending in ${stylesheet} (${because}); #4467 showed the 404 without it`,
      );
    });
  }

  test(`the ${stylesheet} the hosts ship exists and has content`, () => {
    const css = readFileSync(join(repoRoot, "packages", "editor-ui", "src", stylesheet), "utf8");
    assert.ok(css.trim().length > 0, `packages/editor-ui/src/${stylesheet} must not be empty`);
  });
}

test("the stylesheet the hosts ship carries the image viewer's rules (T-83)", () => {
  // The viewer's CSS is appended to `tileset-browser.css` rather than given a file of its own, so the guard above
  // is what keeps it shipped. If those rules move, name the new file in STYLESHEETS in the same change.
  const css = readFileSync(join(repoRoot, "packages", "editor-ui", "src", "tileset-browser.css"), "utf8");
  assert.match(css, /\.tkr-image-viewer-stage\b/, "tileset-browser.css must style the viewer's stage");
  assert.match(css, /\.tkr-image-viewer-canvas\b/, "tileset-browser.css must style the viewer's canvas");
});
