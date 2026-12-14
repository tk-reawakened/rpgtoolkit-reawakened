// Flat ESLint config for the workspace (docs/guardrails.md G1–G3, AD-13, AD-24, AD-6).
//
// Scope of the rules below:
//   * G1 (step-machine VM)        -> packages/core/src/script/**
//   * G2, G3, AD-13, AD-24, AD-6   -> packages/core/src/**
//
// The script scope is a superset of the core scope, so the two configs below
// compose the shared restriction lists rather than overriding one another.
// Inline configuration is refused outright (`noInlineConfig`) and the
// violation fixtures under packages/core/test/fixtures/** are ignored here;
// the core lint-rule test lints their contents against these same rules.
import { builtinModules } from "node:module";
import { guardrails } from "./tools/eslint-plugin-guardrails/index.js";
import tseslint from "typescript-eslint";

const sourceFiles = ["**/*.{ts,tsx,mts,cts}"];
const coreSourceFiles = ["packages/core/src/**/*.{ts,tsx,mts,cts}"];
const scriptSourceFiles = ["packages/core/src/script/**/*.{ts,tsx,mts,cts}"];
// The editor reaches a host only through platform-services (G2 rule 4): guard the whole packages.
const editorFiles = ["packages/editor-ui/**/*.{ts,tsx,mts,cts}", "packages/editor-model/**/*.{ts,tsx,mts,cts}"];
const editorSourceFiles = ["packages/editor-ui/src/**/*.{ts,tsx,mts,cts}", "packages/editor-model/src/**/*.{ts,tsx,mts,cts}"];
const renderFiles = ["packages/render-*/src/**/*.{ts,tsx,mts,cts}", "packages/runner-*/src/render/**/*.{ts,tsx,mts,cts}"];
const rendererPackageFiles = ["packages/render-*/src/**/*.{ts,tsx,mts,cts}"];

// Host environments `core` must never touch (G2 rule 1) plus the sources of
// non-determinism (G3 rule 1/4) and console logging (AD-24).
const bannedGlobals = [
  // DOM / browser
  "window",
  "document",
  "navigator",
  "location",
  "history",
  "screen",
  "fetch",
  "localStorage",
  "sessionStorage",
  "indexedDB",
  "caches",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "requestIdleCallback",
  "cancelIdleCallback",
  "alert",
  "confirm",
  "prompt",
  "getComputedStyle",
  "matchMedia",
  "XMLHttpRequest",
  "WebSocket",
  "Worker",
  "SharedWorker",
  "EventSource",
  "Image",
  "Audio",
  "HTMLElement",
  "HTMLCanvasElement",
  "HTMLImageElement",
  "HTMLVideoElement",
  "OffscreenCanvas",
  "createImageBitmap",
  "atob",
  "btoa",
  // Node
  "process",
  "Buffer",
  "global",
  "__dirname",
  "__filename",
  "require",
  "module",
  "exports",
  "setTimeout",
  "clearTimeout",
  "setInterval",
  "clearInterval",
  "setImmediate",
  "clearImmediate",
  "queueMicrotask",
  // determinism and diagnostics
  "Date",
  "performance",
  "Intl",
  "console",
].map((name) => ({
  name,
  message: `G2/G3/AD-24: \`${name}\` is banned in core; core takes a port instead.`,
}));

// G1 rule 4: script threads are statuses and plain data, never async machinery.
const scriptVmGlobals = [
  { name: "Promise", message: "G1.4: the VM yields statuses; it never uses Promises." },
  { name: "queueMicrotask", message: "G1.4: the VM has no microtask scheduling." },
];

const scriptVmSyntax = [
  {
    selector:
      ":matches(FunctionDeclaration, FunctionExpression, ArrowFunctionExpression)[generator=true]",
    message: "G1.4: script threads are not generators.",
  },
  {
    selector:
      ":matches(FunctionDeclaration, FunctionExpression, ArrowFunctionExpression)[async=true]",
    message: "G1.4: script threads are not async functions.",
  },
  { selector: "AwaitExpression", message: "G1.4: the VM yields statuses; it never awaits." },
  { selector: "ForOfStatement[await=true]", message: "G1.4: the VM never uses `for await`." },
];

// Node's built-in module list includes subpath modules such as `fs/promises`
// and explicit `node:` names (including modules without a bare-name alias).
const bareBuiltins = builtinModules.filter((name) => !name.startsWith("node:"));

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const alternation = (names) => names.map(escapeRegExp).join("|");

// Match exact bare built-ins and the complete explicit `node:` namespace.
// The identical anchored matcher is used for static and dynamic imports.
const nodeBuiltinSource = `^(?:${alternation(bareBuiltins)}|node:.+)$`;
const nodeBuiltinDynamic = nodeBuiltinSource.replaceAll("/", "\\/");

// AD-6: core imports `fflate/browser` and only its synchronous APIs.
const fflateAsyncExports = [
  // Callback/worker-backed functions.
  "compress",
  "decompress",
  "deflate",
  "gzip",
  "gunzip",
  "inflate",
  "unzip",
  "unzlib",
  "zip",
  "zlib",
  // Worker-backed streaming classes (`esm/browser.d.ts` in fflate 0.8.3).
  "AsyncCompress",
  "AsyncDeflate",
  "AsyncInflate",
  "AsyncGzip",
  "AsyncGunzip",
  "AsyncZlib",
  "AsyncUnzlib",
  "AsyncDecompress",
  "AsyncZipDeflate",
  "AsyncZipInflate",
  "AsyncUnzipInflate",
];

const g2Syntax = [
  {
    // AD-13: `Math` is an allowlist. `random` is handled below.
    selector:
      "MemberExpression[object.name='Math'][property.name!=/^(abs|ceil|floor|round|trunc|sign|min|max|fround|imul|clz32|sqrt|random)$/]",
    message:
      "AD-13: only the allowlisted Math members are exact; use core/fmath for the rest.",
  },
  {
    selector: "BinaryExpression[operator='**']",
    message: "AD-13: `**` is implementation-approximated; use core/fmath.pow.",
  },
  {
    selector: "AssignmentExpression[operator='**=']",
    message: "AD-13: `**=` is implementation-approximated; use core/fmath.pow.",
  },
  {
    selector: "MemberExpression[property.name=/^toLocale/]",
    message: "G3.4: locale-sensitive APIs are banned in core.",
  },
  {
    selector: `ImportExpression[source.value=/${nodeBuiltinDynamic}/]`,
    message: "G2.1: core must not import Node built-ins.",
  },
  {
    // `no-restricted-imports` does not visit an ImportExpression, so the fflate and workspace-package bans need a
    // selector of their own or `await import("fflate")` slips past both rules.
    selector: "ImportExpression[source.value=/^fflate(?:\\/(?!browser$).*)?$/]",
    message: "AD-6: core may import only the `fflate/browser` sync APIs.",
  },
  {
    selector: "ImportExpression[source.value=/^@tk-reawakened\\//]",
    message: "G2.3: core must not import other workspace packages.",
  },
];

// Rule options factored out so the script scope composes the same restrictions.
const restrictedImports = [
  "error",
  {
    paths: [
      {
        name: "fflate/browser",
        importNames: fflateAsyncExports,
        message: "AD-6: core uses only the synchronous fflate APIs.",
      },
    ],
    patterns: [
      // The only allowed fflate specifier is the sync `fflate/browser` subpath.
      {
        regex: "^fflate(?:/(?!browser$).*)?$",
        message: "AD-6: core may import only the `fflate/browser` sync APIs.",
      },
      { regex: nodeBuiltinSource, message: "G2.1: core must not import Node built-ins." },
      { group: ["@tk-reawakened/*"], message: "G2.3: core must not import other workspace packages." },
    ],
  },
];

// G2 rule 4: no host runtime and no host package. The dependency graph sees `@tk-reawakened/host-*` edges; the runtimes
// below are outside the workspace, so only lint can refuse them. A subpath (`electron/main`, `@tauri-apps/api/core`) is the
// same module.
const hostModuleSource = "^(?:electron|vscode|@tauri-apps/.+|@capacitor/.+|@tk-reawakened/host-[^/]+)(?:/.*)?$";
const hostModuleMessage =
  "G2.4: editor-ui and editor-model reach the host only through platform-services; they never import vscode, Electron, Tauri, Capacitor or a host-* package.";
const editorHostRestrictedImports = [
  "error",
  {
    patterns: [{ regex: hostModuleSource, message: hostModuleMessage }],
  },
];
const editorNodeRestrictedImports = [
  "error",
  {
    patterns: [
      { regex: nodeBuiltinSource, message: "G2.4: editor-ui and editor-model source must not import Node built-ins." },
    ],
  },
];
// `no-restricted-imports` does not visit an ImportExpression, so dynamic host/Node imports need selectors of their own.
const editorHostRestrictedSyntax = [
  {
    selector: `ImportExpression[source.value=/${hostModuleSource.replaceAll("/", "\\/")}/]`,
    message: hostModuleMessage,
  },
];
const editorNodeRestrictedSyntax = [
  {
    selector: `ImportExpression[source.value=/${nodeBuiltinDynamic}/]`,
    message: "G2.4: editor-ui and editor-model source must not import Node built-ins.",
  },
];
const renderRestrictedImports = [
  "error",
  {
    paths: [
      {
        name: "@tk-reawakened/core",
        importNames: ["GameState", "TickReport"],
        message: "G4.2: renderer implementations consume draw-list inputs, not core game state or engine reports.",
      },
    ],
  },
];
const engineModuleSource = "^(?:phaser|pixi[.]js|excalibur|@pixi)(?:/.*)?$";
const engineModuleDynamic = engineModuleSource.replaceAll("/", "\\/");
const engineRestrictedImports = [
  "error",
  {
    patterns: [
      {
        regex: engineModuleSource,
        message: "G4.4: third-party render engines are allowed only inside runner-*/src/render/**.",
      },
    ],
  },
];
const engineRestrictedSyntax = [
  {
    selector: `ImportExpression[source.value=/${engineModuleDynamic}/]`,
    message: "G4.4: third-party render engines are allowed only inside runner-*/src/render/**.",
  },
];
const editorPackageRestrictedImports = [
  "error",
  {
    patterns: [...editorHostRestrictedImports[1].patterns, ...engineRestrictedImports[1].patterns],
  },
];
const editorPackageRestrictedSyntax = [
  "error",
  ...editorHostRestrictedSyntax,
  ...engineRestrictedSyntax,
];
const editorSourceRestrictedImports = [
  "error",
  {
    patterns: [
      ...editorPackageRestrictedImports[1].patterns,
      ...editorNodeRestrictedImports[1].patterns,
    ],
  },
];
const editorSourceRestrictedSyntax = [
  "error",
  ...editorPackageRestrictedSyntax.slice(1),
  ...editorNodeRestrictedSyntax,
];

const coreEngineRestrictedImports = [
  "error",
  {
    paths: restrictedImports[1].paths,
    patterns: [...restrictedImports[1].patterns, ...engineRestrictedImports[1].patterns],
  },
];
const coreEngineRestrictedSyntax = ["error", ...g2Syntax, ...engineRestrictedSyntax];

const renderRestrictedSyntax = [
  {
    selector: ":matches(Program, ExportNamedDeclaration) > VariableDeclaration[kind='let']",
    message: "G4.2: renderer implementations must not keep mutable module-level bindings; keep state in the runner and caches in the renderer factory.",
  },
  {
    selector: "TSImportType[source.value='@tk-reawakened/core'][qualifier.name=/^(GameState|TickReport)$/]",
    message: "G4.2: renderer implementations consume draw-list inputs, not core game state or engine reports.",
  },
];
const renderPackageRestrictedImports = [
  "error",
  {
    paths: renderRestrictedImports[1].paths,
    patterns: engineRestrictedImports[1].patterns,
  },
];
const renderPackageRestrictedSyntax = ["error", ...renderRestrictedSyntax, ...engineRestrictedSyntax];


const restrictedMath = [
  "error",
  {
    object: "Math",
    property: "random",
    message: "G3.1: draw randomness from the injected seedable RNG, not Math.random.",
  },
];

const restrictedGlobals = (globals) => [
  "error",
  { globals, checkGlobalObject: true },
];

export default [
  {
    ignores: [
      "**/dist/**",
      "**/dist-webview/**",
      "**/.vscode-test-web/**",
      "**/node_modules/**",
      "**/*.tsbuildinfo",
      "packages/core/test/fixtures/**",
      // Local trees that are not this checkout's source. Flat config does not
      // read `.gitignore`, so without these `eslint .` parses every other
      // branch checked out under `.worktrees/` (thousands of files) and the
      // fetched sample games. Lint checks the repository, not a neighbour's
      // working copy.
      ".worktrees/**",
      "fixtures/**",
      // Playwright removes and recreates this output directory when a run starts.
      "test-results/**",
      // The VS Code web build `tools/vscode-web/run.mjs` downloads (a whole editor, ~200 MB).
      ".vscode-test-web/**",
      ".serena/**",
      // Capacitor's generated native project (added by `npx cap add android`).
      "packages/runner-mobile/android/**",
    ],
  },
  {
    files: sourceFiles,
    languageOptions: {
      parser: tseslint.parser,
      // Declared so `no-restricted-globals`' `checkGlobalObject` can see
      // `globalThis.Date`, `globalThis.setTimeout` and the like (G2/G3).
      globals: { globalThis: "readonly" },
    },
  },
  {
    // Refuse inline configuration outright. `eslint-disable` and `/* eslint */`
    // comments have no effect, so an attempted suppression is reported rather
    // than silently hiding a violation. Guard-rail suppressions are reported by
    // the plugin below.
    files: sourceFiles,
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: "error" },
  },
  {
    files: coreSourceFiles,
    rules: {
      "no-restricted-globals": restrictedGlobals(bannedGlobals),
      "no-restricted-imports": coreEngineRestrictedImports,
      "no-restricted-properties": restrictedMath,
      "no-restricted-syntax": coreEngineRestrictedSyntax,
    },
  },
  {
    files: scriptSourceFiles,
    rules: {
      "no-restricted-globals": restrictedGlobals([...bannedGlobals, ...scriptVmGlobals]),
      "no-restricted-syntax": ["error", ...g2Syntax, ...scriptVmSyntax, ...engineRestrictedSyntax],
    },
  },
  {
    files: editorFiles,
    rules: {
      "no-restricted-imports": editorPackageRestrictedImports,
      "no-restricted-syntax": editorPackageRestrictedSyntax,
    },
  },
  {
    files: editorSourceFiles,
    rules: {
      "no-restricted-imports": editorSourceRestrictedImports,
      "no-restricted-syntax": editorSourceRestrictedSyntax,
    },
  },
    {
      files: ["packages/*/**/*.{ts,tsx,mts,cts}"],
      ignores: [
      "packages/core/src/**/*.{ts,tsx,mts,cts}",
      "packages/editor-ui/**/*.{ts,tsx,mts,cts}",
      "packages/editor-model/**/*.{ts,tsx,mts,cts}",
      "packages/runner-*/src/render/**/*.{ts,tsx,mts,cts}",
    ],
    rules: {
      "no-restricted-imports": engineRestrictedImports,
      "no-restricted-syntax": ["error", ...engineRestrictedSyntax],
    },
  },
  {
    files: renderFiles,
    rules: {
      "guardrails/no-renderer-module-var": "error",
      "no-restricted-imports": renderRestrictedImports,
      "no-restricted-syntax": ["error", ...renderRestrictedSyntax],
    },
  },
  {
    files: rendererPackageFiles,
    rules: {
      "no-restricted-imports": renderPackageRestrictedImports,
      "no-restricted-syntax": renderPackageRestrictedSyntax,
    },
  },
  {
    plugins: { guardrails },
    rules: {
      "guardrails/no-unmarked-suppression": "error",
      "guardrails/no-escaping-relative-import": "error",
    },
  },
];
