# ADR 0047 — Player and audio-capable editor webviews allow bundled WebAssembly

* **Status:** Accepted (2026-11-29); amended 2026-12-02 by the owner to allow the VS Code game player's one exact worklet URL ([amendment](#amendment-vs-code-worklet-url), [#3706](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3706)); scope clarified: the allowance applies only to decoder-bearing playback surfaces, not every editor webview. The owner chose to allow WebAssembly after asking whether the restriction came from VS Code or from this project; it came from this project.
* **Date:** 2026-11-29
* **Context documents:** [runners.md, CSP and the audio path](../spec/engine/runners.md#csp-and-banks), [audio-media.md, SoundFont layers](../spec/engine/audio-media.md#soundfont-layers), [0015](0015-web-build-and-test-toolchain.md), [0034](0034-tiered-dependency-licence-policy.md) (G6), [issue #1325](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1325)
* **Does not reopen:** the rest of each page's policy (`default-src`, script origins and nonces except the one URL the [amendment](#amendment-vs-code-worklet-url) adds, `connect-src`, `worker-src`), G6, or the choice of the host's decoder for compressed game audio ([ADR 0044](0044-media-import-contracts-and-tool-licensing.md#1-audio-import-profile))

## In plain terms

SF3 SoundFonts, which store their instrument samples compressed, can use the bundled decoder in player and audio-capable editor surfaces. Only pages and webviews that actually instantiate that decoder permit WebAssembly; ordinary editor and saved-tests webviews stay WebAssembly-free and keep their nonce-only script policy. JavaScript `unsafe-eval` remains forbidden.

## Context

* **The restriction is ours.** Each page or webview states its own Content Security Policy. The playback and decoder pages allow `'wasm-unsafe-eval'` only when they bundle the decoder. VS Code's game-player webview is one such surface; its ordinary editor, visual-authoring and saved-tests webviews are not and retain nonce-only script policies. VS Code does not impose this: an extension chooses each webview's policy.
* **How it started.** The Epic 6 audio contract said SF3 decoding was "believed to need `script-src 'wasm-unsafe-eval'`", marked **unverified**. When the browser player hit the resulting startup error (#1325), the fix kept "the intended security policy": the build replaced SpessaSynth's `stb-vorbis` decoder with a stub that refuses to decode, and a browser test now proves that no WebAssembly starts. Nobody decided that WebAssembly was unwanted; the strict default was carried forward.
* **Desktop already allows it.** `packages/runner-desktop/app/player.html` uses `script-src 'self' 'wasm-unsafe-eval'` and plays SF3 through the real decoder.
* **What `'wasm-unsafe-eval'` permits.** It lets a page compile and instantiate WebAssembly modules. It does not enable JavaScript `eval`, `new Function` or string timers (those need `'unsafe-eval'`), and it does not widen where scripts may load from. In this project the WebAssembly comes from bundled, licence-reviewed dependencies.
* **The cost of the restriction.** Without the decoder, compressed SF3 banks fail in browser, mobile and VS Code player paths and in the editor's audio audition; unrelated editor and saved-tests views do not need WebAssembly ([#3675](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3675), [#3676](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3676), [#3679](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3679), [#3680](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3680)).

## Decision

1. **Allow `'wasm-unsafe-eval'` only on decoder-bearing playback surfaces**: browser, mobile and desktop player pages, VS Code's game-player webview, and browser-editor audio audition. Do not add it to unrelated editor, visual-authoring or saved-tests webviews. Nothing else in those policies changes. `'unsafe-eval'` stays forbidden everywhere.
2. **Only bundled WebAssembly.** A decoder-bearing surface instantiates only WebAssembly that ships inside its own bundle, from a dependency that has cleared G6. Nothing downloads a module at run time, and the existing `connect-src` rules already block other origins.
3. **SF3 is supported in player surfaces.** Browser, mobile, desktop and VS Code game-player builds and browser-editor audio audition use the real `stb-vorbis` decoder. This does not mean every editor webview includes or permits WebAssembly. The stub and its build aliases are removed.
4. **The test checks the source, not the absence.** Browser player tests prove that WebAssembly instantiations come from the bundled decoder and that an SF3 bank plays; the WebAssembly-blocked ScriptProcessor fallback proves uncompressed SF2 remains audible without runtime WebAssembly. Build checks keep non-player editor and saved-tests webviews WebAssembly-free.
5. **A host that still cannot compile WebAssembly says so.** If a host blocks it anyway, SF3 there reports that the bank cannot be loaded, and SF2 keeps working. It is never silent.

## What this ADR does not decide

* Other bank formats SpessaSynth can read, such as DLS or `.sfogg`. The bank-validation rule that requires a RIFF `sfbk` file still applies.
* Using WebAssembly codecs for compressed game audio. ADR 0044 chose the host's own decoder, and that stands.
* Any new WebAssembly dependency. Each one still needs its own G6 review.

## Consequences

**Positive**

* SF3 decoding is available in the intended player and audio-audition surfaces; ordinary editor and saved-tests webviews keep their strict, WebAssembly-free policy.
* One decoder path for player bundles; no stub to maintain.
* Any additional bundled WebAssembly feature still needs G6 review and a surface-specific CSP review; this ADR grants no blanket allowance to editor webviews.

**Negative**

* The named playback pages accept a slightly wider policy. The allowance is limited to code shipped and reviewed for those surfaces; script origins (apart from the one URL in the amendment below) and `connect-src` are unchanged, and non-playback webviews remain strict.
* Browser bundles that include the decoder grow by its size.

**Follow-up work**

* The implementation story must prove SF3 playback and decoder provenance in each intended player surface. Native mobile playback remains unverified until actual device/emulator audio output is observed; a silent emulator or Chromium test does not satisfy that acceptance evidence.

<a id="amendment-vs-code-worklet-url"></a>
## Amendment (2026-12-02): the VS Code game player's worklet URL

**In plain terms.** Game music in VS Code now runs on the same audio worklet as the other players, instead of an older,
slower fallback. To make that work, the game-player webview may load one more script: the extension's own shipped
`dist/audio-worklet.js`, named by its exact path. No other file is allowed.

**Context.** Every other player loads its worklet from its own origin, which `script-src 'self'` already allows. A VS
Code webview's resources are served from a different origin than the webview document, and the game player's
nonce-only `script-src` did not allow that origin, so `audioWorklet.addModule` always failed with `AbortError` and the
player always used the ScriptProcessor fallback ([#3706](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3706)).
Chromium raises no CSP violation event for a blocked worklet, which hid the cause. A worklet cannot carry a nonce or
integrity metadata, so neither the existing nonce nor a hash can allow it.

**Options considered.**

| Option | What it allows besides the worklet | Outcome |
|---|---|---|
| Keep the ScriptProcessor fallback | nothing | Rejected: a permanent second audio path in VS Code (main thread, 2048-frame buffer) that does not match the other players |
| Add `webview.cspSource` | every file the resource origin serves; on desktop VS Code it is a wildcard host on a third-party CDN | Rejected: it turns the strict nonce-only policy into a host allowlist |
| Fetch the worklet and load it from a `blob:` URL | any script text the page turns into a blob | Rejected: close to `eval` |
| `'strict-dynamic'` | any script that trusted code inserts, from any origin | Rejected |
| **The exact worklet path** | nothing on the resource host: a path that does not end in `/` matches only that file. Where VS Code's host pattern must be used (below), the same path on another host that pattern covers | **Accepted** |

**Decision.**

1. The VS Code game-player webview's `script-src` is `'nonce-…' 'wasm-unsafe-eval'` plus exactly one source: the
   exact path of the extension's `dist/audio-worklet.js` as `asWebviewUri` gives it, without its query or fragment,
   under the URL's own host. Desktop VS Code's resource host (`file+.vscode-resource.vscode-cdn.net`) cannot be
   written in CSP because `+` is not a CSP host character, so there the host part is the matching host pattern from
   `webview.cspSource` (`https://*.vscode-cdn.net`). The path stays exact in both cases.
2. No source without that exact path is added: not the bare resource origin, `blob:`, `data:`, other URLs or
   `'strict-dynamic'`. A path containing ASCII whitespace, `;`, `,` or `'`, or a URL that no `cspSource` entry matches,
   is refused; the page then keeps the nonce-only policy and the fallback.
3. No other webview changes. Ordinary editor, visual-authoring and saved-tests webviews keep their nonce-only
   `script-src`; browser, mobile and desktop players keep `'self'`.
4. Tests prove that the worklet loads and creates its node in the real VS Code webview, that SF3 and SF2 play through
   it with bank and decoder provenance, and that another shipped script on the same resource origin is still blocked.

**Consequences.** The game-player webview gains one script source, which is a file this project builds, licence-checks
and pins by decoder digest. An attacker who could already inject markup into the player could load
that file again, which only registers our audio processor. On desktop VS Code the wildcard host part also matches the
same path on other `vscode-cdn.net` hosts; that path is the user's local extension-install path, which those hosts do
not serve. This residual is accepted. The ScriptProcessor fallback stays as the path for hosts
where `addModule` still fails. The specification is
[runners.md, the VS Code worklet URL](../spec/engine/runners.md#vscode-worklet-url).
