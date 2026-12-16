import {
  colourKeyRgba,
  colourKeyText,
  decodeImageView,
  fitZoom,
  formatFileSize,
  frameDelayTicks,
  frameIndexAtTick,
  imageViewName,
  IMAGE_FRAME_TICK_MS,
  IMAGE_ZOOM_LEVELS,
  nextZoom,
  parseColourKey,
  stepFrame,
  IMAGE_VIEWER_COMMANDS,
  type ColourKey,
  type ImageView,
} from "@tk-reawakened/editor-model";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { DocumentHeader, documentFolders } from "./document-header.tsx";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

/** The bytes of the file to show, or the host's reason it could not be read. */
export type ImageViewerReadResult =
  | { readonly ok: true; readonly value: Uint8Array }
  | { readonly ok: false; readonly error: { readonly message: string } };

/** What the read-only image viewer shows: the file's own decode and the view's settings, never an edit. */
export interface ImageViewerViewProps {
  /** The project-relative path of the image. */
  readonly path: string;
  /** Read the file's bytes. The viewer never writes; this is the only host access it needs. */
  readonly readBytes: (path: string) => Promise<ImageViewerReadResult>;
  /** Close the viewer. Nothing was changed, so nothing is saved or discarded. */
  readonly onClose: () => void;
  /** The clock playback reads, in milliseconds. Tests inject one; a host leaves it out to use the page clock. */
  readonly now?: () => number;
}

type Load =
  | { readonly phase: "loading" }
  | { readonly phase: "ready"; readonly bytes: Uint8Array; readonly view: ImageView }
  | { readonly phase: "failed"; readonly message: string };

const pageNow = (): number => (typeof performance === "undefined" ? 0 : performance.now());

/**
 * The read-only image viewer (T-83, ADR 0038): a BMP, PNG, GIF or JPEG drawn from the engine's own decode, with
 * whole-pixel zoom, a transparency checkerboard, its dimensions, animated-GIF playback on the engine's timing and a
 * colour key that exists only in this view. It never writes: the file's bytes are read once and left alone. A file it
 * cannot show reports its name, its size and the decoder's located reason.
 *
 * The view is a command scope (ADR 0038 as amended): every button and the Escape binding run a declared command, so the
 * actions are reachable the same way in every host and no control holds its own copy.
 */
export function ImageViewerView({ path, readBytes, onClose, now = pageNow }: ImageViewerViewProps) {
  const [load, setLoad] = useState<Load>({ phase: "loading" });
  const [zoom, setZoom] = useState(1);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [keyText, setKeyText] = useState("");
  const [key, setKey] = useState<ColourKey | null>(null);
  const [keyProblem, setKeyProblem] = useState<string | null>(null);
  const [canvasProblem, setCanvasProblem] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const made = useRef(0);
  /** The page the next play starts from, so advancing frames does not restart playback. */
  const frameRef = useRef(0);
  frameRef.current = frame;
  /** The host's read and clock, held in refs so an inline prop cannot re-read the file or restart playback each render. */
  const readRef = useRef(readBytes);
  readRef.current = readBytes;
  const nowRef = useRef(now);
  nowRef.current = now;
  /** Read by the animation callback, so pausing or stepping takes effect before the next render. */
  const playingRef = useRef(false);
  playingRef.current = playing;

  useEffect(() => {
    const mine = ++made.current;
    setLoad({ phase: "loading" });
    setZoom(1);
    setFrame(0);
    setKeyText("");
    setKey(null);
    setKeyProblem(null);
    setCanvasProblem(null);
    void readRef.current(path).then((result) => {
      if (mine !== made.current) return;
      if (!result.ok) {
        setLoad({ phase: "failed", message: result.error.message });
        setPlaying(false);
        return;
      }
      const view = decodeImageView(result.value, path);
      setLoad({ phase: "ready", bytes: result.value, view });
      setPlaying(view.kind === "animated");
    });
  }, [path]);

  const view = load.phase === "ready" ? load.view : null;
  const bytes = load.phase === "ready" ? load.bytes : null;
  const frames = view?.frames ?? [];
  const delayTicks = useMemo(() => frameDelayTicks(frames), [frames]);
  const animated = view?.kind === "animated" && frames.length > 1;

  // Playback advances on the engine's fixed 60 Hz tick from one delay (the first page's), and is a pure function of
  // the clock the host gives: the same elapsed time always shows the same page.
  useEffect(() => {
    if (!animated || !playing || view === null) return undefined;
    const originTick = frameRef.current * delayTicks;
    const started = nowRef.current();
    let handle = 0;
    let stopped = false;
    const advance = (): void => {
      if (stopped || !playingRef.current) return;
      const tick = originTick + Math.floor((nowRef.current() - started) / IMAGE_FRAME_TICK_MS);
      setFrame(frameIndexAtTick(tick, delayTicks, view.frames.length));
      handle = typeof requestAnimationFrame === "function" ? requestAnimationFrame(advance) : 0;
    };
    handle = typeof requestAnimationFrame === "function" ? requestAnimationFrame(advance) : 0;
    return () => {
      stopped = true;
      if (handle !== 0) cancelAnimationFrame(handle);
    };
  }, [animated, playing, view, delayTicks]);

  useLayoutEffect(() => {
    if (view === null || view.kind === "unreadable") return;
    const target = canvas.current;
    if (target === null) return;
    const page = view.frames[Math.min(frame, view.frames.length - 1)] ?? view.frames[0];
    if (page === undefined) return;
    target.width = view.width;
    target.height = view.height;
    const context = target.getContext("2d");
    if (context === null || typeof ImageData === "undefined") {
      setCanvasProblem("This host cannot build pixel buffers, so the picture cannot be drawn.");
      return;
    }
    const rgba = key === null ? page.rgba : colourKeyRgba(page.rgba, key);
    // ImageData accepts the decoded buffer as it is; only a Uint8Array needs the same-buffer clamped view, never a copy.
    const pixels = rgba instanceof Uint8ClampedArray
      ? rgba
      : new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.byteLength);
    try {
      context.putImageData(new ImageData(pixels, view.width, view.height), 0, 0);
      setCanvasProblem(null);
    } catch {
      setCanvasProblem("This picture could not be drawn into this host's canvas.");
    }
  }, [view, frame, key]);

  const name = imageViewName(path);

  const noPicture = load.phase === "failed"
    ? "This file cannot be shown, so there is nothing to zoom or play."
    : "The picture is still being read.";

  const commands = useEditorCommands(IMAGE_VIEWER_COMMANDS, {
      canShow: view === null || view.kind === "unreadable" ? noPicture : true,
      canZoomIn: view === null || view.kind === "unreadable" ? noPicture : zoom < IMAGE_ZOOM_LEVELS[IMAGE_ZOOM_LEVELS.length - 1]! ? true : `This picture is already at the largest zoom (${IMAGE_ZOOM_LEVELS[IMAGE_ZOOM_LEVELS.length - 1]} screen pixels per image pixel).`,
      canZoomOut: view === null || view.kind === "unreadable" ? noPicture : zoom > IMAGE_ZOOM_LEVELS[0]! ? true : "This picture is already at actual size, the smallest zoom.",
      canPlay: view === null || view.kind === "unreadable" ? noPicture : animated ? true : "This is a single picture, so there is nothing to play.",
      canClearColourKey: key === null ? "No colour key is set, so there is nothing to clear." : true,
      zoomIn: () => setZoom((current) => nextZoom(current, 1)),
      zoomOut: () => setZoom((current) => nextZoom(current, -1)),
      actualSize: () => setZoom(1),
      fitToWindow: () => {
        if (view === null) return;
        const rect = stage.current?.getBoundingClientRect();
        setZoom(fitZoom(view.width, view.height, rect?.width ?? 0, rect?.height ?? 0));
      },
      playPause: () => {
        if (!animated) return;
        const next = !playingRef.current;
        playingRef.current = next;
        setPlaying(next);
      },
      nextFrame: () => {
        playingRef.current = false;
        setPlaying(false);
        setFrame((current) => stepFrame(current, frames.length, 1));
      },
      previousFrame: () => {
        playingRef.current = false;
        setPlaying(false);
        setFrame((current) => stepFrame(current, frames.length, -1));
      },
      clearColourKey: () => { setKey(null); setKeyText(""); setKeyProblem(null); },
      close: () => onClose(),
  });

  const canvasStyle = { width: `${(view?.width ?? 0) * zoom}px`, height: `${(view?.height ?? 0) * zoom}px` };

  return (
    <CommandScope as="section" class="tkr-image-viewer" aria-label={`${name} (read-only image)`} commands={commands}>
      <DocumentHeader class="tkr-image-viewer-header" icon="image" trail={["Image", ...documentFolders(path)]} title={name} titleClass="tkr-image-viewer-name">
        <CommandButton command="imageViewer.close" class="tkr-image-viewer-close">Close</CommandButton>
      </DocumentHeader>
      {load.phase === "loading" ? <p class="tkr-image-viewer-state" role="status">Reading {name}…</p> : null}
      {load.phase === "failed" ? (
        <p class="tkr-image-viewer-failure" role="alert">{name} could not be read: {load.message}</p>
      ) : null}
      {view !== null && view.kind === "unreadable" ? (
        <p class="tkr-image-viewer-failure" role="alert">
          {name} ({formatFileSize(bytes?.length ?? 0)}) cannot be shown: {view.reason}
        </p>
      ) : null}
      {view !== null && view.kind !== "unreadable" ? (
        <div class="tkr-image-viewer-body">
          <div class="tkr-image-viewer-toolbar" role="toolbar" aria-label="Image view">
            <CommandButton command="imageViewer.zoomOut" class="tkr-image-viewer-zoom-out">Zoom out</CommandButton>
            <CommandButton command="imageViewer.zoomIn" class="tkr-image-viewer-zoom-in">Zoom in</CommandButton>
            <CommandButton command="imageViewer.actualSize" class="tkr-image-viewer-actual">1:1</CommandButton>
            <CommandButton command="imageViewer.fitToWindow" class="tkr-image-viewer-fit">Fit</CommandButton>
            {animated ? <CommandButton command="imageViewer.playPause" class="tkr-image-viewer-play" aria-pressed={playing}>Play/Pause</CommandButton> : null}
            {animated ? <CommandButton command="imageViewer.previousFrame" class="tkr-image-viewer-previous">Previous frame</CommandButton> : null}
            {animated ? <CommandButton command="imageViewer.nextFrame" class="tkr-image-viewer-next">Next frame</CommandButton> : null}
            <CommandButton command="imageViewer.clearColourKey" class="tkr-image-viewer-clear-key">Clear colour key</CommandButton>
          </div>
          <p class="tkr-image-viewer-dimensions">
            {view.width} × {view.height} pixels · {formatFileSize(bytes?.length ?? 0)} · zoom {zoom}:1
            {animated ? ` · frame ${Math.min(frame, frames.length - 1) + 1} of ${frames.length}${playing ? " (playing)" : ""}` : ""}
          </p>
          <div class="tkr-image-viewer-stage" ref={stage}>
            <canvas
              ref={canvas}
              class="tkr-image-viewer-canvas"
              role="img"
              aria-label={`${name}: ${view.width} by ${view.height} pixels`}
              data-kind={view.kind}
              data-zoom={String(zoom)}
              data-frame={animated ? frame : 0}
              data-playing={playing ? "true" : "false"}
              style={canvasStyle}
            />
          </div>
          {canvasProblem === null ? null : <p class="tkr-image-viewer-warning" role="status">{canvasProblem}</p>}
          <div class="tkr-image-viewer-key">
            <label for="tkr-image-viewer-colour-key">Colour key to make transparent in this view (optional)</label>
            <input
              id="tkr-image-viewer-colour-key"
              type="text"
              value={keyText}
              spellcheck={false}
              placeholder="#rrggbb"
              aria-describedby={keyProblem === null ? undefined : "tkr-image-viewer-colour-key-problem"}
              onInput={(event) => {
                const text = event.currentTarget.value;
                setKeyText(text);
                if (text.trim() === "") {
                  setKey(null);
                  setKeyProblem(null);
                  return;
                }
                const parsed = parseColourKey(text);
                if (parsed === null) {
                  setKeyProblem("A colour key is six hexadecimal digits, with or without a leading #, for example #ff00ff.");
                  return;
                }
                setKeyProblem(null);
                setKey(parsed);
              }}
            />
            {key === null ? null : <span class="tkr-image-viewer-key-note">Keying out {colourKeyText(key)} in this view only; the file is unchanged.</span>}
            {keyProblem === null ? null : <p id="tkr-image-viewer-colour-key-problem" class="tkr-image-viewer-key-problem" role="status">{keyProblem}</p>}
          </div>
        </div>
      ) : null}
    </CommandScope>
  );
}
