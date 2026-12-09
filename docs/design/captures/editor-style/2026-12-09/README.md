# Game/Files navigator restyle captures — 2026-12-09

Before/after evidence for story 11.32 (#4886), the Game/Files navigator restyle after the
connected-editor mock.

All captures use the authored example project under `docs/spec/examples/game` in a real Chromium
browser with the native OPFS folder picker, then open **Open project folder** and screenshot the
navigator. `before` is the browser bundle built from the main checkout at `465f870a3`; `after` is
this branch's bundle at the restyle commit. The navigator-specific views and styles are unchanged
between `465f870a3` and the PR's `origin/main` base (`59b959c6f`); that base only adds unrelated
icon and stylesheet rules.

| File | Mode |
| --- | --- |
| `navigator-before-dark-1280.png` | before, dark, 1280×720, Game view |
| `navigator-after-dark-1280.png` | after, dark, 1280×720, Game view |
| `navigator-after-light-1280.png` | after, light, 1280×720, Game view |
| `navigator-after-forced-1280.png` | after, forced colours, 1280×720, Game view |
| `navigator-after-dark-640.png` | after, dark, 640 px, Game view |
| `navigator-before-files-dark-1280.png` | before, dark, 1280×720, Files view |
| `navigator-after-files-dark-1280.png` | after, dark, 1280×720, Files view |

The exact browser and screenshot script are in the PR body. The captures are visual evidence, not
test fixtures; the automated proof is `packages/editor-ui/test/shell.test.ts`,
`packages/editor-ui/test/navigator-kind.test.ts` and the browser board-properties proof.
