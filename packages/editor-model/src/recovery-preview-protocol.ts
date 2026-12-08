import { expandTileToRgba, tileDimensions, type Tileset } from "@tk-reawakened/core";

/** Serialize webview messages so a delayed tile delivery cannot be mistaken for a reviewed preview. */
export function createRecoveryPreviewProtocol(tileset: Tileset, group: string, digest: string, send: (message: unknown) => Promise<unknown>, finish: () => void) {
  const { width, height } = tileDimensions(tileset.detail);
  let infoSent = false;
  let tileSent = false;
  let displayed = false;
  let queue = Promise.resolve();
  return (value: unknown): Promise<void> => {
    const next = queue.then(async () => {
      if (typeof value !== "object" || value === null || !("type" in value)) return;
      if (value.type === "ready") {
        await send({ type: "info", count: tileset.tiles.length, group, digest });
        infoSent = true;
      } else if (value.type === "tile" && "index" in value && typeof value.index === "number" && Number.isInteger(value.index)) {
        const pixels = expandTileToRgba(tileset, value.index);
        if (pixels.ok) {
          await send({ type: "tile", index: value.index, width, height, rgba: [...pixels.value] });
          tileSent = true;
        }
      } else if (value.type === "displayed" && infoSent && (tileset.tiles.length === 0 || tileSent)) {
        displayed = true;
      } else if (value.type === "done" && displayed) {
        finish();
      }
    });
    queue = next.catch(() => undefined);
    return next;
  };
}
