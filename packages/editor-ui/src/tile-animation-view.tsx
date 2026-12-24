import { useSaveState } from "./save-state.ts";
import {
  TILE_ANIMATION_COMMANDS,
  TILE_ANIMATION_FRAME_LIMIT,
  type ApplyResult,
  type BoardPicture,
  type ConflictChoice,
  type PendingEdits,
  type TileAnimationCommand,
  type TileAnimationCommandContext,
} from "@tk-reawakened/editor-model";
import { TILE_ANIMATION_MAX_SPEED, TILE_ANIMATION_MIN_SPEED, tileAnimationTicksPerFrame } from "@tk-reawakened/core";
import type { Capabilities, DocumentEdited } from "@tk-reawakened/platform-services";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { AssetRefreshContext } from "./asset-refresh.ts";
import type { BrowserSelection } from "./brush.ts";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { useNotSavedLine, useOwnPendingEdits, whileFieldsWait } from "./field-drafts.tsx";
import { usePropertyFields } from "./property-fields.tsx";
import type { TileAnimationViewDocument } from "./mount.ts";
import { TilesetBrowser, type TilesetBrowserContext } from "./tileset-browser.tsx";
import { useDocumentSnapshot } from "./use-document.ts";

let viewsMade = 0;

export interface TileAnimationViewProps {
  readonly doc: TileAnimationViewDocument;
  readonly capabilities: Capabilities;
  readonly onEdited: (event: DocumentEdited) => void;
  readonly browser?: TilesetBrowserContext;
  /** The host's document-scoped registry: a save waits for the speed box and hears its refusal. */
  readonly pendingEdits?: PendingEdits;
}

/** A frame strip as drawn: its pixels once, and how many cells it was made with (which may lag the document). */
interface Strip {
  readonly image: ImageData;
  readonly count: number;
}

/** Draw cell `index` of `strip` onto `target`, or clear it when the strip has no such cell. */
function paintCell(target: HTMLCanvasElement | null, strip: Strip | null, index: number): void {
  const context = target?.getContext("2d") ?? null;
  if (target === null || context === null) return;
  if (strip === null || index < 0 || index >= strip.count) {
    context.clearRect(0, 0, target.width, target.height);
    return;
  }
  const cell = strip.image.width / strip.count;
  target.width = cell;
  target.height = strip.image.height;
  context.putImageData(strip.image, -index * cell, 0, index * cell, 0, cell, strip.image.height);
}

/**
 * The animated tile editor (story 13.6, T-39): the frames in order with their pictures, a speed, and a preview that holds
 * each frame for as many 60 Hz ticks as a board does. Frames are tiles chosen in the shared tileset browser.
 */
export function TileAnimationView({ doc, capabilities, onEdited, browser, pendingEdits: given }: TileAnimationViewProps) {
  const saveState = useSaveState();
  const snapshot = useDocumentSnapshot(doc);
  const assetRevision = useContext(AssetRefreshContext);
  const [ids] = useState(() => {
    viewsMade += 1;
    return `tkr-tan-${viewsMade}`;
  });
  const [selectedFrame, setSelected] = useState(0);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [notSaved, setNotSaved] = useState<string | null>(null);
  const pendingEdits = useOwnPendingEdits(given);
  useNotSavedLine(pendingEdits, setNotSaved);
  const [preview_, setPreview] = useState<{ readonly picture: BoardPicture; readonly count: number } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [shown, setShown] = useState(0);
  const [savePending, setSavePending] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [brush, setBrush] = useState<BrowserSelection | null>(browser?.session.getSnapshot().selection ?? null);
  const preview = useRef<HTMLCanvasElement>(null);
  const strip = useRef<HTMLOListElement>(null);
  const focusFrame = useRef(false);
  const main = useRef<HTMLDivElement>(null);
  useEffect(() => browser?.session.subscribe(() => setBrush(browser.session.getSnapshot().selection)) ?? undefined, [browser]);

  const { frames, speed, conflict } = snapshot;
  const count = frames.length;
  const readOnly = snapshot.readOnly !== null;
  const selected = Math.max(0, Math.min(selectedFrame, count - 1));
  const ticks = tileAnimationTicksPerFrame(speed);

  useEffect(() => {
    let live = true;
    const made = frames.length;
    void doc.preview().then(
      (next) => { if (live) setPreview({ picture: next, count: made }); },
      (error: unknown) => { if (live) setPreview({ picture: { ok: false, message: error instanceof Error ? error.message : String(error) }, count: made }); },
    );
    return () => { live = false; };
  }, [doc, frames, assetRevision]);

  // The editor's own scheduling (ADR 0031): only the length of a frame has to match the board's.
  useEffect(() => {
    if (!playing || count < 2) return undefined;
    const timer = setInterval(() => setShown((frame) => (frame + 1) % count), (ticks * 1000) / 60);
    return () => clearInterval(timer);
  }, [playing, count, ticks]);

  const showing = playing && count > 1 ? shown % count : selected;

  const picture = preview_?.picture ?? null;
  // One copy of the pixels per picture, however many cells are painted from it.
  const drawn = useMemo<Strip | null>(() => preview_ === null || !preview_.picture.ok || typeof ImageData === "undefined" ? null
    : { image: new ImageData(new Uint8ClampedArray(preview_.picture.rgba), preview_.picture.width, preview_.picture.height), count: preview_.count }, [preview_]);
  useLayoutEffect(() => {
    paintCell(preview.current, count === 0 ? null : drawn, showing);
  }, [drawn, showing, count]);
  useLayoutEffect(() => {
    strip.current?.querySelectorAll("canvas").forEach((canvas, index) => paintCell(canvas, drawn, index));
  }, [drawn, count]);
  useEffect(() => {
    if (count < 2) setPlaying(false);
  }, [count]);
  useEffect(() => {
    if (!focusFrame.current) return;
    focusFrame.current = false;
    (strip.current?.querySelector<HTMLElement>('[tabindex="0"]')
      ?? main.current?.querySelector<HTMLElement>('[data-command="tileAnimation.addEmptyFrame"]'))?.focus();
  });

  /** Apply one edit; `select` moves the selection there once the document has accepted it. */
  const run = (command: TileAnimationCommand, select?: number): Promise<boolean> => {
    // Read before applying: removing the focused frame takes its button out of the page.
    const inStrip = strip.current?.contains(document.activeElement) === true;
    const failed = (error: unknown): boolean => {
      setRefusal(error instanceof Error ? error.message : String(error));
      return false;
    };
    const finish = (accepted: ApplyResult): boolean => {
      if (!accepted.ok) {
        setRefusal(accepted.rejection.message);
        return false;
      }
      setRefusal(null);
      if (select !== undefined) {
        // A button keeps focus, so it can be pressed again; keyboard work in the strip follows the selection.
        focusFrame.current = count <= 1 || inStrip;
        setSelected(select);
      }
      const edit = doc.getSnapshot().edits.find((entry) => entry.editId === accepted.editId);
      onEdited({ document: doc.identity.key, editId: accepted.editId, label: edit?.label ?? "Edit the animated tile" });
      return true;
    };
    try {
      return Promise.resolve(doc.apply(command)).then(finish, failed);
    } catch (error) {
      return Promise.resolve(failed(error));
    }
  };

  const fields = usePropertyFields({
    pendingEdits,
    readOnly: readOnly || conflict !== null || snapshot.saving,
    stored: () => doc.getSnapshot().speed,
    problem: (_key, value) => Number.isInteger(value) && Number(value) >= TILE_ANIMATION_MIN_SPEED && Number(value) <= TILE_ANIMATION_MAX_SPEED ? null
      : `Enter a whole number from ${TILE_ANIMATION_MIN_SPEED} to ${TILE_ANIMATION_MAX_SPEED}.`,
    send: async (_key, value) => {
      try {
        const answer = await doc.apply({ type: "set-tile-animation-speed", speed: value as number });
        if (!answer.ok) return answer.rejection.message;
        const edit = doc.getSnapshot().edits.find((entry) => entry.editId === answer.editId);
        onEdited({ document: doc.identity.key, editId: answer.editId, label: edit?.label ?? "Edit the animated tile" });
        return null;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    },
    noun: "Speed",
  });

  const tile = brush?.boardTile ?? null;
  const hasTile = tile !== null && !/\.tan$/i.test(tile);
  const after = count === 0 ? 0 : selected + 1;
  const context: TileAnimationCommandContext = {
    frameCount: count,
    selected,
    readOnly,
    hasTile,
    full: count >= TILE_ANIMATION_FRAME_LIMIT,
    playing,
    setFrame: () => { if (tile !== null && frames[selected] !== tile) void run({ type: "set-tile-animation-frame", index: selected, tile }); },
    addFrame: () => { if (tile !== null) void run({ type: "insert-tile-animation-frame", index: after, tile }, after); },
    addEmptyFrame: () => void run({ type: "insert-tile-animation-frame", index: after, tile: "" }, after),
    clearFrame: () => { if (frames[selected] !== "") void run({ type: "set-tile-animation-frame", index: selected, tile: "" }); },
    removeFrame: () => void run({ type: "remove-tile-animation-frame", index: selected }, Math.max(0, Math.min(selected, count - 2))),
    moveFrame: (by) => void run({ type: "move-tile-animation-frame", from: selected, to: selected + by }, selected + by),
    selectFrame: (by) => { focusFrame.current = true; setPlaying(false); setSelected(selected + by); },
    togglePlayback: () => { setShown(selected); setPlaying(!playing); },
    canSave: !readOnly && !savePending && !snapshot.saving && conflict === null
      && (snapshot.dirty || pendingEdits.holdsDraft()),
    hasConflict: conflict !== null,
    canReload: capabilities.has("conflictReload") && conflict !== null && conflict.externalTitle !== null,
    save: () => {
      setSavePending(true);
      setNotSaved(null);
      // A speed still being typed (Ctrl+S keeps focus in its box) goes in first; one the file cannot store stops the save.
      void pendingEdits.settle("explicit")
        .then(async (settled) => { if (settled.ok) await doc.save(); else setNotSaved(`Not saved: ${settled.message}`); })
        .catch(() => undefined).finally(() => setSavePending(false));
    },
    resolveConflict: (choice) => resolve(choice),
  };
  const commands = useEditorCommands(TILE_ANIMATION_COMMANDS, context);

  const resolve = (choice: ConflictChoice): void => {
    setResolveError(null);
    void whileFieldsWait(pendingEdits, async () => {
      const result = await doc.resolveConflict(choice);
      if (result.ok && choice === "reload") fields.drop();
      return result;
    }).then(async (result) => {
      if (!result.ok) setResolveError(result.message);
      else if (choice === "keep-local" && capabilities.has("conflictAutoSave")) await doc.save().catch(() => undefined);
    }).catch((error: unknown) => setResolveError(error instanceof Error ? error.message : String(error)));
  };

  const failure = snapshot.saveError;
  return (
    <section class="tkr-tan" aria-label="Animated tile">
      <div class="tkr-tan-workspace" ref={main}>
        <CommandScope commands={commands} as="div" class="tkr-tan-main">
          <h2 class="tkr-tan-heading">Animated tile</h2>
          {snapshot.readOnly === null ? null : <p role="note">Read only: {snapshot.readOnly.message}</p>}
          {conflict === null ? null : (
            <div class="tkr-tan-conflict" role="group" aria-label="Changed on disk">
              <p role="alert">{conflict.message}</p>
              <CommandButton command="tileAnimation.keepLocal">{capabilities.has("conflictAutoSave") ? "Save my version" : "Keep my version"}</CommandButton>
              {capabilities.has("conflictReload") && conflict.externalTitle !== null
                ? <CommandButton command="tileAnimation.useDisk" /> : null}
              {resolveError === null ? null : <p role="alert">{resolveError}</p>}
            </div>
          )}

          <div class="tkr-tan-row" {...fields.events}>
            {fields.field("speed", "Speed (frames per second)", speed, readOnly || conflict !== null, { stacked: true, minimum: TILE_ANIMATION_MIN_SPEED, maximum: TILE_ANIMATION_MAX_SPEED, class: "tkr-tan-speed" })}
            <span>Each frame lasts {ticks} {ticks === 1 ? "tick" : "ticks"} of 1/60 second on a board.</span>
          </div>

          {count === 0
            ? <p class="tkr-tan-empty">No frames yet. Choose a tile in the tileset browser, then add it.</p>
            : (
              <ol ref={strip} class="tkr-tan-frames" aria-label="Frames">
                {frames.map((frame, index) => (
                  <li key={index}>
                    <button
                      type="button"
                      data-editor-commands="exclude"
                      class={`tkr-tan-frame${index === selected ? " tkr-tan-frame-selected" : ""}`}
                      aria-pressed={index === selected}
                      aria-label={`${index + 1}. ${frame === "" ? "empty" : frame}`}
                      tabIndex={index === selected ? 0 : -1}
                      onClick={() => { setPlaying(false); setSelected(index); }}
                    >
                      <canvas aria-hidden="true" />
                      <span>{index + 1}. {frame === "" ? "empty" : frame}</span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
          {snapshot.unsavedTrailingFrames === 0 ? null : (
            <p role="status">Empty frames after the last tile are not saved ({snapshot.unsavedTrailingFrames}).</p>
          )}

          <div class="tkr-tan-row" role="group" aria-label="Frame actions">
            <CommandButton command="tileAnimation.addFrame" />
            <CommandButton command="tileAnimation.addEmptyFrame" />
            <CommandButton command="tileAnimation.setFrame" />
            <CommandButton command="tileAnimation.clearFrame" />
            <CommandButton command="tileAnimation.moveEarlier" />
            <CommandButton command="tileAnimation.moveLater" />
            <CommandButton command="tileAnimation.removeFrame" />
          </div>
          {notSaved === null ? null : <p role="alert">{notSaved}</p>}
          {refusal === null ? null : <p role="alert">The animated tile was not changed: {refusal}</p>}

          <div class="tkr-tan-preview">
            <CommandButton command="tileAnimation.togglePlayback">{playing ? "Pause" : "Play"}</CommandButton>
            <canvas ref={preview} class="tkr-tan-canvas" role="img" aria-label={`Preview, frame ${showing + 1} of ${count}`} />
            {picture === null ? <p role="status">Drawing the frames…</p>
              : !picture.ok ? (count === 0 ? null : <p role="status">No picture: {picture.message}</p>)
              : picture.warnings.length === 0 ? null : (
                <ul aria-label="Files the picture could not use">
                  {picture.warnings.map((warning) => <li key={warning}>{warning}</li>)}
                </ul>
              )}
          </div>

          <p role="status">{saveState.line({ saving: snapshot.saving || savePending, dirty: snapshot.dirty })}</p>
          <CommandButton command="tileAnimation.save" data-editor-save="true" class="tkr-tan-save" />
          {failure === null || (failure.kind === "conflict" && conflict !== null) ? null : <p role="alert">{failure.message}</p>}
        </CommandScope>
        {browser === undefined ? null : <div class="tkr-tan-browser"><TilesetBrowser context={browser} /></div>}
      </div>
    </section>
  );
}
