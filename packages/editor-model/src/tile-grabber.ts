
import type { DecodedTexture } from "@tk-reawakened/core";
import { platformError, platformOk, type PlatformResult } from "@tk-reawakened/platform-services";

const maxTileGrabBatchItems = 32_767;

function insideDiamond(x: number, y: number): boolean {
  const halfHeight = Math.min(y, 31 - y);
  return x >= 31 - 2 * halfHeight && x <= 32 + 2 * halfHeight;
}

export interface TileGrabGrid {
  readonly width: number;
  readonly height: number;
  readonly originX: number;
  readonly originY: number;
  readonly marginLeft: number;
  readonly marginTop: number;
  readonly marginRight: number;
  readonly marginBottom: number;
  readonly gapX: number;
  readonly gapY: number;
  readonly halfOffset: boolean;
}

export interface TileGrabOptions {
  readonly mode: "standard" | "isometric" | "legacy16";
  readonly fit: boolean;
  readonly partial: "pad" | "skip";
  readonly skipBlank: boolean;
  readonly transparency:
    | { readonly kind: "alpha" }
    | { readonly kind: "key"; readonly r: number; readonly g: number; readonly b: number };
}

export interface TileGrabCell {
  readonly column: number;
  readonly row: number;
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
}

export interface TileGrabResult {
  readonly cells: readonly TileGrabCell[];
  readonly skippedPartial: number;
  readonly skippedBlank: number;
}

export function extractTileGrab(
  image: DecodedTexture,
  grid: TileGrabGrid,
  options: TileGrabOptions,
  selected?: ReadonlySet<string>,
): PlatformResult<TileGrabResult> {
  const { w, h, rgba } = image;
  if (!Number.isSafeInteger(w) || w <= 0 || !Number.isSafeInteger(h) || h <= 0 || rgba.length !== w * h * 4) {
    return platformError("invalid-request", "Source image dimensions and RGBA data length must match.");
  }

  if (options.mode !== "standard" && options.mode !== "isometric" && options.mode !== "legacy16") {
    return platformError("invalid-request", "Tile mode must be standard, isometric, or legacy16.");
  }
  const expectedWidth = options.mode === "isometric" ? 64 : options.mode === "legacy16" ? 16 : 32;
  const expectedHeight = options.mode === "legacy16" ? 16 : 32;
  if (grid.width !== expectedWidth || grid.height !== expectedHeight) {
    if (!options.fit) return platformError("invalid-request", "Mismatched cell dimensions require explicit nearest-neighbor fit.");
  } else if (options.fit) {
    return platformError("invalid-request", "Nearest-neighbor fit is only available for mismatched cells.");
  }

  if (
    typeof options.fit !== "boolean" || typeof options.skipBlank !== "boolean" ||
    (options.partial !== "pad" && options.partial !== "skip") || typeof grid.halfOffset !== "boolean"
  ) {
    return platformError("invalid-request", "Tile extraction options have an invalid value.");
  }
  const halfOffset = options.mode === "isometric" && grid.halfOffset ? Math.floor(grid.height / 2) : 0;
  if (
    !Number.isSafeInteger(grid.width) || grid.width <= 0 ||
    !Number.isSafeInteger(grid.height) || grid.height <= 0 ||
    !Number.isSafeInteger(grid.originX) ||
    !Number.isSafeInteger(grid.originY) ||
    !Number.isSafeInteger(grid.marginLeft) || grid.marginLeft < 0 ||
    !Number.isSafeInteger(grid.marginTop) || grid.marginTop < 0 ||
    !Number.isSafeInteger(grid.marginRight) || grid.marginRight < 0 ||
    !Number.isSafeInteger(grid.marginBottom) || grid.marginBottom < 0 ||
    !Number.isSafeInteger(grid.gapX) || grid.gapX < 0 ||
    !Number.isSafeInteger(grid.gapY) || grid.gapY < 0 ||
    !Number.isSafeInteger(grid.width + grid.gapX) ||
    !Number.isSafeInteger(grid.height + grid.gapY) ||
    !Number.isSafeInteger(grid.width + grid.marginLeft) ||
    !Number.isSafeInteger(grid.height + grid.marginTop + halfOffset)
  ) {
    return platformError("invalid-request", "Grid dimensions, origin, margins, and gaps must be safe whole pixels.");
  }
  if (grid.originX < -(grid.width + grid.marginLeft) || grid.originY < -(grid.height + grid.marginTop + halfOffset)) {
    return platformError("invalid-request", "Grid origin is too far outside the source image.");
  }
  if (options.transparency.kind === "key") {
    for (const [name, channel] of Object.entries({ r: options.transparency.r, g: options.transparency.g, b: options.transparency.b })) {
      if (!Number.isInteger(channel) || channel < 0 || channel > 255) {
        return platformError("invalid-request", `Transparency key ${name} must be an integer from 0 to 255.`);
      }
    }
  } else if (options.transparency.kind !== "alpha") {
    return platformError("invalid-request", "Transparency must use alpha or an exact RGB key.");
  }

  const outputWidth = expectedWidth;
  const outputHeight = expectedHeight;
  const startX = grid.originX + grid.marginLeft;
  const startY = grid.originY + grid.marginTop +
    (options.mode === "isometric" && grid.halfOffset ? Math.floor(grid.height / 2) : 0);
  const pitchX = grid.width + grid.gapX;
  const pitchY = grid.height + grid.gapY;
  if (!Number.isSafeInteger(startX) || !Number.isSafeInteger(startY)) {
    return platformError("invalid-request", "Grid origin and margins exceed safe pixel coordinates.");
  }
  const availableWidth = w - grid.marginRight - startX;
  const availableHeight = h - grid.marginBottom - startY;
  if (!Number.isSafeInteger(availableWidth) || !Number.isSafeInteger(availableHeight)) {
    return platformError("invalid-request", "Grid dimensions, origin, margins, and gaps must be safe whole pixels.");
  }
  const columns = Math.ceil(Math.max(0, availableWidth) / pitchX);
  const rows = Math.ceil(Math.max(0, availableHeight) / pitchY);
  const candidateCount = columns * rows;
  if (!Number.isSafeInteger(candidateCount)) return platformError("invalid-request", "The extraction grid is too large to address safely.");
  if (selected === undefined ? candidateCount > maxTileGrabBatchItems : selected.size > maxTileGrabBatchItems) {
    return platformError("invalid-request", `Select no more than ${maxTileGrabBatchItems.toLocaleString("en-US")} source cells at a time.`);
  }
  if (selected?.size === 0) return platformOk({ cells: [], skippedPartial: 0, skippedBlank: 0 });
  const cells: TileGrabCell[] = [];
  let skippedPartial = 0;
  let skippedBlank = 0;
  const selectedIndices: number[] | null = selected === undefined ? null : [];
  if (selected !== undefined && selectedIndices !== null) {
    for (const coordinate of selected) {
      const separator = coordinate.indexOf(",");
      if (separator <= 0 || separator === coordinate.length - 1 || coordinate.indexOf(",", separator + 1) !== -1) {
        return platformError("invalid-request", "Selected source cells must use valid grid coordinates.");
      }
      const columnText = coordinate.slice(0, separator);
      const rowText = coordinate.slice(separator + 1);
      const column = Number(columnText);
      const row = Number(rowText);
      if (!Number.isSafeInteger(column) || String(column) !== columnText || column < 0 ||
        !Number.isSafeInteger(row) || String(row) !== rowText || row < 0) {
        return platformError("invalid-request", "Selected source cells must use non-negative safe grid coordinates.");
      }
      if (column >= columns || row >= rows) continue;
      selectedIndices.push(row * columns + column);
    }
    selectedIndices.sort((left, right) => left - right);
  }

  const processCell = (column: number, row: number): string | null => {
    const x = startX + column * pitchX;
    const y = startY + row * pitchY;
    const partial = x < 0 || y < 0 || x + grid.width > w - grid.marginRight || y + grid.height > h - grid.marginBottom;
    if (partial && options.partial === "skip") {
      skippedPartial++;
      return null;
    }
    let blank = true;
    const pixels = new Uint8Array(outputWidth * outputHeight * 4);

    for (let dy = 0; dy < outputHeight; dy++) {
      for (let dx = 0; dx < outputWidth; dx++) {
        if (options.mode === "isometric" && !insideDiamond(dx, dy)) continue;
        const sx = x + (options.fit ? Math.floor(dx * grid.width / outputWidth) : dx);
        const sy = y + (options.fit ? Math.floor(dy * grid.height / outputHeight) : dy);
        const outputIndex = (dy * outputWidth + dx) * 4;
        if (sx < 0 || sy < 0 || sx >= w - grid.marginRight || sy >= h - grid.marginBottom) continue;

        const sourceIndex = (sy * w + sx) * 4;
        const red = rgba[sourceIndex]!;
        const green = rgba[sourceIndex + 1]!;
        const blue = rgba[sourceIndex + 2]!;
        const alpha = rgba[sourceIndex + 3]!;
        const keyed = options.transparency.kind === "key" &&
          red === options.transparency.r && green === options.transparency.g && blue === options.transparency.b;
        if (keyed) continue;
        if (alpha !== 0 && alpha !== 255) {
          return "Partial alpha cannot be represented by the destination tileset.";
        }
        if (alpha === 255 && red === 0 && green === 1 && blue === 2) {
          return "Opaque RGB (0, 1, 2) cannot be represented by the selected tileset transparency key.";
        }
        if (alpha === 0) continue;
        blank = false;
        pixels.set(rgba.subarray(sourceIndex, sourceIndex + 4), outputIndex);
      }
    }

    if (blank && options.skipBlank) {
      skippedBlank++;
      return null;
    }
    cells.push({ column, row, width: outputWidth, height: outputHeight, pixels });
    return null;
  };

  if (selectedIndices === null) {
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const error = processCell(column, row);
        if (error !== null) return platformError("invalid-request", error);
      }
    }
  } else {
    for (const index of selectedIndices) {
      const error = processCell(index % columns, Math.floor(index / columns));
      if (error !== null) return platformError("invalid-request", error);
    }
  }

  return platformOk({ cells, skippedPartial, skippedBlank });
}
