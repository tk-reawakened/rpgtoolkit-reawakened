/** The scene editor's one status line, shared by what the person did and by the asset reads that run behind it. */
export interface TerrainSceneStatus {
  /** Shows the outcome of an action, such as a save. */
  readonly report: (message: string) => void;
  /**
   * Shows what an asset read found; `""` when it found nothing wrong. Saving a scene writes its board, which starts such
   * a read, so a read with no news leaves the line alone: it must not wipe the outcome of the save (#5320).
   */
  readonly reportAssets: (message: string) => void;
}

export function createTerrainSceneStatus(line: { textContent: string | null }, loading: string): TerrainSceneStatus {
  let assets = loading;
  line.textContent = loading;
  return {
    report(message) { line.textContent = message; },
    reportAssets(message) {
      if (message === assets) return;
      if (message !== "" || line.textContent === assets) line.textContent = message;
      assets = message;
    },
  };
}
