import { defineCommands } from "./command-definitions.ts";

/**
 * The read-only image viewer's commands (T-83, ADR 0038 as amended 2026-12-01).
 *
 * Every action the viewer offers is declared here once, in `editor-model` where the action needs no DOM. The view binds
 * the set to its current state; its buttons, its shortcuts and any host palette read the same definitions, so no
 * control holds its own copy of an action. A command with nothing to act on is disabled with the reason it cannot run.
 */
export interface ImageViewerCommandContext {
  /** The picture is decoded and can be zoomed; otherwise the reason there is nothing to show. */
  readonly canShow: true | string;
  /** Zooming in would change the view; otherwise why not, in a sentence. */
  readonly canZoomIn: true | string;
  /** Zooming out would change the view; otherwise why not. */
  readonly canZoomOut: true | string;
  /** The file has more than one page, so it can play; otherwise why it cannot. */
  readonly canPlay: true | string;
  /** A colour key is in force in this view, so there is something to clear. */
  readonly canClearColourKey: true | string;
  readonly zoomIn: () => void;
  readonly zoomOut: () => void;
  readonly actualSize: () => void;
  readonly fitToWindow: () => void;
  readonly playPause: () => void;
  readonly nextFrame: () => void;
  readonly previousFrame: () => void;
  readonly clearColourKey: () => void;
  readonly close: () => void;
}

export const IMAGE_VIEWER_COMMANDS = defineCommands<ImageViewerCommandContext>([
  {
    id: "imageViewer.zoomIn",
    icon: "plus",
    label: "Zoom In",
    description: "Shows the picture larger, one whole pixel step at a time, so every image pixel becomes a square block with hard edges. Technically, steps through 1, 2, 3, 4, 6, 8, 12 and 16 screen pixels per image pixel; the file itself is never resampled or changed.",
    category: "View",
    enabled: (viewer) => viewer.canShow === true ? viewer.canZoomIn : viewer.canShow,
    run: (viewer) => viewer.zoomIn(),
  },
  {
    id: "imageViewer.zoomOut",
    icon: "minus",
    label: "Zoom Out",
    description: "Shows the picture smaller, one whole pixel step at a time, never below actual size. Technically, steps back through 16, 12, 8, 6, 4, 3, 2 and 1 screen pixels per image pixel; the file is never resampled or changed.",
    category: "View",
    enabled: (viewer) => viewer.canShow === true ? viewer.canZoomOut : viewer.canShow,
    run: (viewer) => viewer.zoomOut(),
  },
  {
    id: "imageViewer.actualSize",
    icon: "actualSize",
    label: "Actual Size (1:1)",
    description: "Shows one image pixel as one screen pixel, the picture's own size. Technically, sets the zoom to 1:1 regardless of the window size.",
    category: "View",
    enabled: (viewer) => viewer.canShow,
    run: (viewer) => viewer.actualSize(),
  },
  {
    id: "imageViewer.fitToWindow",
    icon: "fit",
    label: "Fit to Window",
    description: "Shows the whole picture in the viewer at the largest whole-pixel zoom that fits. Technically, nothing smaller than 1:1 and nothing larger than 16:1; a picture larger than the window is then scrolled rather than shrunk below actual size.",
    category: "View",
    enabled: (viewer) => viewer.canShow,
    run: (viewer) => viewer.fitToWindow(),
  },
  {
    id: "imageViewer.playPause",
    icon: "playPause",
    label: "Play or Pause Animation",
    description: "Starts or stops an animated GIF. It plays with the engine's timing: one frame delay taken from the first page, advanced on the 60 Hz tick (docs/spec/formats/animation.md#animated-gif). A still picture cannot play.",
    category: "View",
    enabled: (viewer) => viewer.canPlay,
    run: (viewer) => viewer.playPause(),
  },
  {
    id: "imageViewer.nextFrame",
    icon: "next",
    label: "Next Frame",
    description: "Pauses an animated GIF and shows its next page, wrapping from the last page to the first. It changes only what this view shows; the file is never changed.",
    category: "View",
    enabled: (viewer) => viewer.canPlay,
    run: (viewer) => viewer.nextFrame(),
  },
  {
    id: "imageViewer.previousFrame",
    icon: "previous",
    label: "Previous Frame",
    description: "Pauses an animated GIF and shows its previous page, wrapping from the first page to the last. It changes only what this view shows; the file is never changed.",
    category: "View",
    enabled: (viewer) => viewer.canPlay,
    run: (viewer) => viewer.previousFrame(),
  },
  {
    id: "imageViewer.clearColourKey",
    icon: "clearColourKey",
    label: "Clear Colour Key",
    description: "Stops keying out a colour in this view and shows every pixel the file holds again. The key is a view setting only: it is never written to the image, the project or the file.",
    category: "View",
    enabled: (viewer) => viewer.canClearColourKey,
    run: (viewer) => viewer.clearColourKey(),
  },
  {
    id: "imageViewer.close",
    label: "Close Image Viewer",
    description: "Closes the read-only viewer. Nothing was changed, so there is nothing to save or discard.",
    category: "File",
    run: (viewer) => viewer.close(),
  },
]);
