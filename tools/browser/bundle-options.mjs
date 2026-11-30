
// The esbuild options every browser bundle shares (ADR 0015 decision 1; ADR 0025 decision 2): one IIFE, no runtime
// import(), no plugin. JSX is esbuild's built-in transform, the automatic runtime with `preact` as the import source,
// which is what `tsconfig.editor-ui.json` tells `tsc -b` (`jsx: react-jsx`, `jsxImportSource: preact`); the toolchain
// test fails if the two drift. The options only matter for `.tsx` files; other entries are unaffected.
//
// One decoder path is used by every player and editor host. ADR 0047 allows its bundled WebAssembly
// under the narrow `wasm-unsafe-eval` CSP directive; the decoder is G6-cleared.
// Desktop and measurement builds use the same real decoder.
export const bundleOptions = {
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  sourcemap: false,
  logLevel: "warning",
  jsx: "automatic",
  jsxImportSource: "preact",
};
