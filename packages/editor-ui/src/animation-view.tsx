import { useSaveState } from "./save-state.ts";
import { createEditTracker, animationTileBitmapBytes, type PendingEdits, type AnimationFrame, type AnimationAuthoring } from "@tk-reawakened/editor-model";
import { CheckpointView } from "./checkpoint-view.tsx";
import { ANIMATION_FRAME_LIMIT, fitZoom, listCandidates, projectLayoutForDocumentPath, referencePath, reservedFolder, spriteAnimationCanvasPreview, spriteGifPreview, spritePicturePreview, spriteTileBitmapPreviewFromAssets, spriteTileFrameFromReference, unusableName, type AnimationCommand, type AnimationDocumentSnapshot, type AssetCandidate } from "@tk-reawakened/editor-model";
import type { DocumentEdited, FileSystemService } from "@tk-reawakened/platform-services";
import type { JSX } from "preact";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AssetRefreshContext } from "./asset-refresh.ts";
import type { BrowserSelection } from "./brush.ts";
import type { ViewDocument } from "./mount.ts";
import { TilesetBrowser, type TilesetBrowserContext } from "./tileset-browser.tsx";
import { useNotSavedLine } from "./field-drafts.tsx";
import { usePropertyFields, type PropertyFieldLook } from "./property-fields.tsx";
import { useDocumentSnapshot } from "./use-document.ts";
import { CommandAction } from "./command-action.tsx";
import { DocumentHeader, documentFileName, documentFolders } from "./document-header.tsx";

export interface AnimationViewDocument extends ViewDocument<AnimationDocumentSnapshot, AnimationCommand> {}

export interface AnimationViewProps {
  readonly doc: AnimationViewDocument;
  readonly pendingEdits: PendingEdits;
  readonly fs: Pick<FileSystemService, "readProject">;
  readonly authoring?: AnimationAuthoring;
  readonly onEdited: (event: DocumentEdited) => void;
  readonly browser?: TilesetBrowserContext;
}

const EMPTY_FRAME: AnimationFrame = { image: "", transparent: { r: 255, g: 0, b: 255 }, sound: "" };
const GIF = /\.gif$/i;
const BITMAP = /\.(?:bmp|gif|jpe?g|png|tbm)$/i;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function frameFrom(candidate: AssetCandidate): AnimationFrame {
  return { image: candidate.reference, transparent: { ...EMPTY_FRAME.transparent }, sound: "" };
}
function topLeftKey(picture: { readonly rgba: Uint8Array }): { readonly r: number; readonly g: number; readonly b: number } {
  return { r: picture.rgba[0] ?? 0, g: picture.rgba[1] ?? 0, b: picture.rgba[2] ?? 0 };
}

interface FramePicture { readonly width: number; readonly height: number; readonly rgba: Uint8Array }

/** One frame drawn on the animation's canvas, as a game draws it; `null` when its image is empty or cannot be read. */
async function framePicture(fs: AnimationViewProps["fs"], projectId: string, layout: ReturnType<typeof projectLayoutForDocumentPath>, frame: AnimationFrame, width: number, height: number): Promise<FramePicture | null> {
  const reference = frame.image.trim();
  if (reference === "") return null;
  const load = async (path: string): Promise<Uint8Array | null> => {
    const rooted = path.startsWith("Tiles/") ? `${reservedFolder(layout, "tiles")}/${path.slice(6)}` : path;
    const read = await fs.readProject(projectId, rooted);
    return read.ok ? read.value : null;
  };
  let source: FramePicture | null = null;
  if (BITMAP.test(reference)) {
    const path = referencePath(layout, "bitmaps", reference);
    const bytes = await load(path);
    if (bytes !== null && reference.toLowerCase().endsWith(".tbm")) source = await spriteTileBitmapPreviewFromAssets(bytes, path, load);
    else if (bytes !== null && GIF.test(reference)) source = spriteGifPreview(bytes, path)?.frames[0] ?? null;
    else if (bytes !== null) source = spritePicturePreview(bytes, path);
  } else source = await spriteTileFrameFromReference(reference, load);
  return source === null ? null : spriteAnimationCanvasPreview(source, width, height, frame.transparent, BITMAP.test(reference));
}

function drawPicture(target: HTMLCanvasElement | null, picture: FramePicture | null): void {
  if (target === null || picture === null || typeof ImageData === "undefined") return;
  const context = target.getContext("2d");
  if (context === null) return;
  target.width = picture.width;
  target.height = picture.height;
  context.putImageData(new ImageData(new Uint8ClampedArray(picture.rgba), picture.width, picture.height), 0, 0);
}

/** A frame's small picture in the strip. The button beside it names the frame, so the canvas says nothing itself. */
function FrameThumbnail({ load, version }: { readonly load: () => Promise<FramePicture | null>; readonly version: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [picture, setPicture] = useState<FramePicture | null>(null);
  useEffect(() => {
    let active = true;
    void load().then((next) => { if (active) setPicture(next); }, () => { if (active) setPicture(null); });
    return () => { active = false; };
  }, [version]);
  useEffect(() => drawPicture(canvas.current, picture), [picture]);
  return <span class="tkr-animation-thumb" aria-hidden="true">{picture === null ? null : <canvas ref={canvas} />}</span>;
}

const CHANNELS = { red: "r", green: "g", blue: "b" } as const;
const BOX_IN_FRAME = { image: true, sound: true, red: true, green: true, blue: true };
const BOX_LABELS: Readonly<Record<string, string>> = {
  image: "Image reference", sound: "Sound reference", red: "Red", green: "Green", blue: "Blue",
  width: "Canvas width", height: "Canvas height", delay: "Global delay (seconds)",
};

/** What the animation holds for a box: `width`, `height`, `delay`, or `frame:<index>:<name>`. Null when there is no such frame. */
function storedAt(now: AnimationDocumentSnapshot, key: string): string | number | null {
  const [name, index, part] = key.split(":");
  if (name !== "frame") return now[name as "width" | "height" | "delay"];
  const frame = now.frames[Number(index)];
  if (frame === undefined) return null;
  return part === "image" || part === "sound" ? frame[part] : frame.transparent[CHANNELS[part as keyof typeof CHANNELS]];
}

/** Story 12.7: author a binary animation in the shared view, with staged image and 4×4 TBM wizards. */
export function AnimationView({ doc, fs, authoring, onEdited, browser, pendingEdits }: AnimationViewProps) {
  const saveState = useSaveState();
  const snapshot = useDocumentSnapshot(doc);
  const assetRevision = useContext(AssetRefreshContext);
  const submitted = useRef(createEditTracker());
  const queue = useRef(Promise.resolve());
  // Cancelling or replacing preparation invalidates its outstanding asset reads (#2817).
  const imagePreparation = useRef(0);
  const tilePreparation = useRef(0);
  useEffect(() => () => { imagePreparation.current++; tilePreparation.current++; }, []);
  useEffect(() => pendingEdits.register(submitted.current), [pendingEdits]);
  const [busy, setBusy] = useState(false);
  const [recoveryVersion, setRecoveryVersion] = useState(0);
  // Recovery records belong to Project recovery; they show here only while a write from this editor is unfinished.
  const [recoveryNeeded, setRecoveryNeeded] = useState(false);
  const [imageOrder, setImageOrder] = useState<readonly AssetCandidate[]>([]);
  const [selected, setSelected] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  useNotSavedLine(pendingEdits, setMessage);
  const [preview, setPreview] = useState<{ readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null>(null);
  const [imageCandidates, setImageCandidates] = useState<readonly AssetCandidate[]>([]);
  const [imageSelection, setImageSelection] = useState<ReadonlySet<string>>(new Set());
  const [imagesOpen, setImagesOpen] = useState(false);
  const [tileOpen, setTileOpen] = useState(false);
  const [tileName, setTileName] = useState("");
  const [tileCell, setTileCell] = useState(0);
  const [tileCells, setTileCells] = useState<readonly string[]>(new Array<string>(16).fill(""));
  const [stagedTile, setStagedTile] = useState<{ readonly name: string; readonly path: string; readonly bytes: Uint8Array; readonly picture: { readonly width: number; readonly height: number; readonly rgba: Uint8Array } } | null>(null);
  const [tileFrames, setTileFrames] = useState<readonly NonNullable<typeof stagedTile>[]>([]);
  const [brush, setBrush] = useState<BrowserSelection | null>(browser?.session.getSnapshot().selection ?? null);
  const stage = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const canvas = useRef<HTMLCanvasElement>(null);
  const tileCanvas = useRef<HTMLCanvasElement>(null);
  const currentIndex = Math.max(0, Math.min(selected, Math.max(0, snapshot.frames.length - 1)));
  const current = snapshot.frames[currentIndex] ?? EMPTY_FRAME;
  const readOnly = snapshot.readOnly !== null;
  const identity = doc.identity;
  const layout = projectLayoutForDocumentPath(identity.path);
  const folder = reservedFolder(layout, "bitmaps");

  useEffect(() => browser?.session.subscribe(() => setBrush(browser.session.getSnapshot().selection)) ?? undefined, [browser]);
  useEffect(() => {
    if (!playing) return;
    const populated = snapshot.frames.map((frame, index) => frame.image === "" ? -1 : index).filter((index) => index >= 0);
    if (populated.length === 0) { setPlaying(false); return; }
    const timer = globalThis.setInterval(() => setSelected((index) => {
      const at = populated.indexOf(index);
      return populated[(at + 1 + populated.length) % populated.length] ?? populated[0] ?? 0;
    }), Math.max(16, snapshot.delay * 1000));
    return () => globalThis.clearInterval(timer);
  }, [playing, snapshot.frames, snapshot.delay]);

  useEffect(() => {
    let active = true;
    void framePicture(fs, identity.projectId, layout, current, snapshot.width, snapshot.height)
      .then((picture) => { if (active) setPreview(picture); })
      .catch((error: unknown) => { if (active) setMessage(`Frame preview unavailable: ${errorMessage(error)}`); });
    return () => { active = false; };
  }, [current.image, current.transparent, fs, identity.path, identity.projectId, snapshot.width, snapshot.height, assetRevision]);

  useEffect(() => drawPicture(canvas.current, preview), [preview]);
  useEffect(() => drawPicture(tileCanvas.current, stagedTile?.picture ?? null), [stagedTile]);
  // The preview is as large as whole-pixel zoom lets it be, so every image pixel keeps hard edges.
  useLayoutEffect(() => {
    const element = stage.current;
    if (element === null || preview === null) return undefined;
    const fit = (): void => {
      const rect = element.getBoundingClientRect();
      setZoom(fitZoom(preview.width, preview.height, rect.width - 32, rect.height - 32));
    };
    fit();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [preview]);

  useEffect(() => {
    if (!imagesOpen || browser === undefined) return;
    let active = true;
    void listCandidates(browser.fs, browser.layout, "bitmaps", [".bmp", ".gif", ".jpeg", ".jpg", ".png"]).then(({ candidates, failures }) => {
      if (!active) return;
      setImageCandidates(candidates);
      if (failures.length > 0) setMessage(`Some image folders could not be read: ${failures.map(({ path }) => path).join(", ")}`);
    }).catch((error: unknown) => { if (active) setMessage(errorMessage(error)); });
    return () => { active = false; };
  }, [imagesOpen, browser]);

  /** Send one edit after those before it, made from the document as it is by then. Resolves with the reason it was refused, or null. */
  const send = (command: () => AnimationCommand): Promise<string | null> => {
    const finish = submitted.current.begin();
    const operation = queue.current.then(async () => {
      try {
        const result = await doc.apply(command());
        if (!result.ok) return result.rejection.message;
        const edit = doc.getSnapshot().edits.find((entry) => entry.editId === result.editId);
        onEdited({ document: doc.identity.key, editId: result.editId, label: edit?.label ?? "Edit the animation" });
        setMessage(null); return null;
      } catch (error) { return errorMessage(error); }
      finally { finish(); }
    });
    queue.current = operation.then(() => undefined);
    return operation;
  };
  const run = async (command: AnimationCommand): Promise<boolean> => {
    const problem = await send(() => command);
    if (problem !== null) { setMessage(problem); return false; }
    // A frame's boxes are known by its place, so text left in one would belong to another frame now. One added at the end moves none.
    if (command.type !== "insert-animation-frame" || command.index < doc.getSnapshot().frames.length - 1) fields.drop((key) => key.startsWith("frame:"));
    return true;
  };
  const fields = usePropertyFields({
    pendingEdits,
    readOnly: busy || readOnly || snapshot.conflict !== null || snapshot.saving,
    stored: (key) => storedAt(doc.getSnapshot(), key),
    problem: (key, value) => {
      if (typeof value === "string") return null;
      const name = key.split(":").at(-1);
      if (name === "delay") return value >= 0 ? null : "Enter zero or more seconds.";
      if (name === "width" || name === "height") return Number.isInteger(value) && value >= 1 ? null : "Enter a whole number of at least 1.";
      return Number.isInteger(value) && value >= 0 && value <= 255 ? null : "Enter a whole number from 0 to 255.";
    },
    send: (key, value) => send(() => {
      const now = doc.getSnapshot();
      const [name, index, part] = key.split(":");
      if (name === "delay") return { type: "set-animation-delay", delay: value as number };
      if (name !== "frame") return { type: "set-animation-canvas", width: now.width, height: now.height, [name!]: value };
      const frame = now.frames[Number(index)] ?? EMPTY_FRAME;
      const channel = CHANNELS[part as keyof typeof CHANNELS];
      return { type: "set-animation-frame", index: Number(index), frame: channel === undefined ? { ...frame, [part!]: value } : { ...frame, transparent: { ...frame.transparent, [channel]: value as number } } };
    }),
    // A frame's box may belong to a frame that is not shown, so a refusal names the frame.
    noun: (key) => {
      const [name, index, part] = key.split(":");
      return name === "frame" ? `${BOX_LABELS[part!]} of frame ${Number(index) + 1}` : BOX_LABELS[name!]!;
    },
  });
  const field = (name: string, look: PropertyFieldLook = {}): JSX.Element | null => {
    const key = name in BOX_IN_FRAME ? `frame:${currentIndex}:${name}` : name;
    const stored = storedAt(snapshot, key);
    return fields.field(key, BOX_LABELS[name]!, stored ?? "", disabled || stored === null, { stacked: true, ...look });
  };
  const save = async (): Promise<boolean> => {
    try {
      const settled = await pendingEdits.settle("explicit");
      if (!settled.ok) { setMessage(`Not saved: ${settled.message}`); return false; }
      const result = await doc.save();
      if (!result.ok) { setMessage(result.failure.message); return false; }
      setMessage(saveState.note("Animation saved."));
      return true;
    } catch (error) { setMessage(errorMessage(error)); return false; }
  };
  const stageImages = async (): Promise<void> => {
    const preparation = ++imagePreparation.current;
    const selectedCandidates = imageOrder;
    if (selectedCandidates.length === 0) { setMessage("Select at least one image frame."); return; }
    if (snapshot.frames.length + selectedCandidates.length > ANIMATION_FRAME_LIMIT) { setMessage(`The selected images would exceed the ${ANIMATION_FRAME_LIMIT}-frame animation limit.`); return; }
    const staged: { readonly frame: AnimationFrame; readonly picture: { readonly width: number; readonly height: number } }[] = [];
    for (const candidate of selectedCandidates) {
      const read = await fs.readProject(identity.projectId, candidate.path);
      if (preparation !== imagePreparation.current) return;
      if (!read.ok) { setMessage(`Could not read ${candidate.path}: ${read.error.message}`); return; }
      const gif = GIF.test(candidate.path) ? spriteGifPreview(read.value, candidate.path) : null;
      const picture = gif?.frames[0] ?? (gif === null ? spritePicturePreview(read.value, candidate.path) : null);
      if (picture === null) { setMessage(`Could not decode image frame: ${candidate.path}`); return; }
      staged.push({ frame: { ...frameFrom(candidate), transparent: topLeftKey(picture) }, picture });
    }
    const frames = [...snapshot.frames.slice(0, currentIndex), ...staged.map(({ frame }) => frame), ...snapshot.frames.slice(currentIndex)];
    const firstAdded = staged[0]!;
    const empty = snapshot.frames.length === 0;
    if (authoring === undefined) { setMessage("This host does not provide persistent animation creation."); return; }
    setBusy(true);
    try {
      const result = await authoring.commitAnimation({ type: "replace-animation", frames, width: empty ? firstAdded.picture.width : snapshot.width, height: empty ? firstAdded.picture.height : snapshot.height, delay: snapshot.delay }, []);
      if (!result.ok) { setMessage(result.error.message); return; }
      setRecoveryVersion((value) => value + 1);
      if (result.value.files.some((file) => file.status !== "written")) { setRecoveryNeeded(true); setMessage("Creation stopped. Review project recovery and retry remaining files."); return; }
      setSelected(currentIndex); setImagesOpen(false); setImageSelection(new Set()); setImageOrder([]);
      setMessage("Animation created and saved.");
    } finally { setBusy(false); }
  };
  const stageTileBitmap = async (): Promise<void> => {
    const preparation = ++tilePreparation.current;
    if (browser === undefined || authoring === undefined) { setMessage("This host cannot create project tile bitmaps."); return; }
    if (snapshot.frames.length + tileFrames.length >= ANIMATION_FRAME_LIMIT) { setMessage(`The animation already has ${ANIMATION_FRAME_LIMIT} frames.`); return; }
    if (tileCells.some((tile) => tile === "")) { setMessage("Choose a tile for each of the 16 cells."); return; }
    const invalidName = unusableName(/\.tbm$/i.test(tileName) ? tileName : `${tileName}.tbm`);
    if (tileName.trim() === "" || invalidName !== null) { setMessage(invalidName ?? "Give the tile bitmap a name."); return; }
    const name = /\.tbm$/i.test(tileName) ? tileName.trim() : `${tileName.trim()}.tbm`;
    const path = `${folder}/${name}`;
    const bytes = animationTileBitmapBytes(tileCells);
    if (bytes === null) { setMessage("The 4×4 tile bitmap could not be encoded."); return; }
    const load = async (assetPath: string): Promise<Uint8Array | null> => {
      const result = await fs.readProject(identity.projectId, assetPath);
      return result.ok ? result.value : null;
    };
    const picture = await spriteTileBitmapPreviewFromAssets(bytes, path, load);
    if (preparation !== tilePreparation.current) return;
    if (picture === null) { setMessage("Could not resolve all tiles in the staged 4×4 bitmap."); return; }
    setStagedTile({ name, path, bytes, picture });
    setMessage(`Staged ${path} (${picture.width} × ${picture.height} pixels). Confirm to create and insert it.`);
  };
  const confirmTileBitmap = async (): Promise<void> => {
    if (authoring === undefined) return;
    const staged = [...tileFrames, ...(stagedTile === null ? [] : [stagedTile])];
    if (staged.length === 0) { setMessage("Stage at least one tile composition."); return; }
    const empty = snapshot.frames.length === 0;
    const frames = [...snapshot.frames.slice(0, currentIndex), ...staged.map((tile) => ({ image: tile.name, transparent: topLeftKey(tile.picture), sound: "" })), ...snapshot.frames.slice(currentIndex)];
    setBusy(true);
    try {
      const result = await authoring.commitAnimation({ type: "replace-animation", frames, width: empty ? staged[0]!.picture.width : snapshot.width, height: empty ? staged[0]!.picture.height : snapshot.height, delay: snapshot.delay }, staged);
      if (!result.ok) { setMessage(result.error.message); return; }
      setRecoveryVersion((value) => value + 1);
      if (result.value.files.some((file) => file.status !== "written")) { setRecoveryNeeded(true); setMessage("Creation stopped. Review project recovery and retry remaining files."); return; }
      setSelected(currentIndex); setStagedTile(null); setTileFrames([]); setTileOpen(false);
      setMessage("Tile frames and animation saved.");
    } finally { setBusy(false); }
  };

  const disabled = busy || readOnly || snapshot.conflict !== null || snapshot.saving;
  return <main class="tkr-animation-editor" aria-label="Animation editor">
    <DocumentHeader class="tkr-animation-header" icon="image" trail={["Animation", ...documentFolders(identity.path)]} title={documentFileName(identity.path)}>
      <CommandAction command="animation.save" description="Write this animation as it is now. Nothing is written when the animation is read only or busy." disabled={disabled} run={() => { void save(); }} attributes={{ "data-editor-save": "true" }}>Save</CommandAction>
    </DocumentHeader>
    {snapshot.readOnly !== null && <p role="status">Read only: {snapshot.readOnly.message}</p>}
    {snapshot.conflict !== null && <p role="alert">Resolve the file conflict before editing this animation.</p>}
    <div class="tkr-animation-body">
      <div class="tkr-animation-main">
        <div class="tkr-animation-preview" ref={stage}>{preview === null
          ? <p role="status">{snapshot.frames.length === 0 ? "This animation has no frames yet. Add some below." : "No frame preview is available."}</p>
          : <canvas ref={canvas} role="img" aria-label={`Animation frame ${currentIndex + 1} preview`} style={{ width: `${preview.width * zoom}px`, height: `${preview.height * zoom}px` }} />}</div>
        <section class="tkr-animation-timeline" aria-label="Animation frames">
          <div class="tkr-animation-transport" role="group" aria-label="Frame playback">
            <CommandAction command="animation.firstFrame" icon="first" description="Show the first frame. It changes no file." disabled={disabled || currentIndex === 0} run={() => setSelected(0)}>First frame</CommandAction>
            <CommandAction command="animation.previousFrame" icon="previous" description="Show the frame before this one. It changes no file." disabled={disabled || currentIndex === 0} run={() => setSelected((index) => Math.max(0, index - 1))}>Previous frame</CommandAction>
            <CommandAction command="animation.playToggle" icon={playing ? "stop" : "play"} description="Play the frames in order, or stop the preview. Playback changes no file." disabled={disabled || snapshot.frames.length === 0} run={() => setPlaying((value) => !value)}>{playing ? "Stop playback" : "Play"}</CommandAction>
            <CommandAction command="animation.nextFrame" icon="next" description="Show the frame after this one. It changes no file." disabled={disabled || currentIndex + 1 >= snapshot.frames.length} run={() => setSelected((index) => Math.min(snapshot.frames.length - 1, index + 1))}>Next frame</CommandAction>
            <CommandAction command="animation.lastFrame" icon="last" description="Show the last frame. It changes no file." disabled={disabled || currentIndex + 1 >= snapshot.frames.length} run={() => setSelected(snapshot.frames.length - 1)}>Last frame</CommandAction>
            <output aria-live="polite">Frame {snapshot.frames.length === 0 ? 0 : currentIndex + 1} of {snapshot.frames.length}</output>
          </div>
          <div class="tkr-animation-strip" role="group" aria-label="Frame strip">
            {snapshot.frames.map((frame, index) => <button type="button" key={index} class="tkr-animation-frame" data-editor-commands="exclude" aria-label={`Frame ${index + 1}: ${frame.image || "empty"}`} title={frame.image || "Empty frame"} aria-current={index === currentIndex ? "true" : undefined} onClick={() => setSelected(index)}>
              <FrameThumbnail load={() => framePicture(fs, identity.projectId, layout, frame, snapshot.width, snapshot.height)} version={`${frame.image}|${frame.transparent.r},${frame.transparent.g},${frame.transparent.b}|${snapshot.width}x${snapshot.height}|${assetRevision}`} />
              <span>{index + 1}</span>
            </button>)}
          </div>
          <div class="tkr-animation-frame-actions" role="toolbar" aria-label="Change frames">
            <CommandAction command="animation.appendFrame" icon="append" description="Add an empty frame at the end as one undoable edit. Nothing is saved until Save." disabled={disabled || snapshot.frames.length >= ANIMATION_FRAME_LIMIT} run={() => { void run({ type: "insert-animation-frame", index: snapshot.frames.length, frame: { ...EMPTY_FRAME, transparent: { ...EMPTY_FRAME.transparent } } }).then((added) => { if (added) setSelected(snapshot.frames.length); }); }}>Append frame</CommandAction>
            <CommandAction command="animation.insertBefore" icon="insertBefore" description="Copy this frame and put the copy before it as one undoable edit. Nothing is saved until Save." disabled={disabled || snapshot.frames.length >= ANIMATION_FRAME_LIMIT} run={() => { void run({ type: "insert-animation-frame", index: currentIndex, frame: { ...current, transparent: { ...current.transparent } } }); }}>Insert before</CommandAction>
            <CommandAction command="animation.moveEarlier" icon="moveEarlier" description="Swap this frame with the one before it as one undoable edit. Nothing is saved until Save." disabled={disabled || currentIndex === 0} run={() => { void run({ type: "move-animation-frame", from: currentIndex, to: currentIndex - 1 }).then((moved) => { if (moved) setSelected(currentIndex - 1); }); }}>Move earlier</CommandAction>
            <CommandAction command="animation.moveLater" icon="moveLater" description="Swap this frame with the one after it as one undoable edit. Nothing is saved until Save." disabled={disabled || currentIndex + 1 >= snapshot.frames.length} run={() => { void run({ type: "move-animation-frame", from: currentIndex, to: currentIndex + 1 }).then((moved) => { if (moved) setSelected(currentIndex + 1); }); }}>Move later</CommandAction>
            <CommandAction command="animation.deleteFrame" icon="trash" description="Remove the current frame as one undoable edit. Nothing is saved until Save." disabled={disabled || snapshot.frames.length === 0} run={() => { void run({ type: "delete-animation-frame", index: currentIndex }).then((deleted) => { if (deleted) setSelected((index) => Math.max(0, index - 1)); }); }}>Delete frame</CommandAction>
          </div>
        </section>
    {browser !== undefined && <section class="tkr-animation-wizards" aria-label="Frame creation wizards">
      <details open={imagesOpen} onToggle={(event) => setImagesOpen(event.currentTarget.open)}>
        <summary>Build from sorted Bitmap images</summary>
        <p>Sorted project images are inserted at the current frame. The first inserted image initializes canvas size and transparency key only when the animation is empty.</p>
        <div role="group" aria-label="Sorted project images">
          {imageCandidates.map((candidate) => <label key={candidate.reference}><input type="checkbox" checked={imageSelection.has(candidate.reference)} onChange={(event) => setImageSelection((currentSet) => {
            const next = new Set(currentSet);
            if (event.currentTarget.checked) next.add(candidate.reference); else next.delete(candidate.reference);
            setImageOrder(imageCandidates.filter((entry) => next.has(entry.reference)));
            return next;
          })} />{candidate.reference}</label>)}
        </div>
        <ol aria-label="Staged image order">{imageOrder.map((candidate, index) => <li key={candidate.path}>{candidate.reference}
          <CommandAction command="animation.moveImageEarlier" description="Swap this staged image with the one before it. Nothing is written until the images are inserted." disabled={disabled || index === 0} run={() => setImageOrder((previous) => { const next = [...previous]; [next[index - 1], next[index]] = [next[index]!, next[index - 1]!]; return next; })}>Move image earlier</CommandAction>
          <CommandAction command="animation.moveImageLater" description="Swap this staged image with the one after it. Nothing is written until the images are inserted." disabled={disabled || index + 1 === imageOrder.length} run={() => setImageOrder((previous) => { const next = [...previous]; [next[index], next[index + 1]] = [next[index + 1]!, next[index]!]; return next; })}>Move image later</CommandAction>
        </li>)}</ol>
        <p>Destination: {identity.path}</p>
        <CommandAction command="animation.insertImages" description="Insert each selected image as a frame in the shown order, at the current frame. Reviewed files are written and the animation is saved." disabled={disabled || imageCandidates.length === 0} run={() => { void stageImages(); }}>Insert selected sorted images</CommandAction>
        <CommandAction command="animation.cancelImageWizard" description="Close the image wizard and drop its selection and order. Nothing was written." disabled={busy} run={() => { imagePreparation.current++; setImagesOpen(false); setImageSelection(new Set()); setImageOrder([]); }}>Cancel image wizard</CommandAction>
      </details>
      <details open={tileOpen} onToggle={(event) => setTileOpen(event.currentTarget.open)}>
        <summary>Compose 4×4 tile bitmap frames</summary>
        <label>New tile bitmap name <input value={tileName} onInput={(event) => setTileName(event.currentTarget.value)} disabled={disabled} /></label>
        <div role="group" aria-label="4 by 4 tile cells">
          {tileCells.map((tile, index) => <button type="button" key={index} data-editor-commands="exclude" aria-pressed={tileCell === index} onClick={() => setTileCell(index)}>Cell {index + 1}: {tile || "empty"}</button>)}
        </div>
        <p>Selected tile: {brush?.boardTile ?? "Choose a complete tile from the shared browser"}</p>
        <CommandAction command="animation.putTileInCell" description="Put the chosen board tile into the selected cell of the composition. Nothing is written until the frame is staged." disabled={disabled || brush === null || brush?.boardTile === null} run={() => setTileCells((cells) => cells.map((tile, index) => index === tileCell ? brush?.boardTile ?? "" : tile))}>Put selected tile in cell</CommandAction>
        <CommandAction command="animation.stageTbm" description="Read the composed tile bitmap and hold it as a staged frame. No project file is written yet." disabled={disabled || authoring === undefined} run={() => { void stageTileBitmap(); }}>Stage TBM frame</CommandAction>
        {stagedTile !== null && <div role="group" aria-label="Staged tile bitmap frame">
          <p>{stagedTile.path} — {stagedTile.picture.width} × {stagedTile.picture.height} pixels</p>
          <canvas ref={tileCanvas} role="img" aria-label={`Preview of ${stagedTile.path}`} />
          <CommandAction command="animation.addComposition" description="Add the staged composition to the tile frame sequence and keep the template for the next frame. Nothing is written yet." disabled={disabled} run={() => { setTileFrames((frames) => [...frames, stagedTile]); setStagedTile(null); setTileName(""); }}>Add composition to sequence and reuse template</CommandAction>
          <CommandAction command="animation.createTileFrame" description="Write the staged tile bitmap and insert its frame, with any staged tile frames, into this animation." disabled={disabled} run={() => { void confirmTileBitmap(); }}>{tileFrames.length === 0 ? "Create TBM and insert frame" : "Create tile sequence including staged frame"}</CommandAction>
          <CommandAction command="animation.cancelStagedFrame" description="Throw away the staged tile bitmap. No project file was written." disabled={busy} run={() => { tilePreparation.current++; setStagedTile(null); setMessage("Staged tile bitmap discarded; no project files were written."); }}>Cancel staged frame</CommandAction>
        </div>}
        <ol aria-label="Staged tile frame order">{tileFrames.map((frame, index) => <li key={index}>{frame.path}
          <CommandAction command="animation.moveTileFrameEarlier" description="Swap this staged tile frame with the one before it. Nothing is written until the sequence is created." disabled={disabled || index === 0} run={() => setTileFrames((previous) => { const next = [...previous]; [next[index - 1], next[index]] = [next[index]!, next[index - 1]!]; return next; })}>Move tile frame earlier</CommandAction>
          <CommandAction command="animation.removeStagedFrame" description="Remove this staged tile frame from the sequence. Nothing is written yet." disabled={disabled} run={() => setTileFrames((previous) => previous.filter((_, at) => at !== index))}>Remove staged frame</CommandAction>
        </li>)}</ol>
        <p>Animation written last: {identity.path}</p>
        {tileFrames.length > 0 && stagedTile === null && <CommandAction command="animation.createTileSequence" description="Write the staged tile frames and the animation that names them, then insert them here." disabled={disabled} run={() => { void confirmTileBitmap(); }}>Create tile sequence</CommandAction>}
        <CommandAction command="animation.cancelTileWizard" description="Close the tile wizard and drop its staged frames and cells. Nothing was written." disabled={busy} run={() => { tilePreparation.current++; setTileFrames([]); setTileOpen(false); setTileCells(new Array<string>(16).fill("")); setTileName(""); setStagedTile(null); setMessage(null); }}>Cancel tile wizard</CommandAction>
        {browser !== undefined && <TilesetBrowser context={browser} />}
      </details>
    </section>}
      </div>
      <aside class="tkr-animation-properties" aria-label="Animation properties" {...fields.events}>
        <section class="tkr-animation-frame-editor" aria-label={`Frame ${currentIndex + 1} properties`}>
          <h3>Frame {snapshot.frames.length === 0 ? "" : currentIndex + 1}</h3>
          {field("image")}
          {/\.tbm$/i.test(current.image.trim()) && browser?.openSource !== undefined && <CommandAction command="animation.openFrameImage" description="Open this frame's tile bitmap in its own editor. Nothing in the animation changes." run={() => {
        const origin = identity.path;
        const path = referencePath(layout, "bitmaps", current.image.trim());
        void browser.openSource?.({ path, tile: null, context: null }).then((message) => { if (doc.identity.path === origin && message !== null) setMessage(message); });
      }}>Open frame image</CommandAction>}
          {field("sound")}
          <fieldset><legend>Transparency key (RGB)</legend>
        {["red", "green", "blue"].map((channel) => field(channel, { minimum: 0, maximum: 255 }))}
      </fieldset>
        </section>
        <section class="tkr-animation-settings" aria-label="Whole animation">
          <h3>Whole animation</h3>
          <div class="tkr-animation-size">
          {field("width", { minimum: 1 })}
          {field("height", { minimum: 1 })}
          </div>
          {field("delay", { minimum: 0, step: 0.001 })}
        </section>
      </aside>
    </div>
    {authoring !== undefined && recoveryNeeded && <CheckpointView groups={authoring} version={recoveryVersion} />}
    {message !== null && <p role="status">{message}</p>}
  </main>;
}
