import {
  colourOfShade,
  lightnessOfShade,
  shadeOfColour,
  shadeWithLightness,
  tileBitmapCellAt,
  TILE_BITMAP_MAX_TILES,
  TILE_BITMAP_MIN_TILES,
  TILE_SHADE_MAX,
  TILE_SHADE_MIN,
  type ApplyResult,
  type ConflictChoice,
  type SaveFailure,
  type TileBitmapCommand,
  type TileBitmapPicture,
  type TileShade,
  defineCommands,
} from "@tk-reawakened/editor-model";
import type { Capabilities, DocumentEdited } from "@tk-reawakened/platform-services";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { AssetRefreshContext } from "./asset-refresh.ts";
import type { BrowserSelection } from "./brush.ts";
import type { TileBitmapViewDocument } from "./mount.ts";
import { TilesetBrowser, type TilesetBrowserContext } from "./tileset-browser.tsx";
import { useDocumentSnapshot } from "./use-document.ts";

/** How many views have been given ids (ids must be unique in the page; see `SettingsView`). */
let viewsMade = 0;

/** A cell is 32 pixels square in the picture (`docs/spec/formats/tiles.md#tile-bitmap-tbm`). */
const CELL_PIXELS = 32;

type Tool = "select" | "draw" | "erase";
type CellField = "tile" | "r" | "g" | "b" | "hue" | "lightness";
const SHADE_FIELDS: readonly CellField[] = ["r", "g", "b", "hue", "lightness"];

export interface TileBitmapViewProps {
  readonly doc: TileBitmapViewDocument;
  readonly capabilities: Capabilities;
  readonly onEdited: (event: DocumentEdited) => void;
  readonly browser?: TilesetBrowserContext;
}

function cellText(tile: string): string {
  return tile === "" ? "·" : tile;
}

function shadeText(shade: TileShade): string {
  return `${shade.r}, ${shade.g}, ${shade.b}`;
}

/**
 * The tile bitmap editor (story 12.8, T-62): the grid of cells, one selected cell with its shade, the picture the engine
 * composes from the cells with an optional grid, and the shared tileset browser as the tile palette. Choosing a source
 * in the browser changes no bitmap: the Draw tool puts the chosen tile on a cell only when that cell is clicked or
 * activated from the keyboard. Every action is reachable from the keyboard: the grid is one tab stop and moves with the
 * arrow keys. Only classes and ARIA attributes are used, never a `style` attribute (ADR 0025 decision 6).
 */
interface TileBitmapCommandContext {
  readonly canSave: boolean;
  readonly canReviewConflict: boolean;
  readonly canKeepConflict: boolean;
  readonly canReloadConflict: boolean;
  readonly canCancelConflict: boolean;
  readonly canRemoveShade: boolean;
  save(): void;
  reviewConflict(): void;
  keepConflict(): void;
  reloadConflict(): void;
  cancelConflict(): void;
  removeShade(): void;
  redraw(): void;
}

const TILE_BITMAP_COMMANDS = defineCommands<TileBitmapCommandContext>([
  { id: "tileBitmap.save", label: "Save", description: "Write this tile bitmap as it is now. Typed size and shade text is applied first; nothing is written when there is nothing new.", category: "File",
    enabled: (context) => context.canSave || "There is nothing new to save, or the bitmap is read only.", run: (context) => context.save() },
  { id: "tileBitmap.reviewConflict", label: "Review conflict", description: "Show the choices for a tile bitmap that changed on disk while it had unsaved edits.", category: "File",
    enabled: (context) => context.canReviewConflict || "There is no dismissed conflict to review.", run: (context) => context.reviewConflict() },
  { id: "tileBitmap.keepConflict", label: "Keep my version", description: "Answer the disk conflict with the bitmap in this editor. The version on disk is not read.", category: "File",
    enabled: (context) => context.canKeepConflict || "This conflict cannot be answered now.", run: (context) => context.keepConflict() },
  { id: "tileBitmap.reloadConflict", label: "Use the version on disk", description: "Replace the bitmap in this editor with the file's version on disk.", category: "File",
    enabled: (context) => context.canReloadConflict || "This host cannot safely reload the file in place.", run: (context) => context.reloadConflict() },
  { id: "tileBitmap.cancelConflict", label: "Cancel", description: "Hide the conflict choices. Both versions stay as they are.", category: "File",
    enabled: (context) => context.canCancelConflict || "The conflict is already being answered.", run: (context) => context.cancelConflict() },
  { id: "tileBitmap.removeShade", label: "Remove shade", description: "Clear the selected tile's shade colour as one undoable edit. Nothing is saved until Save.", category: "Edit",
    enabled: (context) => context.canRemoveShade || "The selected tile has no shade to remove.", run: (context) => context.removeShade() },
  { id: "tileBitmap.redraw", label: "Redraw", description: "Draw the tile bitmap picture again from its current bytes. The file is not changed.", category: "View",
    run: (context) => context.redraw() },
]);

export function TileBitmapView({ doc, capabilities, onEdited, browser }: TileBitmapViewProps) {
  const snapshot = useDocumentSnapshot(doc);
  const assetRevision = useContext(AssetRefreshContext);
  const [ids] = useState(() => {
    viewsMade += 1;
    return `tkr-bitmap-${viewsMade}`;
  });
  const [selected, setSelected] = useState({ x: 0, y: 0 });
  const [tool, setTool] = useState<Tool>("select");
  // What a person has typed into a field and the document has not yet accepted. A field with no entry shows the
  // document's own value, so an acknowledged edit, an undo or a reload reaches every field the person is not typing in,
  // and a different field's answer never replaces text being typed. The cell fields belong to one cell: moving to
  // another cell shows that cell's values without any effect having to run first.
  const [typed, setTyped] = useState<{ readonly cell: string; readonly text: Readonly<Partial<Record<CellField, string>>> }>({ cell: "", text: {} });
  const [typedSize, setTypedSize] = useState<Readonly<Partial<Record<"width" | "height", string>>>>({});
  const [refusal, setRefusal] = useState<string | null>(null);
  const [picture, setPicture] = useState<TileBitmapPicture | null>(null);
  const [redraws, setRedraws] = useState(0);
  const [showGrid, setShowGrid] = useState(false);
  const [savePending, setSavePending] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [brush, setBrush] = useState<BrowserSelection | null>(browser?.session.getSnapshot().selection ?? null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const focusCell = useRef(false);
  useEffect(() => browser?.session.subscribe(() => setBrush(browser.session.getSnapshot().selection)) ?? undefined, [browser]);

  const { width, height } = snapshot;
  const readOnly = snapshot.readOnly !== null;
  const conflict = snapshot.conflict;
  const x = Math.min(selected.x, Math.max(0, width - 1));
  const y = Math.min(selected.y, Math.max(0, height - 1));
  const current = tileBitmapCellAt(snapshot, x, y);

  // A refusal stays until the next action: it is cleared where a person moves or acts, not by a re-render.
  const cellKey = `${x},${y}`;
  const typedHere = typed.cell === cellKey ? typed.text : {};
  const fieldText = (field: CellField): string => {
    const typedText = typedHere[field];
    if (typedText !== undefined) return typedText;
    if (field === "tile") return current?.tile ?? "";
    if (field === "hue") return colourOfShade(shade);
    if (field === "lightness") return String(lightnessOfShade(shade));
    return String(current?.[field] ?? 0);
  };
  const typeInto = (field: CellField, text: string): void => {
    setTyped((previous) => ({ cell: cellKey, text: { ...(previous.cell === cellKey ? previous.text : {}), [field]: text } }));
  };
  /** Forget typed text once the document holds it: only a field still showing exactly what was sent is cleared, so text typed since is kept. */
  const accepted = (fields: readonly CellField[], sent: Readonly<Partial<Record<CellField, string>>>): void => {
    setTyped((previous) => {
      if (previous.cell !== cellKey) return previous;
      const text = { ...previous.text };
      for (const field of fields) if (text[field] === sent[field]) delete text[field];
      return { cell: previous.cell, text };
    });
  };

  useEffect(() => {
    if (conflict === null) setDismissed(false);
  }, [conflict]);

  // The picture is the document's own composition of the cells as they are now; a newer change replaces an older answer.
  useEffect(() => {
    let live = true;
    void doc.preview().then(
      (next) => { if (live) setPicture(next); },
      (error: unknown) => { if (live) setPicture({ ok: false, message: error instanceof Error ? error.message : String(error) }); },
    );
    return () => { live = false; };
  }, [doc, snapshot.cells, snapshot.width, snapshot.height, redraws, assetRevision]);

  // The picture conditionally mounts its canvas; paint only after that DOM/ref commit.
  useLayoutEffect(() => {
    const target = canvas.current;
    if (picture === null || !picture.ok || target === null || typeof ImageData === "undefined") return;
    const context = target.getContext("2d");
    if (context === null) return;
    target.width = picture.width;
    target.height = picture.height;
    context.putImageData(new ImageData(new Uint8ClampedArray(picture.rgba), picture.width, picture.height), 0, 0);
    if (!showGrid) return;
    context.fillStyle = "rgba(0, 0, 0, 0.7)";
    for (let line = 0; line <= picture.width; line += CELL_PIXELS) context.fillRect(Math.min(line, picture.width - 1), 0, 1, picture.height);
    for (let line = 0; line <= picture.height; line += CELL_PIXELS) context.fillRect(0, Math.min(line, picture.height - 1), picture.width, 1);
  }, [picture, showGrid]);

  useEffect(() => {
    if (!focusCell.current) return;
    focusCell.current = false;
    grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  });

  const move = (dx: number, dy: number): void => {
    focusCell.current = true;
    setRefusal(null);
    setSelected({ x: Math.max(0, Math.min(width - 1, x + dx)), y: Math.max(0, Math.min(height - 1, y + dy)) });
  };

  // The last refusal of a run of edits, so a later one that applies does not erase the report.
  const refused = useRef<string | null>(null);
  const run = (command: TileBitmapCommand): Promise<boolean> => {
    const failed = (message: string): boolean => {
      refused.current = message;
      setRefusal(message);
      return false;
    };
    const finish = (accepted: ApplyResult): boolean => {
      if (!accepted.ok) return failed(accepted.rejection.message);
      setRefusal(null);
      const edit = doc.getSnapshot().edits.find((entry) => entry.editId === accepted.editId);
      onEdited({ document: doc.identity.key, editId: accepted.editId, label: edit?.label ?? "Edit the tile bitmap" });
      return true;
    };
    try {
      return Promise.resolve(doc.apply(command)).then(finish, (error: unknown) => failed(error instanceof Error ? error.message : String(error)));
    } catch (error) {
      return Promise.resolve(failed(error instanceof Error ? error.message : String(error)));
    }
  };

  /** Apply the current tool to the cell at `(cx, cy)`. A cell that already holds the result is not an error here: the person asked for what is already true. */
  const applyTool = (cx: number, cy: number, which: Tool = tool): void => {
    if (which === "select" || readOnly) return;
    const here = tileBitmapCellAt(snapshot, cx, cy);
    if (which === "erase") {
      if (here !== null && here.tile !== "") void run({ type: "set-bitmap-cell", x: cx, y: cy, tile: "" });
      return;
    }
    if (brush === null) {
      setRefusal("Choose a tile in the tileset browser first.");
    } else if (brush.boardTile === null) {
      setRefusal(brush.stamp === null
        ? `${brush.label} is not a single tile, so it cannot be drawn on a cell.`
        : `${brush.label} is a whole stamp, not a single tile. Choose one tile in the tileset browser to draw with.`);
    } else if (here === null || here.tile !== brush.boardTile) {
      void run({ type: "set-bitmap-cell", x: cx, y: cy, tile: brush.boardTile });
    }
  };

  // Shade edits still waiting for the host's answer, one record per cell. The shade the next edit of a cell starts from is
  // the latest one sent for it (so a second channel's edit never undoes the first, whichever cell was selected in
  // between), otherwise what the document shows. Every edit raises its cell's count and its own answer lowers it.
  const sent = useRef(new Map<string, { shade: TileShade; waiting: number }>());
  const baseShade = (): TileShade => sent.current.get(cellKey)?.shade ?? shade;
  /** What the shade fields hold now, so an answer clears only what was typed when the edit was sent. */
  const typedShadeFields = (): Readonly<Partial<Record<CellField, string>>> => {
    const snapshot: Partial<Record<CellField, string>> = {};
    for (const field of SHADE_FIELDS) {
      const text = typedHere[field];
      if (text !== undefined) snapshot[field] = text;
    }
    return snapshot;
  };
  const commitShade = (next: TileShade, fields: readonly CellField[], text: Readonly<Partial<Record<CellField, string>>>): Promise<boolean> => {
    const base = baseShade();
    if (current === null) return Promise.resolve(true);
    if (next.r === base.r && next.g === base.g && next.b === base.b) {
      accepted(fields, text);
      return Promise.resolve(true);
    }
    const key = cellKey;
    const pending = sent.current.get(key) ?? { shade: base, waiting: 0 };
    const before = pending.shade;
    pending.shade = next;
    pending.waiting += 1;
    sent.current.set(key, pending);
    return run({ type: "set-bitmap-shade", x, y, r: next.r, g: next.g, b: next.b }).then((done) => {
      if (done) accepted(fields, text);
      else if (pending.shade === next) pending.shade = before;
      return done;
    }).finally(() => {
      pending.waiting -= 1;
      if (pending.waiting <= 0 && sent.current.get(key) === pending) sent.current.delete(key);
    });
  };
  /** Send the edit of one channel from its field's text, leaving the other two channels as they are. */
  const commitChannel = (channel: "r" | "g" | "b"): void => {
    const text = fieldText(channel);
    const value = text.trim() === "" ? Number.NaN : Number(text);
    if (!Number.isFinite(value)) {
      setRefusal(`Each shade is a number from ${TILE_SHADE_MIN} to ${TILE_SHADE_MAX}.`);
      return;
    }
    if (!Number.isInteger(value) || value < TILE_SHADE_MIN || value > TILE_SHADE_MAX) {
      // Refused here, before it can enter the pending shade that later edits of this cell start from.
      setRefusal(`Each shade is a whole number from ${TILE_SHADE_MIN} to ${TILE_SHADE_MAX}.`);
      return;
    }
    void commitShade({ ...baseShade(), [channel]: value }, [channel], { [channel]: text });
  };
  const commitTile = (): Promise<boolean> => {
    const text = fieldText("tile");
    // The live document, not this render: leaving the field may already have applied the value.
    if (text === (tileBitmapCellAt(doc.getSnapshot(), x, y)?.tile ?? "")) {
      accepted(["tile"], { tile: text });
      return Promise.resolve(true);
    }
    return run({ type: "set-bitmap-cell", x, y, tile: text }).then((done) => { if (done) accepted(["tile"], { tile: text }); return done; });
  };
  const sizeText = (field: "width" | "height"): string => typedSize[field] ?? String(field === "width" ? width : height);
  const commitSize = (): Promise<boolean> => {
    const live = doc.getSnapshot();
    const texts = { width: sizeText("width"), height: sizeText("height") };
    if (texts.width.trim() === "" || texts.height.trim() === "") {
      refused.current = `A tile bitmap is ${TILE_BITMAP_MIN_TILES} to ${TILE_BITMAP_MAX_TILES} tiles wide and high, in whole tiles.`;
      setRefusal(refused.current);
      return Promise.resolve(false);
    } else if (Number(texts.width) !== live.width || Number(texts.height) !== live.height) {
      return run({ type: "set-bitmap-size", width: Number(texts.width), height: Number(texts.height) }).then((done) => {
        if (!done) return false;
        setTypedSize((previous) => {
          const kept: { width?: string; height?: string } = {};
          if (previous.width !== undefined && previous.width !== texts.width) kept.width = previous.width;
          if (previous.height !== undefined && previous.height !== texts.height) kept.height = previous.height;
          return kept;
        });
        return true;
      });
    } else {
      setTypedSize({});
      return Promise.resolve(true);
    }
  };

  // What is typed into a field of the shown cell, or the size, and not yet in the document.
  const unsentSize = (typedSize.width !== undefined && typedSize.width !== String(width)) || (typedSize.height !== undefined && typedSize.height !== String(height));
  const unsentTile = typedHere.tile !== undefined && typedHere.tile !== (current?.tile ?? "");
  const unsentShade = (["r", "g", "b"] as const).some((channel) => typedHere[channel] !== undefined && typedHere[channel] !== String(current?.[channel] ?? 0));
  /** Apply the typed values before a save (Ctrl+S in a field leaves them unapplied). A refused one is reported and not written. */
  const commitTyped = async (): Promise<void> => {
    refused.current = null;
    if (typedSize.width !== undefined || typedSize.height !== undefined) await commitSize();
    if (typedHere.tile !== undefined) await commitTile();
    const next = { ...baseShade() };
    const fields: ("r" | "g" | "b")[] = [];
    const sentText: Partial<Record<CellField, string>> = {};
    for (const channel of ["r", "g", "b"] as const) {
      const text = typedHere[channel];
      if (text === undefined) continue;
      const value = text.trim() === "" ? Number.NaN : Number(text);
      if (!Number.isInteger(value) || value < TILE_SHADE_MIN || value > TILE_SHADE_MAX) {
        refused.current = `Each shade is a whole number from ${TILE_SHADE_MIN} to ${TILE_SHADE_MAX}.`;
        continue;
      }
      next[channel] = value;
      fields.push(channel);
      sentText[channel] = text;
    }
    if (fields.length > 0) await commitShade(next, fields, sentText);
    if (refused.current !== null) setRefusal(refused.current);
  };

  const resolve = (choice: ConflictChoice): void => {
    setResolving(true);
    setResolveError(null);
    void Promise.resolve()
      .then(() => doc.resolveConflict(choice))
      .then(async (result) => {
        if (!result.ok) {
          setResolveError(result.message);
          return;
        }
        if (choice === "keep-local" && capabilities.has("conflictAutoSave")) await doc.save().catch(() => undefined);
      })
      .catch((error: unknown) => setResolveError(error instanceof Error ? error.message : String(error)))
      .finally(() => setResolving(false));
  };

  const failure: SaveFailure | null = snapshot.saveError;
  const shade: TileShade = { r: current?.r ?? 0, g: current?.g ?? 0, b: current?.b ?? 0 };
  const editable = !readOnly && current !== null;
  const brushText = brush === null
    ? "No brush chosen. Choose a tile in the tileset browser."
    : brush.boardTile !== null
      ? `Brush: ${brush.label}`
      : brush.stamp !== null
        ? `A whole stamp (${brush.stamp.width} × ${brush.stamp.height} tiles) is chosen. Draw needs a single tile.`
        : `${brush.label} is chosen, but it is not a single tile.`;

  const commands = useEditorCommands(TILE_BITMAP_COMMANDS, {
    canSave: !readOnly && !savePending && !snapshot.saving && conflict === null && (snapshot.dirty || unsentSize || unsentTile || unsentShade),
    canReviewConflict: conflict !== null && dismissed,
    canKeepConflict: conflict !== null && !dismissed && !resolving && !readOnly,
    canReloadConflict: conflict !== null && !dismissed && !resolving && capabilities.has("conflictReload") && conflict.externalTitle !== null,
    canCancelConflict: conflict !== null && !dismissed && !resolving,
    canRemoveShade: !(shade.r === 0 && shade.g === 0 && shade.b === 0),
    save: () => {
      setSavePending(true);
      void commitTyped().then(() => doc.save()).catch(() => undefined).finally(() => setSavePending(false));
    },
    reviewConflict: () => setDismissed(false),
    keepConflict: () => resolve("keep-local"),
    reloadConflict: () => resolve("reload"),
    cancelConflict: () => setDismissed(true),
    removeShade: () => { void commitShade({ r: 0, g: 0, b: 0 }, SHADE_FIELDS, typedShadeFields()); },
    redraw: () => setRedraws((count) => count + 1),
  });

  return (
    <CommandScope commands={commands} as="section" class="tkr-bitmap" aria-label="Tile bitmap">
      <div class="tkr-bitmap-workspace">
      <div class="tkr-bitmap-main">
      <div class="tkr-bitmap-header-bar">
        <h2 class="tkr-bitmap-heading">Tile bitmap</h2>
        <p class="tkr-bitmap-summary">
          {width} × {height} tiles, {width * CELL_PIXELS} × {height * CELL_PIXELS} pixels
        </p>
      </div>
      {snapshot.readOnly === null ? null : <p class="tkr-bitmap-readonly" role="note">Read only: {snapshot.readOnly.message}</p>}
      {conflict === null ? null : (
        <div class="tkr-bitmap-conflict" role="group" aria-label="Changed on disk">
          <p role="alert">{conflict.message}</p>
          {dismissed ? (
            <CommandButton command="tileBitmap.reviewConflict" class="tkr-bitmap-review">Review conflict</CommandButton>
          ) : (
            <>
              <CommandButton command="tileBitmap.keepConflict" class="tkr-bitmap-keep">
                {capabilities.has("conflictAutoSave") ? "Save my version" : "Keep my version"}
              </CommandButton>
              {capabilities.has("conflictReload") && conflict.externalTitle !== null ? (
                <CommandButton command="tileBitmap.reloadConflict" class="tkr-bitmap-reload">Use the version on disk</CommandButton>
              ) : null}
              {!capabilities.has("conflictReload") ? (
                <p class="tkr-bitmap-host-note" role="note">This host cannot safely reload the file in place. Both versions remain unchanged.</p>
              ) : null}
              <CommandButton command="tileBitmap.cancelConflict" class="tkr-bitmap-cancel">Cancel</CommandButton>
            </>
          )}
          {resolveError === null ? null : <p class="tkr-bitmap-error">{resolveError}</p>}
        </div>
      )}

      <div class="tkr-bitmap-row tkr-bitmap-size-row">
        <label for={`${ids}-width`}>Width in tiles</label>
        <input
          id={`${ids}-width`}
          class="tkr-bitmap-width"
          type="number"
          min={TILE_BITMAP_MIN_TILES}
          max={TILE_BITMAP_MAX_TILES}
          step={1}
          value={sizeText("width")}
          readOnly={readOnly}
          onInput={(event) => { const text = event.currentTarget.value; setTypedSize((previous) => ({ ...previous, width: text })); }}
          onChange={() => void commitSize()}
          onKeyDown={(event) => { if (event.key === "Enter") void commitSize(); }}
        />
        <label for={`${ids}-height`}>Height in tiles</label>
        <input
          id={`${ids}-height`}
          class="tkr-bitmap-height"
          type="number"
          min={TILE_BITMAP_MIN_TILES}
          max={TILE_BITMAP_MAX_TILES}
          step={1}
          value={sizeText("height")}
          readOnly={readOnly}
          onInput={(event) => { const text = event.currentTarget.value; setTypedSize((previous) => ({ ...previous, height: text })); }}
          onChange={() => void commitSize()}
          onKeyDown={(event) => { if (event.key === "Enter") void commitSize(); }}
        />
      </div>

      <div class="tkr-bitmap-row tkr-bitmap-tools" role="group" aria-label="Tool">
        {(["select", "draw", "erase"] as const).map((entry) => (
          <button
            key={entry}
            type="button"
            class={`tkr-bitmap-tool tkr-bitmap-tool-${entry}`}
            aria-pressed={tool === entry}
            data-editor-commands="exclude"
            onClick={() => setTool(entry)}
          >
            {entry === "select" ? "Select" : entry === "draw" ? "Draw" : "Erase"}
          </button>
        ))}
        <span class="tkr-bitmap-brush" role="status">{brushText}</span>
      </div>

      {width === 0 || height === 0 ? (
        <p class="tkr-bitmap-empty">This tile bitmap has no cells. Give it a width and height to start drawing.</p>
      ) : (
        <div
          ref={grid}
          class="tkr-bitmap-grid"
          role="grid"
          aria-label="Tiles of the bitmap"
          aria-rowcount={height}
          aria-colcount={width}
        >
          {Array.from({ length: height }, (_, row) => (
            <div key={row} role="row" aria-rowindex={row + 1}>
              {Array.from({ length: width }, (_, column) => {
                const here = tileBitmapCellAt(snapshot, column, row);
                const active = column === x && row === y;
                const shaded = here !== null && (here.r !== 0 || here.g !== 0 || here.b !== 0);
                return (
                  <div key={column} role="gridcell" aria-colindex={column + 1} aria-selected={active}>
                    <button
                      type="button"
                      class={`tkr-bitmap-cell${active ? " tkr-bitmap-cell-selected" : ""}${shaded ? " tkr-bitmap-cell-shaded" : ""}`}
                      tabIndex={active ? 0 : -1}
                      aria-label={`Column ${column + 1}, row ${row + 1}: ${here === null || here.tile === "" ? "empty" : here.tile}${here !== null && shaded ? `, shade ${shadeText(here)}` : ""}`}
                      data-editor-commands="exclude"
                      onClick={() => {
                        setRefusal(null);
                        setSelected({ x: column, y: row });
                        applyTool(column, row);
                      }}
                      onKeyDown={(event) => {
                        const step = event.key === "ArrowLeft" ? [-1, 0] : event.key === "ArrowRight" ? [1, 0] : event.key === "ArrowUp" ? [0, -1] : event.key === "ArrowDown" ? [0, 1] : null;
                        if (step !== null) {
                          event.preventDefault();
                          move(step[0]!, step[1]!);
                        } else if (event.key === "Delete" || event.key === "Backspace") {
                          event.preventDefault();
                          applyTool(column, row, "erase");
                        }
                      }}
                    >
                      {cellText(here?.tile ?? "")}
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}

      <div class="tkr-bitmap-row tkr-bitmap-cell-row">
        <label for={`${ids}-tile`}>
          Tile for column {x + 1}, row {y + 1}
        </label>
        <input
          id={`${ids}-tile`}
          class="tkr-bitmap-tile"
          type="text"
          value={fieldText("tile")}
          readOnly={!editable}
          onInput={(event) => typeInto("tile", event.currentTarget.value)}
          onChange={() => void commitTile()}
          onKeyDown={(event) => { if (event.key === "Enter") void commitTile(); }}
        />
      </div>

      <fieldset class="tkr-bitmap-shading" disabled={!editable}>
        <legend>Shading for column {x + 1}, row {y + 1}</legend>
        {(["r", "g", "b"] as const).map((channel) => (
          <span key={channel} class="tkr-bitmap-channel">
            <label for={`${ids}-shade-${channel}`}>{channel === "r" ? "Red" : channel === "g" ? "Green" : "Blue"}</label>
            <input
              id={`${ids}-shade-${channel}`}
              class={`tkr-bitmap-shade tkr-bitmap-shade-${channel}`}
              type="number"
              min={TILE_SHADE_MIN}
              max={TILE_SHADE_MAX}
              step={1}
              value={fieldText(channel)}
              onInput={(event) => typeInto(channel, event.currentTarget.value)}
              onChange={() => commitChannel(channel)}
              onKeyDown={(event) => { if (event.key === "Enter") commitChannel(channel); }}
            />
          </span>
        ))}
        <span class="tkr-bitmap-channel">
          <label for={`${ids}-hue`}>Hue picker</label>
          <input
            id={`${ids}-hue`}
            class="tkr-bitmap-hue"
            type="color"
            value={fieldText("hue")}
            onInput={(event) => typeInto("hue", event.currentTarget.value)}
            onChange={(event) => {
              const picked = shadeOfColour(event.currentTarget.value);
              if (picked !== null) void commitShade(picked, SHADE_FIELDS, typedShadeFields());
            }}
          />
        </span>
        <span class="tkr-bitmap-channel">
          <label for={`${ids}-lightness`}>Lightness</label>
          <input
            id={`${ids}-lightness`}
            class="tkr-bitmap-lightness"
            type="range"
            min={TILE_SHADE_MIN}
            max={TILE_SHADE_MAX}
            step={1}
            value={fieldText("lightness")}
            onInput={(event) => typeInto("lightness", event.currentTarget.value)}
            onChange={(event) => void commitShade(shadeWithLightness(baseShade(), Number(event.currentTarget.value)), SHADE_FIELDS, typedShadeFields())}
          />
        </span>
        <CommandButton command="tileBitmap.removeShade" class="tkr-bitmap-shade-reset">Remove shade</CommandButton>
      </fieldset>
      {refusal === null ? null : (
        <p class="tkr-bitmap-error" role="alert">
          The tile bitmap was not changed: {refusal}
        </p>
      )}

      <div class="tkr-bitmap-picture">
        <div class="tkr-bitmap-row tkr-bitmap-picture-bar">
          <label class="tkr-bitmap-grid-switch">
            <input type="checkbox" checked={showGrid} onChange={(event) => setShowGrid(event.currentTarget.checked)} />
            Show grid
          </label>
          <CommandButton command="tileBitmap.redraw" class="tkr-bitmap-redraw">Redraw</CommandButton>
        </div>
        {picture === null ? (
          <p class="tkr-bitmap-preview-state" role="status">Drawing the tile bitmap…</p>
        ) : picture.ok ? (
          <>
            <canvas ref={canvas} class="tkr-bitmap-canvas" role="img" aria-label="The tile bitmap as the engine draws it" />
            {picture.warnings.length === 0 ? null : (
              <ul class="tkr-bitmap-warnings" aria-label="Files the picture could not use">
                {picture.warnings.map((warning) => <li key={warning}>{warning}</li>)}
              </ul>
            )}
          </>
        ) : (
          <p class="tkr-bitmap-preview-state" role="status">No picture: {picture.message}</p>
        )}
      </div>

      <p id={`${ids}-state`} class="tkr-bitmap-state" role="status">
        {snapshot.saving || savePending ? "Saving…" : snapshot.dirty ? "Unsaved changes" : "All changes saved"}
      </p>
      <CommandButton command="tileBitmap.save" data-editor-save="true" class="tkr-bitmap-save">Save</CommandButton>
      {failure === null || (failure.kind === "conflict" && conflict !== null) ? null : (
        <p class="tkr-bitmap-error" role="alert">{failure.message}</p>
      )}
      </div>
      {browser === undefined ? null : <div class="tkr-bitmap-browser"><TilesetBrowser context={browser} /></div>}
      </div>
    </CommandScope>
  );
}
