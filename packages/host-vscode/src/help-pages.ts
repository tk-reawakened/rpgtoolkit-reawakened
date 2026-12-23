/**
 * The Help pages the browser and desktop editors show in their Help menu, as VS Code commands. The short messages of the
 * shared editors rely on these pages, so every host needs a way to open them.
 */
export const HELP_PAGES = [
  { command: "tkr.help.saving", path: "docs/help/saving.md" },
  { command: "tkr.help.lightsShading", path: "docs/help/lights-and-shading.md" },
  { command: "tkr.help.bitmapFont", path: "docs/help/bitmap-font.md" },
  { command: "tkr.help.testingPackaging", path: "docs/help/testing-and-packaging.md" },
  { command: "tkr.help.drawingTiles", path: "docs/help/drawing-tiles.md" },
  { command: "tkr.help.effects", path: "docs/help/items-enemies-and-effects.md" },
] as const;

export type HelpPagePath = (typeof HELP_PAGES)[number]["path"];
