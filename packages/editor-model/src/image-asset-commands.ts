import { defineCommands, type CommandSet } from "./command-definitions.ts";

/**
 * Zoom steps for a read-only image (T-83): whole-pixel magnification only, so a source pixel is a crisp square.
 * The steps double, and one is the file's own size.
 */
export const IMAGE_ASSET_ZOOMS = [1, 2, 4, 8, 16] as const;
export type ImageAssetZoom = (typeof IMAGE_ASSET_ZOOMS)[number];

/** What the image viewer's commands act on: its view state, never the file. */
export interface ImageAssetCommandContext {
  readonly zoom: ImageAssetZoom;
  /** The largest step this picture can be drawn at without exceeding the canvas bound. */
  readonly maxZoom: ImageAssetZoom;
  /** Whether the picture is an animated GIF with more than one page. */
  readonly animated: boolean;
  readonly playing: boolean;
  readonly colourKey: boolean;
  zoomIn(): void;
  zoomOut(): void;
  resetZoom(): void;
  toggleAnimation(): void;
  toggleColourKey(): void;
}

/**
 * The read-only image viewer's actions (T-83; ADR 0038). They change only what the viewer draws: the zoom, whether an
 * animated GIF is playing, and whether the chosen colour key is applied. Nothing here writes, saves or remembers view
 * state, and the colour key is not part of any file.
 */
export const IMAGE_ASSET_COMMANDS: CommandSet<ImageAssetCommandContext> = defineCommands<ImageAssetCommandContext>([
  {
    id: "image.zoomIn",
    label: "Zoom In",
    description: "Show the picture larger, one exact step at a time. Zoom In doubles the pixels drawn, up to 16×; the file is not changed.",
    category: "View",
    keys: "Ctrl+=",
    icon: "zoom-in",
    enabled: (context) => context.zoom < context.maxZoom || "The picture is already at its largest zoom.",
    run: (context) => context.zoomIn(),
  },
  {
    id: "image.zoomOut",
    label: "Zoom Out",
    description: "Show the picture smaller, one exact step at a time. Zoom Out halves the pixels drawn, down to 1×; the file is not changed.",
    category: "View",
    keys: "Ctrl+-",
    icon: "zoom-out",
    enabled: (context) => context.zoom > IMAGE_ASSET_ZOOMS[0]! || "The picture is already at 1×.",
    run: (context) => context.zoomOut(),
  },
  {
    id: "image.zoomReset",
    label: "Actual Size",
    description: "Show the picture at its own size, one picture pixel to one screen pixel. This is a view setting and is not saved.",
    category: "View",
    keys: "Ctrl+0",
    enabled: (context) => context.zoom !== 1 || "The picture is already at its own size.",
    run: (context) => context.resetZoom(),
  },
  {
    id: "image.toggleAnimation",
    label: "Play or Pause Animation",
    description: "Start or stop an animated GIF. It plays every page at the first page's own delay (R-10); pausing leaves the current page visible and stops the clock.",
    category: "View",
    keys: "P",
    enabled: (context) => context.animated || "This picture has only one page, so there is no animation to play.",
    run: (context) => context.toggleAnimation(),
  },
  {
    id: "image.toggleColourKey",
    label: "Show or Hide Colour Key",
    description: "Show the colour chosen in the Colour key field as transparent, or show the file's own pixels again. The match is exact on red, green and blue and ignores the file's alpha; it is a view setting and is never saved.",
    category: "View",
    keys: "K",
    run: (context) => context.toggleColourKey(),
  },
]);
