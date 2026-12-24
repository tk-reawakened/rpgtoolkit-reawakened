/**
 * The Help pages the browser and desktop editors show in their Help menu, as VS Code commands. The short messages of the
 * shared editors rely on these pages, so every host needs a way to open them.
 */
export const HELP_PAGES = [
  { command: "tkr.help.newProject", path: "docs/help/new-project.md" },
  { command: "tkr.help.boardPainting", path: "docs/help/board-painting.md" },
  { command: "tkr.help.charactersAndNpcs", path: "docs/help/characters-and-npcs.md" },
  { command: "tkr.help.items", path: "docs/help/items.md" },
  { command: "tkr.help.eventsAndDialogue", path: "docs/help/events-and-dialogue.md" },
  { command: "tkr.help.visibleEnemyBattles", path: "docs/help/visible-enemy-battles.md" },
  { command: "tkr.help.play", path: "docs/help/play.md" },
  { command: "tkr.help.export", path: "docs/help/export.md" },
  { command: "tkr.help.saving", path: "docs/help/saving.md" },
  { command: "tkr.help.lightsShading", path: "docs/help/lights-and-shading.md" },
  { command: "tkr.help.bitmapFont", path: "docs/help/bitmap-font.md" },
  { command: "tkr.help.testingPackaging", path: "docs/help/testing-and-packaging.md" },
  { command: "tkr.help.drawingTiles", path: "docs/help/drawing-tiles.md" },
  { command: "tkr.help.effects", path: "docs/help/items-enemies-and-effects.md" },
] as const;

export type HelpPagePath = (typeof HELP_PAGES)[number]["path"];
