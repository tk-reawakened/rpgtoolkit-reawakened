---
title: "Edit board settings, images and atmosphere with the canvas in view"
type: feature
ticket: 6
status: done
route: full
route_source: auto
risk: high
tracker_id: "#2983"
tracker_status: done
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2983"
context: ["docs/design/board-authoring.md", "docs/design/definition-authoring-workspace.md", "docs/editor-features.md", "docs/spec/editor/board-settings.md", "docs/spec/formats/board.md", "docs/spec/formats/images.md", "docs/adr/0022-shared-editor-authoring-contracts.md", "docs/adr/0031-owned-art-editor-with-permissive-reuse.md", "docs/adr/0038-every-editor-action-is-a-registered-command.md", "docs/adr/0049-browser-editor-is-the-go-live-host.md"]
---

<frozen-after-approval reason="Board settings groups, the image gate and the live canvas preview">

## Intent

**Board settings** is a shelf section, not a page: the board canvas stays visible, live and at the same viewport while
its stored settings are edited. The controls are grouped by task (**Board**, **Appearance**, **Start and connections**,
**Programs and data**, **Encounters and rules**), the background image is chosen through the existing picker and the
host's reference-creation gate, and appearance drafts preview on the canvas before Apply. Lighting and shading stay in
their own board section. Every action is a registered command, and the closed set of settings fields is unchanged.

## Dependency reconciliation

- #2974 (30.1, workspace and focus-following inspector) and #2980 (30.4, linked definitions) are merged. The board shelf,
  its `BoardPropertiesView`, the shared asset picker and `ReferenceCreation` already exist; this story adds no second
  shelf, picker or visit route.
- #2982 (30.5) is merged; its inspector grouping and `board-references.ts` remain the reference contracts. Nothing from
  Epic 29 (definition internals) or Epic 13 (lighting, #1737) is absorbed: the Appearance group names and previews the
  existing lighting/shading section and reuses its compositor.
- Hosts: `host-web` supplies the picker, the bitmap folder listing and `ReferenceCreation`; VS Code stays Phase 2 and
  compiles without the new optional existence port. `docs/spec/editor/board-settings.md` is written first (G7).

## Reference contract

`docs/spec/editor/board-settings.md` is normative and was written before the code. It fixes:

- The shelf action, the canvas staying visible, and the draft preview through the shared compositor.
- The five groups and what each contains; entry program and background threads stay separate.
- Background image: an image in `Bitmap/` (`.png`, `.bmp`, `.gif`, `.jpg`, `.jpeg`, `.tbm`), top-left anchor, stored
  types 0/1/2, Choose/New/Open, and the wrong-file-kind refusal.
- The value ranges and the closed refusal table.
- The version gate: settings only on minor 4 and later (`boardSettingsEditable`).
- The registered commands and their help rule.

## Implementation

- `editor-model/src/board-settings.ts`: `boardSettingsEditable`, `boardBackgroundImageKind`, `validateBoardSettings`
  and their problem codes. Pure: no DOM, I/O, timers or platform globals.
- `editor-model/src/board-preview.ts`: `BoardPreviewRequest.settings` substitutes the draft's background image, image
  type, background colour, music and ambient for the picture only; no byte or history change.
- `board-inspector-commands.ts`: `board.settings.chooseBackground`, `createBackground` and `openBackground` join the
  existing settings commands with plain-then-technical help; no button carries action code.
- `board-properties-view.tsx`: the five groups; the background image row (input, Choose, New, Open, type select); ambient
  and colour ranges; validation before Apply with `aria-invalid` and a sentence; the version gate; the draft preview
  callback.
- `board-view.tsx` / `board-inspector.tsx`: carry the appearance draft into the preview request and clear it on Apply,
  discard, a document revision change, a closed view or a project switch.
- `host-web/src/workbench.ts`: the bitmap existence port used by the missing-file refusal.
- `docs/editor-features.md` T-27 records the grouping, image rules and gate; the design pages link the spec.

## Acceptance mapping

1. **Settings with the canvas in view.** Opening Board settings leaves the board canvas mounted, visible and at its
   viewport; selecting an object returns the shelf to that object without closing the board. No modal settings page or
   second document exists.
2. **Grouping preserves every stored field.** The five groups hold every T-27 field once: size/coordinate read-only, layer
   titles, start, four links, background image/type/colour/music, ambient, encounters and rules, entry program, threads,
   constants, save behaviour. The grouping adds, removes and renames no field; entry program and threads stay separate.
3. **Image and atmosphere.** Background image is chosen/created/opened through the existing picker and creation gate;
   wrong file kinds, missing files, unsupported image types and out-of-range colour/ambient values are
   refused with a sentence and change nothing. Atmosphere previews on the canvas as it is edited; Apply is one undo step
   and Save persists it.
4. **Version gate.** A minor-2/3 board disables settings and explains the upgrade; a minor-4+ board edits normally and is
   saved at its opened minor.

## Verification

- `node --test packages/editor-model/test/board-settings.test.ts` — every refusal code, the version gate, empty image,
  accepted image extensions, other kinds, ranges and boundary values.
- `node --test packages/editor-ui/test/board-properties-view.test.ts` — group order, canvas presence beside the panel,
  preview callback values and clearing, wrong-kind and missing-image refusals, ambient range, version gate.
- Browser: `editor-board-settings.spec.ts` — set a background image and ambient on the real canvas, see the canvas
  change, Save, reopen and read both the controls and the stored bytes.
- Typecheck `editor-model`, `editor-ui`, `host-web`; command check, generated help check, lint.
- Perturbation: remove the version gate and the older-board test fails; remove the file-kind check and the wrong-kind
  refusal fails; remove the missing-file check and the missing-image test fails; remove the ambient range and the
  boundary test fails; drop the preview substitution and the canvas-reflection test fails.

## Out of scope

A modal properties page, a second picker or settings store, new fields or a format change, lighting/shading controls,
coordinate or legacy upgrade behaviour, image conversion or board resizing, and definition editing (Epic 29).

## Checks executed (2026-12-10)

- `pnpm typecheck` — done in 6.5 s.
- `pnpm lint` (core dependency allowlist + eslint) — clean in 28.5 s.
- `node --test "packages/editor-model/test/*.test.ts"` — 1591 tests, 1587 pass, 4 skip, 0 fail, 13.0 s.
- `node --test "packages/editor-ui/test/*.test.ts"` — 791 pass, 0 fail, 10.2 s.
- `node tools/editor-ui-toolchain/command-check.mjs` and its tests — 0 new own-action controls; allow-list unchanged (219 controls in 38 files); 5 tests pass.
- `pnpm command-docs:check` — build and RPGCode documentation check clean, 1.9 s.
- `TKR_BROWSER_SUITE=editor-web playwright test tools/browser/tests/editor-board-settings.spec.ts` — 1 passed, 11.7 s.
- `TKR_BROWSER_SUITE=editor-web playwright test tools/browser/tests/editor-board-properties.spec.ts` — 1 passed, 4.6 s (updated for the type select and an authored picture fixture).

## Negative controls

Each guard was removed or widened in turn, the model test file was run, and it failed; after restoring, it passed.

| Guard removed | Result |
| --- | --- |
| Version gate accepts every integer | `board-settings.test.ts` red |
| File-kind check no longer classifies a non-image | red |
| Missing-image refusal disabled | red |
| Ambient upper bound removed | red |
| Preview rewrite condition no longer includes draft settings | red |

## Merge record

Implemented and delivered by PR #4989 (merge `72cfb5555fc1f88602557b38a63011ad032240f8`), 2026-12-11; issue #2983 closed as completed. `gate` was green at `b4c5b4336`; `browser (editor-vscode)` is advisory and red at the same baseline family, every other required lane green (unit 8/8, golden, golden-bun, desktop ubuntu/macos/windows, mobile, browser player/editor-web/closing). Board settings select the board context in the shared shelf and preserve size/coordinates, layer titles, start and connections, background/music/ambient, encounters, entry program, threads, constants and saving behaviour; image and light controls render through the existing compositor and lighting providers, with crop consequences previewed before applying.
