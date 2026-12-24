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
  createEditTracker,
  type ConflictChoice,
  type PendingEdits,
  type SaveFailure,
  type TileBitmapCommand,
  type TileBitmapDocumentSnapshot,
  type TileBitmapPicture,
  type TileShade,
  defineCommands,
} from "@tk-reawakened/editor-model";
import type { Capabilities, DocumentEdited } from "@tk-reawakened/platform-services";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { DocumentConflictGroup, DocumentReadOnlyNote, DocumentSaveState, type DocumentConflictCommands, reloadReason, saveReason } from "./document-status.tsx";
import { AssetRefreshContext } from "./asset-refresh.ts";
import type { BrowserSelection } from "./brush.ts";
import { useNotSavedLine, useOwnPendingEdits, whileFieldsWait } from "./field-drafts.tsx";
import { usePropertyFields } from "./property-fields.tsx";
import type { TileBitmapViewDocument } from "./mount.ts";
import { TilesetBrowser, type TilesetBrowserContext } from "./tileset-browser.tsx";
import { useDocumentSnapshot } from "./use-document.ts";

/** How many views have been given ids (ids must be unique in the page; see `SettingsView`). */
let viewsMade = 0;

/** A cell is 32 pixels square in the picture (`docs/spec/formats/tiles.md#tile-bitmap-tbm`). */
const CELL_PIXELS = 32;

type Tool = "select" | "draw" | "erase";
const CHANNEL_LABELS = { r: "Red", g: "Green", b: "Blue" } as const;
type Channel = keyof typeof CHANNEL_LABELS;

/** What the bitmap holds for a box: `width`, `height`, or `<column>,<row>:<tile or channel>`. Null outside the bitmap. */
function storedAt(now: TileBitmapDocumentSnapshot, key: string): string | number | null {
  if (key === "width" || key === "height") return now[key];
  const [x, y, part] = key.split(/[,:]/);
  return tileBitmapCellAt(now, Number(x), Number(y))?.[part as Channel | "tile"] ?? null;
}

export interface TileBitmapViewProps {
  readonly doc: TileBitmapViewDocument;
  readonly capabilities: Capabilities;
  readonly onEdited: (event: DocumentEdited) => void;
  readonly browser?: TilesetBrowserContext;
  /** The host's document-scoped registry: a save waits for the boxes and hears their refusal. */
  readonly pendingEdits?: PendingEdits;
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
  readonly canSave: true | string;
  readonly canReviewConflict: boolean;
  readonly canKeepConflict: boolean;
  readonly canReloadConflict: true | string;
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
    enabled: (context) => context.canSave, run: (context) => context.save() },
  { id: "tileBitmap.reviewConflict", label: "Review conflict", description: "Show the choices for a tile bitmap that changed on disk while it had unsaved edits.", category: "File",
    enabled: (context) => context.canReviewConflict || "There is no dismissed conflict to review.", run: (context) => context.reviewConflict() },
  { id: "tileBitmap.keepConflict", label: "Keep my version", description: "Answer the disk conflict with the bitmap in this editor. The version on disk is not read.", category: "File",
    enabled: (context) => context.canKeepConflict || "This conflict cannot be answered now.", run: (context) => context.keepConflict() },
  { id: "tileBitmap.reloadConflict", label: "Use the version on disk", description: "Replace the bitmap in this editor with the file's version on disk.", category: "File",
    enabled: (context) => context.canReloadConflict, run: (context) => context.reloadConflict() },
  { id: "tileBitmap.cancelConflict", label: "Cancel", description: "Hide the conflict choices. Both versions stay as they are.", category: "File",
    enabled: (context) => context.canCancelConflict || "The conflict is already being answered.", run: (context) => context.cancelConflict() },
  { id: "tileBitmap.removeShade", label: "Remove shade", description: "Clear the selected tile's shade colour as one undoable edit. Nothing is saved until Save.", category: "Edit",
    enabled: (context) => context.canRemoveShade || "The selected tile has no shade to remove.", run: (context) => context.removeShade() },
  { id: "tileBitmap.redraw", label: "Redraw", description: "Draw the tile bitmap picture again from its current bytes. The file is not changed.", category: "View",
    run: (context) => context.redraw() },
]);

/** The conflict group's four commands, as the shared status markup needs them by role. */
const TILE_BITMAP_CONFLICT_COMMAND_IDS: DocumentConflictCommands = {
  review: "tileBitmap.reviewConflict",
  keep: "tileBitmap.keepConflict",
  reload: "tileBitmap.reloadConflict",
  cancel: "tileBitmap.cancelConflict",
};

export function TileBitmapView({ doc, capabilities, onEdited, browser, pendingEdits: given }: TileBitmapViewProps) {
  const snapshot = useDocumentSnapshot(doc);
  const assetRevision = useContext(AssetRefreshContext);
  const [ids] = useState(() => {
    viewsMade += 1;
    return `tkr-bitmap-${viewsMade}`;
  });
  const [selected, setSelected] = useState({ x: 0, y: 0 });
  const [tool, setTool] = useState<Tool>("select");
  // Where the hue picker or the lightness slider stands while it is moved; the bitmap is changed when it is let go.
  const [sliding, setSliding] = useState<{ readonly cell: string; readonly part: "hue" | "lightness"; readonly text: string } | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [notSaved, setNotSaved] = useState<string | null>(null);
  const pendingEdits = useOwnPendingEdits(given);
  useNotSavedLine(pendingEdits, setNotSaved);
  const submitted = useRef(createEditTracker());
  const queue = useRef(Promise.resolve());
  useEffect(() => pendingEdits.register(submitted.current), [pendingEdits]);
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

  /**
   * Send one edit after those before it, made from the bitmap as it is by then, so a second channel's edit never undoes
   * the first. No command means the bitmap already holds it. Resolves with the reason it was refused, or null.
   */
  const send = (command: () => TileBitmapCommand | null): Promise<string | null> => {
    const finish = submitted.current.begin();
    const operation = queue.current.then(async () => {
      try {
        const next = command();
        if (next === null) return null;
        const answer = await doc.apply(next);
        if (!answer.ok) return answer.rejection.message;
        setRefusal(null);
        const edit = doc.getSnapshot().edits.find((entry) => entry.editId === answer.editId);
        onEdited({ document: doc.identity.key, editId: answer.editId, label: edit?.label ?? "Edit the tile bitmap" });
        return null;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      } finally { finish(); }
    });
    queue.current = operation.then(() => undefined);
    return operation;
  };
  const run = async (command: TileBitmapCommand): Promise<void> => {
    const problem = await send(() => command);
    if (problem !== null) setRefusal(problem);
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

  const fields = usePropertyFields({
    pendingEdits,
    readOnly: readOnly || conflict !== null || snapshot.saving,
    stored: (key) => storedAt(doc.getSnapshot(), key),
    problem: (key, value) => {
      if (typeof value === "string") return null;
      if (key === "width" || key === "height") {
        return Number.isInteger(value) && value >= TILE_BITMAP_MIN_TILES && value <= TILE_BITMAP_MAX_TILES ? null
          : `A tile bitmap is ${TILE_BITMAP_MIN_TILES} to ${TILE_BITMAP_MAX_TILES} tiles wide and high, in whole tiles.`;
      }
      return Number.isInteger(value) && value >= TILE_SHADE_MIN && value <= TILE_SHADE_MAX ? null : `Each shade is a whole number from ${TILE_SHADE_MIN} to ${TILE_SHADE_MAX}.`;
    },
    send: (key, value) => send(() => {
      const now = doc.getSnapshot();
      if (key === "width" || key === "height") return { type: "set-bitmap-size", width: now.width, height: now.height, [key]: value };
      const [column, row, part] = key.split(/[,:]/);
      const at = { x: Number(column), y: Number(row) };
      if (part === "tile") return { type: "set-bitmap-cell", ...at, tile: value as string };
      const { r = 0, g = 0, b = 0 } = tileBitmapCellAt(now, at.x, at.y) ?? {};
      return { type: "set-bitmap-shade", ...at, r, g, b, [part!]: value };
    }),
    // The box may belong to a cell that is not the selected one, so a refusal names the cell.
    noun: (key) => {
      if (key === "width" || key === "height") return key === "width" ? "Width in tiles" : "Height in tiles";
      const [column, row, part] = key.split(/[,:]/);
      return `${part === "tile" ? "Tile" : CHANNEL_LABELS[part as Channel]} for column ${Number(column) + 1}, row ${Number(row) + 1}`;
    },
  });
  /** Give the selected cell a whole shade. It replaces all three channels, so text left in their boxes goes. */
  const setShade = async (next: (now: TileShade) => TileShade): Promise<void> => {
    fields.drop((key) => key.startsWith(`${cellKey}:`) && !key.endsWith(":tile"));
    const problem = await send(() => {
      const { r = 0, g = 0, b = 0 } = tileBitmapCellAt(doc.getSnapshot(), x, y) ?? {};
      const made = next({ r, g, b });
      return made.r === r && made.g === g && made.b === b ? null : { type: "set-bitmap-shade", x, y, ...made };
    });
    setSliding(null);
    if (problem !== null) setRefusal(problem);
  };
  const slidingText = (part: "hue" | "lightness", stored: string): string => sliding !== null && sliding.cell === cellKey && sliding.part === part ? sliding.text : stored;

  const resolve = (choice: ConflictChoice): void => {
    setResolving(true);
    setResolveError(null);
    void Promise.resolve()
      .then(() => whileFieldsWait(pendingEdits, async () => {
        const answered = await doc.resolveConflict(choice);
        if (answered.ok && choice === "reload") fields.drop();
        return answered;
      }))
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
    canSave: saveReason({ readOnly, saving: savePending || snapshot.saving, conflict: conflict !== null, dirty: snapshot.dirty || pendingEdits.holdsDraft() }),
    canReviewConflict: conflict !== null && dismissed,
    canKeepConflict: conflict !== null && !dismissed && !resolving && !readOnly,
    canReloadConflict: reloadReason({ conflict: conflict, dismissed: dismissed, busy: resolving, canReload: capabilities.has("conflictReload") }),
    canCancelConflict: conflict !== null && !dismissed && !resolving,
    canRemoveShade: !(shade.r === 0 && shade.g === 0 && shade.b === 0),
    save: () => {
      setSavePending(true);
      setNotSaved(null);
      // Text still being typed (Ctrl+S keeps focus in its box) goes in first; what the file cannot store stops the save.
      void pendingEdits.settle("explicit")
        .then(async (settled) => { if (settled.ok) await doc.save(); else setNotSaved(`Not saved: ${settled.message}`); })
        .catch(() => undefined).finally(() => setSavePending(false));
    },
    reviewConflict: () => setDismissed(false),
    keepConflict: () => resolve("keep-local"),
    reloadConflict: () => resolve("reload"),
    cancelConflict: () => setDismissed(true),
    removeShade: () => { void setShade(() => ({ r: 0, g: 0, b: 0 })); },
    redraw: () => setRedraws((count) => count + 1),
  });

  return (
    <CommandScope commands={commands} as="section" class="tkr-bitmap" aria-label="Tile bitmap">
      <div class="tkr-bitmap-workspace" {...fields.events}>
      <div class="tkr-bitmap-main">
      <div class="tkr-bitmap-header-bar">
        <h2 class="tkr-bitmap-heading">Tile bitmap</h2>
        <p class="tkr-bitmap-summary">
          {width} × {height} tiles, {width * CELL_PIXELS} × {height * CELL_PIXELS} pixels
        </p>
      </div>
      <DocumentReadOnlyNote prefix="tkr-bitmap" readOnly={snapshot.readOnly} />
      {conflict === null ? null : (
        <DocumentConflictGroup
          prefix="tkr-bitmap"
          message={conflict.message}
          externalTitle={conflict.externalTitle}
          dismissed={dismissed}
          resolveError={resolveError}
          canReload={capabilities.has("conflictReload")}
          autoSave={capabilities.has("conflictAutoSave")}
          commands={TILE_BITMAP_CONFLICT_COMMAND_IDS}
        />
      )}

      <div class="tkr-bitmap-row tkr-bitmap-size-row">
        {(["width", "height"] as const).map((side) => fields.field(side, side === "width" ? "Width in tiles" : "Height in tiles", snapshot[side], readOnly || conflict !== null,
          { stacked: true, minimum: TILE_BITMAP_MIN_TILES, maximum: TILE_BITMAP_MAX_TILES, class: `tkr-bitmap-${side}` }))}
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
        {fields.field(`${cellKey}:tile`, `Tile for column ${x + 1}, row ${y + 1}`, current?.tile ?? "", !editable || conflict !== null, { stacked: true, class: "tkr-bitmap-tile" })}
      </div>

      <fieldset class="tkr-bitmap-shading" disabled={!editable}>
        <legend>Shading for column {x + 1}, row {y + 1}</legend>
        {(["r", "g", "b"] as const).map((channel) => (
          <span key={channel} class="tkr-bitmap-channel">
            {fields.field(`${cellKey}:${channel}`, CHANNEL_LABELS[channel], shade[channel], !editable || conflict !== null,
              { stacked: true, minimum: TILE_SHADE_MIN, maximum: TILE_SHADE_MAX, class: `tkr-bitmap-shade tkr-bitmap-shade-${channel}` })}
          </span>
        ))}
        <span class="tkr-bitmap-channel">
          <label for={`${ids}-hue`}>Hue picker</label>
          <input
            id={`${ids}-hue`}
            class="tkr-bitmap-hue"
            type="color"
            value={slidingText("hue", colourOfShade(shade))}
            onInput={(event) => setSliding({ cell: cellKey, part: "hue", text: event.currentTarget.value })}
            onChange={(event) => {
              const picked = shadeOfColour(event.currentTarget.value);
              if (picked !== null) void setShade(() => picked);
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
            value={slidingText("lightness", String(lightnessOfShade(shade)))}
            onInput={(event) => setSliding({ cell: cellKey, part: "lightness", text: event.currentTarget.value })}
            onChange={(event) => { const lightness = Number(event.currentTarget.value); void setShade((now) => shadeWithLightness(now, lightness)); }}
          />
        </span>
        <CommandButton command="tileBitmap.removeShade" class="tkr-bitmap-shade-reset">Remove shade</CommandButton>
      </fieldset>
      {notSaved === null ? null : <p class="tkr-bitmap-error" role="alert">{notSaved}</p>}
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

      <DocumentSaveState prefix="tkr-bitmap" stateId={`${ids}-state`} saving={snapshot.saving || savePending} dirty={snapshot.dirty} />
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
