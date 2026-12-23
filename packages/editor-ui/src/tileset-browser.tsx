import { autotileSource, createTileSourcePreviewer, defineCommands, kindForPath, LEGACY_AUTOTILE_SLOTS, legacyAutotileGaps, legacyAutotileShape, listCandidates, normalizeAutotileSource, type AssetCandidate, type ProjectLayout, type TilePreviewPixels, type TilesetCurationPort } from "@tk-reawakened/editor-model";
import type { TilesetSheetBrushAction, TilesetSheetGrowthAction } from "@tk-reawakened/editor-model";
import type { FileSystemService } from "@tk-reawakened/platform-services";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { commandPart } from "./command-id.ts";
import type { BrowserSession, BrowserAssetKind, BrowserSelection } from "./brush.ts";
import type { SourceVisit } from "./source-visit.ts";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { TilesetCurationPanel } from "./tileset-curation-panel.tsx";
import { HelpTip } from "./help-tip.tsx";

interface BrowserCommandContext {
  readonly path: string | null;
  readonly port: TilesetCurationPort | null;
  readonly open: () => void;
  /** `true` when the tile under the sheet cursor can be a brush, otherwise why not. */
  readonly brushable: true | string;
  /** `true` when the tile under the sheet cursor has an artwork editor this host can open, otherwise why not. */
  readonly openable: true | string;
  readonly useAsBrush: () => void;
  readonly openArtwork: () => void;
  /** `true` when the open set is used as an autotile set and has too few tiles for every shape, otherwise why not. */
  readonly missingShapes: true | string;
  readonly showMissingShapes: () => void;
  chooseReference(reference: string): void;
  editReference(reference: string): void;
  closeActions(): void;
}
const BROWSER_COMMANDS = defineCommands<BrowserCommandContext>([
  { id: "tilesetBrowser.curate", label: "Curate tilesets", description: "Open the two-pane tileset curation workspace for the current legacy tileset.", category: "View", enabled: (context) => context.path !== null && context.port !== null || "Choose a legacy tileset in a game with an available curator.", run: (context) => context.open() },
  {
    id: "tilesetBrowser.useAsBrush",
    label: "Use Tile as Brush",
    description: "Makes the tile you picked in the tileset sheet the board brush. Only the retained brush changes: no board or tileset file is written, and nothing is painted until you draw on a board.",
    category: "Edit",
    enabled: (context) => context.brushable,
    run: (context) => context.useAsBrush(),
  },
  {
    id: "tilesetBrowser.openArtwork",
    label: "Open Tile Artwork",
    description: "Opens the artwork of the tile you picked in the tileset sheet in its own editor tab, at that tile. The board keeps its brush, selection and sheet position for your return; opening writes nothing.",
    category: "View",
    enabled: (context) => context.openable,
    run: (context) => context.openArtwork(),
  },
  {
    id: "tilesetBrowser.showMissingShapes",
    label: "Show Missing Autotile Shapes",
    description: "Opens the Legacy autotiles section of the tileset browser and moves to the list of shapes this set has no tile for. Shown for an autotile set with fewer than 52 tiles. Nothing is changed.",
    category: "View",
    enabled: (context) => context.missingShapes,
    run: (context) => context.showMissingShapes(),
  },
]);

let browsersMade = 0;

const SOURCES = [
  { kind: "tiles" as const, extensions: [".tst", ".iso", ".tan", ".gph"] },
  { kind: "bitmaps" as const, extensions: [".tbm"] },
] as const;

interface Source extends AssetCandidate {
  readonly kind: BrowserAssetKind;
  readonly boardTile: string | null;
}

/** One row: the retained brush shape plus the one-based tile its own file names, kept out of the shared selection. */
interface BrowserRow extends BrowserSelection {
  readonly tile: number | null;
}

/** The registered editor a source file opens in: its path decides, through the same table every host opens documents by. */
function sourceEditorId(path: string): "tileset" | "tile-bitmap" | "tile-animation" | null {
  const id = kindForPath(path)?.id;
  return id === "tileset" || id === "tile-bitmap" || id === "tile-animation" ? id : null;
}

function suffix(path: string): string {
  const dot = path.lastIndexOf(".");
  return dot < 0 ? "" : path.slice(dot).toLowerCase();
}


export interface TilesetBrowserContext {
  readonly session: BrowserSession;
  readonly fs: Pick<FileSystemService, "list" | "read">;
  readonly layout: ProjectLayout;
  readonly curationPort: TilesetCurationPort | null;
  readonly openSource?: (visit: SourceVisit) => Promise<string | null>;
  /** Whether `openSource` reaches an animated tile editor. Only the browser host has one wired. */
  readonly editsAnimatedTiles?: boolean;
  readonly growSheet?: TilesetSheetGrowthAction;
  readonly saveSheetBrush?: TilesetSheetBrushAction;
}

export interface TilesetBrowserProps {
  readonly context: TilesetBrowserContext;
  readonly onPublished?: ((path: string) => void) | null;
  readonly emptyStatusId?: string;
  /**
   * `list` (the default) shows one card per tile with its own actions. `sheet` shows the tiles as one contiguous wrapping
   * grid in source order, with a sheet cursor and one Select brush / Open artwork pair below it (story 30.3).
   */
  readonly presentation?: "list" | "sheet";
}

/** T-24's shared board palette; curation is the shared host-owned draft workflow. */
export function TilesetBrowser({ context, onPublished = null, presentation = "list", emptyStatusId }: TilesetBrowserProps) {
  const sheet = presentation === "sheet";
  const { fs, layout, session } = context;
  const [ids] = useState(() => {
    browsersMade += 1;
    return `tkr-tileset-browser-${browsersMade}`;
  });
  const initial = session.getSnapshot();
  const [brush, setBrush] = useState<BrowserSelection | null>(initial.selection);
  /** The sheet cursor: the tile the sheet's actions apply to. It starts on the brush; it is view state, never a brush. */
  const [cursor, setCursor] = useState<string | null>(initial.selection?.reference ?? null);
  const [sources, setSources] = useState<readonly Source[]>([]);
  const [path, setPath] = useState<string | null>(initial.path);
  const [items, setItems] = useState<readonly BrowserRow[]>([]);
  const [previews, setPreviews] = useState<ReadonlyMap<string, TilePreviewPixels>>(new Map());
  const [loadedPath, setLoadedPath] = useState<string | null>(null);
  const loadedPathRef = useRef<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  /** The open actions menu, by row reference: a reload of the list (an asset refresh) makes new row objects but keeps it open. */
  const [menu, setMenu] = useState<string | null>(null);
  const [autotileMarks, setAutotileMarks] = useState<readonly string[]>(initial.autotileMarks);
  const list = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuInvoker = useRef<HTMLElement | null>(null);
  const curationDialog = useRef<HTMLDialogElement>(null);
  const request = useRef(0);
  const sourceCache = useRef<readonly Source[]>([]);
  const observedPath = useRef(initial.path);
  const activeSource = sources.find((source) => source.path === path) ?? null;
  const [curating, setCurating] = useState(false);
  const cursorItem = sheet ? items.find((item) => item.reference === cursor) ?? items.find((item) => item.reference === brush?.reference) ?? items[0] ?? null : null;
  const tilesLoaded = loadedPath !== null && items.length > 0 && items.every((row) => row.kind === "tiles" && row.tile !== null);
  const setReference = tilesLoaded ? items[0]!.reference.replace(/\d+$/, "") : null;
  const markReference = setReference?.replaceAll("\\", "/") ?? null;
  const markKey = markReference === null ? null : normalizeAutotileSource(markReference);
  const recognizedByName = tilesLoaded && autotileSource(items[0]!.reference) !== null;
  const markedHere = markKey !== null && autotileMarks.some((mark) => normalizeAutotileSource(mark) === markKey);
  /** The shapes an autotile set has no tile for; an ordinary set has no shapes to miss. */
  const missingShapes = recognizedByName || markedHere ? legacyAutotileGaps(items.length) : [];
  const autotileDetails = useRef<HTMLDetailsElement>(null);
  const missingList = useRef<HTMLParagraphElement>(null);
  const itemDefinitions = useMemo(() => items.flatMap((item) => {
    const editorId = context.openSource === undefined ? null : sourceEditorId(item.path);
    const editor = editorId === "tile-animation" && context.editsAnimatedTiles !== true ? null : editorId;
    return [
      {
        id: `tilesetBrowser.chooseBrush.${commandPart(item.reference)}`,
        label: item.kind === "bitmaps" ? `Use ${item.label} as the stamp brush` : `Use ${item.label} as the board brush`,
        description: "Make this asset the retained board brush. No board or tileset file is written until you paint with it.",
        category: "Edit" as const,
        enabled: () => (item.kind === "bitmaps" ? item.stamp !== null : item.boardTile !== null) ? true : item.kind === "bitmaps" ? "This tile bitmap has no cells, so it cannot be a stamp." : "This tileset has no board tile for this row.",
        run: (control: BrowserCommandContext) => control.chooseReference(item.reference),
      },
      {
        id: `tilesetBrowser.chooseAnyBrush.${commandPart(item.reference)}`,
        label: "Use this asset as the brush",
        description: "Make this asset the retained board brush from the list. No board or tileset file is written until you paint with it.",
        category: "Edit" as const,
        enabled: () => item.boardTile !== null || item.stamp !== null ? true : "This tile bitmap has no cells, so it cannot be a brush.",
        run: (control: BrowserCommandContext) => control.chooseReference(item.reference),
      },
      ...(editor === null ? [] : [{
        id: `tilesetBrowser.editSource.${commandPart(item.reference)}`,
        label: editor === "tile-bitmap" ? "Edit tile bitmap" : editor === "tile-animation" ? "Edit animated tile" : "Edit tile artwork",
        description: "Open this asset's own editor at this tile. Nothing in the tileset or the board changes.",
        category: "View" as const,
        run: (control: BrowserCommandContext) => control.editReference(item.reference),
      }]),
    ];
  }), [items, context.openSource, context.editsAnimatedTiles]);
  const browserCommands = useEditorCommands(useMemo(() => defineCommands([...BROWSER_COMMANDS.definitions, ...itemDefinitions, {
    id: "tilesetBrowser.closeActions", label: "Close actions", description: "Close the row's actions menu and return focus to the control that opened it.", category: "View",
    run: () => closeMenu(),
  }]), [itemDefinitions]), {
    path: activeSource !== null && [".tst", ".iso"].includes(suffix(activeSource.path)) ? activeSource.path : null,
    port: context.curationPort,
    open: () => setCurating(true),
    brushable: cursorItem === null ? "Pick a tile in the tileset sheet first."
      : cursorItem.boardTile !== null || cursorItem.stamp !== null ? true
        : "This tile bitmap has no cells, so it cannot be a brush. Open it to give it a size.",
    openable: cursorItem === null ? "Pick a tile in the tileset sheet first."
      : context.openSource === undefined ? "This host cannot open another editor from the tileset sheet."
        : sourceEditorId(cursorItem.path) !== null ? true
          : "Animated tiles, single pictures and isometric tilesets have no artwork editor yet.",
    useAsBrush: () => { if (cursorItem !== null && (cursorItem.boardTile !== null || cursorItem.stamp !== null)) choose(cursorItem); },
    openArtwork: () => { if (cursorItem !== null) editSource(cursorItem); },
    missingShapes: missingShapes.length > 0 ? true : "No missing shapes",
    showMissingShapes: () => {
      if (autotileDetails.current === null) return;
      autotileDetails.current.open = true;
      missingList.current?.focus();
      missingList.current?.scrollIntoView({ block: "nearest" });
    },
    chooseReference: (reference) => { const item = items.find((candidate) => candidate.reference === reference); if (item !== undefined) choose(item); },
    editReference: (reference) => { const item = items.find((candidate) => candidate.reference === reference); if (item !== undefined) editSource(item); },
    closeActions: () => closeMenu(),
  });
  useLayoutEffect(() => {
    const dialog = curationDialog.current;
    if (dialog === null) return;
    if (curating && !dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLElement>("h1")?.focus();
    } else if (!curating && dialog.open) {
      dialog.close();
    }
  }, [curating]);

  useEffect(() => session.subscribe(() => {
    const state = session.getSnapshot();
    setBrush(state.selection);
    setAutotileMarks(state.autotileMarks);
    if (state.path !== observedPath.current) {
      observedPath.current = state.path;
      const source = sourceCache.current.find((candidate) => candidate.path === state.path);
      if (source !== undefined) void load(source, sourceCache.current);
      else setPath(state.path);
    }
    if (list.current !== null && loadedPathRef.current === state.path && list.current.scrollTop !== state.scrollTop) list.current.scrollTop = state.scrollTop;
  }), [session]);
  useEffect(() => {
    let active = true;
    void Promise.all(SOURCES.map(async ({ kind, extensions }) => {
      const result = await listCandidates(fs, layout, kind, extensions);
      return { kind, ...result };
    })).then((results) => {
      if (!active) return;
      const all = results.flatMap(({ kind, candidates }) => candidates.map((candidate): Source => ({
        ...candidate,
        kind,
        boardTile: [".tan", ".gph"].includes(suffix(candidate.path)) ? candidate.reference.replaceAll("/", "\\") : null,
      })));
      sourceCache.current = all;
      setSources(all);
      const restored = all.find((source) => source.path === session.getSnapshot().path) ?? all[0] ?? null;
      observedPath.current = restored?.path ?? null;
      setPath(restored?.path ?? null);
      if (restored !== null) void load(restored, all);
      const failures = results.flatMap((result) => result.failures.map(({ path: folder, error }) => `${folder}: ${error.message}`));
      if (failures.length > 0) setMessage(`Some asset folders could not be read: ${failures.join("; ")}`);
    }).catch((error: unknown) => {
      if (active) setMessage(error instanceof Error ? error.message : String(error));
    });
    return () => { active = false; request.current += 1; };
  }, [fs, layout, session]);

  useEffect(() => {
    if (menu !== null) menuRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [menu]);
  useEffect(() => {
    for (const [reference, preview] of previews) {
      const canvas = [...(list.current?.querySelectorAll<HTMLCanvasElement>("canvas[data-preview-reference]") ?? [])]
        .find((candidate) => candidate.dataset.previewReference === reference);
      const context2d = canvas?.getContext("2d");
      if (canvas === undefined || canvas === null || context2d === null || context2d === undefined) continue;
      canvas.width = preview.width;
      canvas.height = preview.height;
      const image = context2d.createImageData(preview.width, preview.height);
      image.data.set(preview.pixels);
      context2d.putImageData(image, 0, 0);
    }
  }, [items, previews]);
  useEffect(() => {
    for (const canvas of root.current?.querySelectorAll<HTMLCanvasElement>("canvas[data-autotile-slot]") ?? []) {
      const set = items[0]?.reference.replace(/\d+$/, "");
      const preview = set === undefined ? undefined : previews.get(`${set}${canvas.dataset.autotileSlot}`);
      const context2d = canvas.getContext("2d");
      if (preview === undefined || context2d === null || context2d === undefined) continue;
      canvas.width = preview.width;
      canvas.height = preview.height;
      const image = context2d.createImageData(preview.width, preview.height);
      image.data.set(preview.pixels);
      context2d.putImageData(image, 0, 0);
    }
  }, [items, previews, brush, autotileMarks]);
  useEffect(() => {
    if (list.current !== null && loadedPath === path) list.current.scrollTop = session.getSnapshot().scrollTop;
  }, [loadedPath, path, session]);

  async function load(source: Source, available = sources): Promise<void> {
    // Another source closes the actions menu; reloading the same source (a late listing or refresh) keeps it open.
    if (loadedPathRef.current !== source.path) setMenu(null);
    loadedPathRef.current = null;
    setLoadedPath(null);
    const currentRequest = ++request.current;
    observedPath.current = source.path;
    setPath(source.path);
    setMessage(null);
    session.update({ path: source.path, scrollTop: session.getSnapshot().scrollTop });
    const isCurrent = (): boolean => currentRequest === request.current;
    const previewer = createTileSourcePreviewer(available, async (path) => {
      const result = await fs.read(path);
      return result.ok ? result.value : null;
    });
    try {
      const result = await fs.read(source.path);
      if (!isCurrent()) return;
      if (!result.ok) {
        setItems([]);
        setPreviews(new Map());
        setMessage(`Cannot read ${source.path}: ${result.error.message}`);
        loadedPathRef.current = source.path;
        setLoadedPath(source.path);
        return;
      }
      const rendered = await previewer.previewSource(source, result.value);
      if (!isCurrent()) return;
      if (!rendered.ok) throw new Error(rendered.message);
      const reference = source.reference.replaceAll("/", "\\");
      if (rendered.value.kind === "tileset") {
        const nextItems: BrowserRow[] = [];
        const tileCount = rendered.value.tiles.length;
        const nextPreviews = new Map<string, TilePreviewPixels>();
        rendered.value.tiles.forEach((preview, index) => {
          const tileReference = `${reference}${index + 1}`;
          nextItems.push({ kind: "tiles", path: source.path, reference: tileReference, label: `${source.name} tile ${index + 1}`, boardTile: tileReference, stamp: null, tile: index + 1, autotileTileCount: tileCount });
          nextPreviews.set(tileReference, preview);
        });
        const selected = session.getSnapshot().selection;
        if (selected?.kind === "tiles" && selected.path === source.path && selected.reference.startsWith(reference)) {
          const selectedTile = Number(selected.reference.slice(reference.length));
          if (Number.isSafeInteger(selectedTile) && selectedTile > 0) {
            if (selectedTile > tileCount) session.update({ selection: null });
            else session.update({ selection: { ...selected, boardTile: nextItems[selectedTile - 1]!.boardTile, autotileTileCount: tileCount } });
          }
        }
        setItems(nextItems);
        setPreviews(nextPreviews);
        loadedPathRef.current = source.path;
        setLoadedPath(source.path);
        return;
      }
      const selection: BrowserRow = {
        kind: source.kind,
        path: source.path,
        reference,
        label: source.name,
        boardTile: source.boardTile,
        // A bitmap that draws no cells is not a stamp; it stays a source that can be opened and repaired.
        stamp: rendered.value.kind === "bitmap" && rendered.value.size.width > 0 && rendered.value.size.height > 0 ? rendered.value.size : null,
        tile: null,
      };
      const preview = rendered.value.preview;
      if (rendered.value.kind === "animation") {
        setMessage(`Animated tile: ${rendered.value.frameCount} frames at ${1000 / rendered.value.speed} ms per frame. Select the animation as a board brush.`);
      } else if (rendered.value.kind === "bitmap") {
        const { size, missing } = rendered.value;
        setMessage(
          (selection.stamp === null
            ? "Tile bitmap with no cells, so it cannot be a stamp brush. Open it in the tile bitmap editor to give it a size."
            : `Tile bitmap, ${size.width} × ${size.height} tiles. Select it as a whole stamp brush, or open it in the tile bitmap editor.`) +
            (missing.length === 0 ? "" : ` ${missing.length === 1 ? "A tile it names is" : `${missing.length} tiles it names are`} missing from the project (${missing.join(", ")}), so those cells are drawn empty; open it to repair them.`),
        );
      }
      setItems([selection]);
      setPreviews(preview === null ? new Map() : new Map([[selection.reference, preview]]));
      loadedPathRef.current = source.path;
      setLoadedPath(source.path);
    } catch (error) {
      if (!isCurrent()) return;
      setItems([]);
      setPreviews(new Map());
      setMessage(error instanceof Error ? `${source.path}: ${error.message}` : String(error));
      loadedPathRef.current = source.path;
      setLoadedPath(source.path);
    }
  }

  const closeMenu = (): void => {
    const invoker = menu === null ? null : menuInvoker.current;
    menuInvoker.current = null;
    setMenu(null);
    if (invoker !== null) queueMicrotask(() => invoker.isConnected && invoker.focus());
  };
  const choose = (item: BrowserSelection): void => {
    setCursor(item.reference);
    // The retained selection is the shared brush contract; marks belong to the project session, not to a brush.
    session.update({ selection: { kind: item.kind, path: item.path, reference: item.reference, label: item.label, boardTile: item.boardTile, stamp: item.stamp, ...(item.autotileTileCount === undefined ? {} : { autotileTileCount: item.autotileTileCount }) } });
    closeMenu();
  };

  /**
   * The registered editor this row's own file opens in, or `null` when the document-kind registry has none for it. The
   * file's path decides, never the row's label or the retained brush, so a tile bitmap and a tileset are told apart by
   * the same table every host opens documents through.
   */
  const sourceEditor = (item: BrowserRow): "tileset" | "tile-bitmap" | "tile-animation" | null => {
    const id = context.openSource === undefined ? null : sourceEditorId(item.path);
    return id === "tile-animation" && context.editsAnimatedTiles !== true ? null : id;
  };

  const editSource = (item: BrowserRow): void => {
    closeMenu();
    const opened: Promise<string | null> = context.openSource?.({ path: item.path, tile: item.tile, context: null }) ?? Promise.resolve("This host cannot open another editor from the browser.");
    void opened.then(
      (reason) => { if (reason !== null) setMessage(`Cannot open ${item.path}: ${reason}`); },
      (error: unknown) => setMessage(`Cannot open ${item.path}: ${error instanceof Error ? error.message : String(error)}`),
    );
  };

  const openMenu = (item: BrowserRow, invoker: HTMLElement): void => {
    menuInvoker.current = invoker;
    setCursor(item.reference);
    setMenu(item.reference);
  };

  /** Move the sheet cursor and its tab stop; the brush stays until the author chooses. */
  const moveCursor = (to: number): void => {
    const target = items[Math.max(0, Math.min(items.length - 1, to))];
    if (target === undefined) return;
    setCursor(target.reference);
    queueMicrotask(() => {
      const button = [...(list.current?.querySelectorAll<HTMLElement>("[data-browser-reference]") ?? [])]
        .find((element) => element.dataset.browserReference === target.reference)?.querySelector<HTMLButtonElement>("button");
      button?.focus();
    });
  };
  /** How many tiles one row of the wrapping sheet holds, measured from where the tiles were laid out. */
  const sheetColumns = (): number => {
    const cells = [...(list.current?.querySelectorAll<HTMLElement>("[data-browser-reference]") ?? [])];
    const top = cells[0]?.offsetTop;
    const count = cells.findIndex((cell) => cell.offsetTop !== top);
    return count <= 0 ? Math.max(1, cells.length) : count;
  };
  const keyboard = (event: KeyboardEvent): void => {
    const row = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-browser-reference]") : null;
    const item = items.find((candidate) => candidate.reference === row?.dataset.browserReference);
    if (sheet && item !== undefined && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      const index = items.indexOf(item);
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -sheetColumns(), ArrowDown: sheetColumns(), Home: -index, End: items.length - 1 - index }[event.key];
      if (step !== undefined) {
        event.preventDefault();
        moveCursor(index + step);
        return;
      }
    }
    if (event.shiftKey && event.key === "F10" && item !== undefined) {
      const control = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button") : null;
      const invoker = control !== null && row?.contains(control) ? control : row?.querySelector<HTMLButtonElement>("button") ?? row;
      if (invoker !== null) {
        event.preventDefault();
        openMenu(item, invoker);
      }
    }
  };

  const menuKeys = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
  };

  /** One tile's actions: the list shows it under the card; the sheet shows it below the sheet so the grid stays contiguous. */
  const actionsMenu = (item: BrowserRow, editor: "tileset" | "tile-bitmap" | "tile-animation" | null) => (
    <div ref={menuRef} class="tkr-tileset-browser-menu" role="group" aria-label={`${item.label} actions`} onKeyDown={menuKeys}>
      {item.kind !== "bitmaps" ? (
        <CommandButton command={`tilesetBrowser.chooseBrush.${commandPart(item.reference)}`}>Select as board brush</CommandButton>
      ) : (
        <CommandButton command={`tilesetBrowser.chooseBrush.${commandPart(item.reference)}`}>Select as stamp brush</CommandButton>
      )}
      {editor === null ? (
        <button type="button" disabled aria-describedby={`${ids}-source-edit-unavailable`}>Edit source unavailable</button>
      ) : (
        <CommandButton command={`tilesetBrowser.editSource.${commandPart(item.reference)}`}>{editor === "tile-bitmap" ? "Edit tile bitmap" : editor === "tile-animation" ? "Edit animated tile" : "Edit tile artwork"}</CommandButton>
      )}
      <CommandButton command="tilesetBrowser.closeActions">Close actions</CommandButton>
    </div>
  );
  const sheetMenu = (item: BrowserRow) => actionsMenu(item, sourceEditor(item));

  return (
    <CommandScope as="section" class="tkr-tileset-browser" aria-label="Tileset browser" onKeyDown={keyboard} commands={browserCommands}>
      <div ref={root} class="tkr-tileset-browser-gallery">
        <h2 class="tkr-tileset-browser-heading">{sheet ? "Tileset" : "Tileset browser"}</h2>
      {context.curationPort === null ? null : <CommandButton command="tilesetBrowser.curate" />}
      <label for={`${ids}-source`}>Source</label>
      <div class="tkr-tileset-source-control">
        <select id={`${ids}-source`} value={path ?? ""} onChange={(event) => {
          const source = sources.find((candidate) => candidate.path === event.currentTarget.value);
          if (source !== undefined) void load(source);
        }}>
          {sources.map((source) => <option key={source.path} value={source.path}>{source.reference} ({source.kind === "tiles" ? suffix(source.path).slice(1) : "tile bitmap"})</option>)}
        </select>
        <svg class="tkr-tileset-source-arrow" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </div>
      <div data-editor-commands="exclude" class={sheet ? "tkr-tileset-browser-list tkr-tileset-browser-sheet" : "tkr-tileset-browser-list"} ref={list} role="list" aria-label="Tiles and assets" onScroll={(event) => session.update({ path, scrollTop: event.currentTarget.scrollTop })}>
        {sheet ? items.map((item) => {
          const chosen = brush?.reference === item.reference;
          const here = cursorItem?.reference === item.reference;
          return (
          <div
            key={item.reference}
            data-browser-reference={item.reference}
            class={here ? "tkr-tileset-browser-item tkr-tileset-browser-cell tkr-tileset-browser-cursor" : "tkr-tileset-browser-item tkr-tileset-browser-cell"}
            role="listitem"
            onContextMenu={(event) => {
              event.preventDefault();
              const invoker = event.currentTarget.querySelector<HTMLButtonElement>("button");
              if (invoker !== null) openMenu(item, invoker);
            }}
          >
            <button
              type="button"
              class={chosen ? "tkr-tileset-browser-source tkr-tileset-browser-source-selected" : "tkr-tileset-browser-source"}
              aria-pressed={chosen}
              aria-keyshortcuts="Shift+F10"
              tabIndex={here ? 0 : -1}
              aria-label={item.label}
              title={chosen ? `${item.label} (brush)` : item.label}
              data-editor-commands="exclude"
              onFocus={() => setCursor(item.reference)}
              onClick={() => {
                // A source that is neither a board tile nor a stamp (a bitmap with no cells) is never a brush.
                if (item.boardTile !== null || item.stamp !== null) choose(item);
                else setCursor(item.reference);
              }}
            >
              {previews.has(item.reference) ? (
                <canvas
                  class="tkr-tileset-browser-preview"
                  data-preview-reference={item.reference}
                  width={32}
                  height={32}
                  role="img"
                  aria-label={`Preview of ${item.label}`}
                />
              ) : <span class="tkr-tileset-browser-cell-number" aria-hidden="true">{item.tile ?? "?"}</span>}
              <span class="tkr-visually-hidden">{item.label}</span>
            </button>
          </div>
          );
        }) : items.map((item) => {
          const editor = sourceEditor(item);
          return (
          <div
            key={item.reference}
            data-browser-reference={item.reference}
            class="tkr-tileset-browser-item"
            role="listitem"
            onContextMenu={(event) => {
              event.preventDefault();
              const invoker = event.currentTarget.querySelector<HTMLButtonElement>("button");
              if (invoker !== null) openMenu(item, invoker);
            }}
          >
            <button
              type="button"
              class={brush?.reference === item.reference ? "tkr-tileset-browser-source tkr-tileset-browser-source-selected" : "tkr-tileset-browser-source"}
              aria-pressed={brush?.reference === item.reference}
              data-editor-commands="exclude"
              onClick={() => {
                // A source that is neither a board tile nor a stamp (a bitmap with no cells) is never a brush.
                if (item.boardTile !== null || item.stamp !== null) choose(item);
              }}
            >
              {previews.has(item.reference) ? (
                <canvas
                  class="tkr-tileset-browser-preview"
                  data-preview-reference={item.reference}
                  role="img"
                  aria-label={`Preview of ${item.label}`}
                />
              ) : null}
              <span>{item.label}</span>
            </button>
            <CommandButton command={`tilesetBrowser.chooseAnyBrush.${commandPart(item.reference)}`} class="tkr-tileset-browser-select-brush">
              {item.kind === "bitmaps" ? "Select stamp brush" : "Select brush"}
            </CommandButton>
            {/* Opening a menu is not an editor action; the menu's items are. */}
            <button type="button" data-editor-commands="exclude" onClick={(event) => openMenu(item, event.currentTarget)}>More actions</button>
            {menu === item.reference ? actionsMenu(item, editor) : null}
          </div>
          );
        })}
      </div>
      {sheet ? <div class="tkr-tileset-browser-sheet-actions" role="group" aria-label="Tileset sheet actions">
        <p class="tkr-tileset-browser-cursor-label" aria-live="polite">
          {cursorItem === null ? "Choose a tile."
            : brush?.reference === cursorItem.reference ? <><strong>{cursorItem.label}</strong> is the brush.</>
              : <>Picked <strong>{cursorItem.label}</strong>.</>}
        </p>
        <CommandButton command="tilesetBrowser.useAsBrush" class="tkr-tileset-browser-select-brush">
          {cursorItem?.kind === "bitmaps" ? "Select stamp brush" : "Select brush"}
        </CommandButton>
        <CommandButton command="tilesetBrowser.openArtwork" class="tkr-tileset-browser-open-artwork">Open artwork</CommandButton>
        {menu !== null && cursorItem !== null && menu === cursorItem.reference ? sheetMenu(cursorItem) : null}
      </div> : null}

      {missingShapes.length === 0 ? null : <p class="tkr-tileset-browser-autotile-warning" role="note">
        <span>{missingShapes.length === 1 ? "1 missing shape" : `${missingShapes.length} missing shapes`}</span>
        <CommandButton command="tilesetBrowser.showMissingShapes">Show missing</CommandButton>
      </p>}
      {setReference === null ? null : <details ref={autotileDetails}>
        <summary>Legacy autotiles</summary>
        <section class="tkr-tileset-browser-autotile" aria-label="Legacy autotile set" data-autotile-set={setReference}>
        <p role="status">{recognizedByName
          ? "Recognised by name"
          : markedHere ? "Marked as autotiles" : "Ordinary tileset."}</p>
          <label><input type="checkbox" checked={recognizedByName || markedHere} disabled={recognizedByName || items.length === 0}
            onChange={(event) => {
              if (markReference === null || markKey === null) return;
              const marks = session.getSnapshot().autotileMarks;
              session.update({ autotileMarks: event.currentTarget.checked
                ? marks.some((mark) => normalizeAutotileSource(mark) === markKey) ? marks : [...marks, markReference]
                : marks.filter((mark) => normalizeAutotileSource(mark) !== markKey) });
            }} />
          Legacy slot order</label>
        {recognizedByName || markedHere ? <>
          {missingShapes.length > 0
            ? <p ref={missingList} tabIndex={-1} role="note"><strong>Missing shapes</strong> · <span>{items.length} of 52 tiles</span><br />
              {missingShapes.map((slot) => `${slot} (${legacyAutotileShape(slot)})`).join("; ")}</p>
            : null}
          <ol class="tkr-tileset-browser-autotile-shapes" aria-label="The 47 autotile shapes drawn from this set">
            {LEGACY_AUTOTILE_SLOTS.map((slot) => <li key={slot} data-autotile-slot-item={slot}
              aria-label={slot > items.length ? `Slot ${slot}: missing, ${legacyAutotileShape(slot)}` : `Slot ${slot}: ${legacyAutotileShape(slot)}`}>
              {slot > items.length ? <span class="tkr-tileset-browser-autotile-gap">gap</span> : <canvas data-autotile-slot={slot} role="img" aria-label={`Tile ${slot} of this set`} />}
              <span>{slot}</span>
            </li>)}
          </ol>
          <p class="tkr-tileset-browser-note">Check edges visually</p>
        </> : null}
        </section>
      </details>}
      {sheet ? <HelpTip label="Tileset sheet">
      <p id={`${ids}-source-edit-unavailable`} class="tkr-tileset-browser-note" role="note">
          {sheet ? `Click a tile to make it the brush, or move with the arrow keys and press Select brush. Open artwork edits a regular .tst at that tile, or a tile bitmap${context.editsAnimatedTiles === true ? ", or an animated tile. Single pictures and isometric tilesets have no editor yet." : ". Animated tiles, single pictures and isometric tilesets have no editor yet."} Browsing and brush selection do not change source files or paint a board.` : <>Edit tile artwork opens a regular .tst in the tileset editor at the tile you chose; tile bitmaps open in the tile bitmap editor. {context.editsAnimatedTiles === true ? "Animated tiles open in the animated tile editor. Single pictures and isometric tilesets have no editor yet." : "Animated tiles, single pictures and isometric tilesets have no editor yet."} Browsing and brush selection do not change source files or paint a board.</>}
        </p>
      </HelpTip> : <>
      <p id={`${ids}-source-edit-unavailable`} class="tkr-tileset-browser-note" role="note">
        {sheet ? `Click a tile to make it the brush, or move with the arrow keys and press Select brush. Open artwork edits a regular .tst at that tile, or a tile bitmap${context.editsAnimatedTiles === true ? ", or an animated tile. Single pictures and isometric tilesets have no editor yet." : ". Animated tiles, single pictures and isometric tilesets have no editor yet."} Browsing and brush selection do not change source files or paint a board.` : <>Edit tile artwork opens a regular .tst in the tileset editor at the tile you chose; tile bitmaps open in the tile bitmap editor. {context.editsAnimatedTiles === true ? "Animated tiles open in the animated tile editor. Single pictures and isometric tilesets have no editor yet." : "Animated tiles, single pictures and isometric tilesets have no editor yet."} Browsing and brush selection do not change source files or paint a board.</>}
      </p>
      </>}
      <p id={emptyStatusId} class="tkr-tileset-browser-empty" role="status" hidden={activeSource !== null}>
        {activeSource === null ? "No brush sources" : null}
      </p>
      {message === null ? null : <p class="tkr-tileset-browser-message" role="alert">{message}</p>}
      </div>
      <dialog ref={curationDialog} class="tkr-curation-dialog" aria-label="Curate tilesets" onCancel={(event) => { event.preventDefault(); curationDialog.current?.querySelector<HTMLButtonElement>('[data-command="tilesetCuration.cancel"]')?.click(); }}>
        {curating && context.curationPort !== null ? <TilesetCurationPanel port={context.curationPort} initialRequest={{ action: "open", path: activeSource?.path ?? "" }} onClose={() => setCurating(false)}
          onPublished={(publishedPath) => {
            onPublished?.(publishedPath);
            if (publishedPath === path && activeSource !== null) void load(activeSource);
          }} /> : null}
      </dialog>
    </CommandScope>
  );
}
