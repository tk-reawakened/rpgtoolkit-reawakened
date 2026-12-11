import type { BoardSettingsAppearance, CommandRegistry, PendingEdits } from "@tk-reawakened/editor-model";
import type { DocumentEdited } from "@tk-reawakened/platform-services";
import { render } from "preact";
import { useLayoutEffect, useState } from "preact/hooks";
import type { AuditionPanel } from "./board-audition.ts";
import { BoardObjectsView, type BoardObjectsNavigation } from "./board-objects-view.tsx";
import { BoardPropertiesView, type BoardPropertiesNavigation } from "./board-properties-view.tsx";
import { BoardTileSelectionView } from "./board-tile-selection-view.tsx";
import type { BoardInspectorAction, BoardInspectorResult, BoardInspectorState } from "./board-workspace-port.ts";
import { CommandScope } from "./command-scope.tsx";
import type { BoardViewDocument } from "./mount.ts";
import { useDocumentSnapshot } from "./use-document.ts";

export interface BoardInspectorProps {
  readonly doc: BoardViewDocument;
  readonly state: BoardInspectorState;
  readonly pendingEdits: PendingEdits;
  readonly onEdited: (event: DocumentEdited) => void;
  readonly run: (action: BoardInspectorAction, state: BoardInspectorState) => Promise<BoardInspectorResult>;
  readonly isLive?: () => boolean;
  readonly reportNotice?: (message: string) => boolean;
  readonly navigation?: BoardPropertiesNavigation;
  readonly objectNavigation?: BoardObjectsNavigation;
  readonly audition?: AuditionPanel;
  readonly onKeyDown?: (event: KeyboardEvent) => false | void;
  readonly commands?: CommandRegistry;
  /** The appearance draft to preview on the board canvas, or `null` when the stored values should show. */
  readonly onSettingsPreview?: (appearance: BoardSettingsAppearance | null) => void;
}

/** The browser owns the shelf element separately from the canvas's DOM. */
export function LocalBoardInspector({ shelf, ...props }: BoardInspectorProps & { readonly shelf: HTMLElement }) {
  useLayoutEffect(() => () => render(null, shelf), [shelf]);
  useLayoutEffect(() => { render(<BoardInspector {...props} />, shelf); });
  return null;
}

/** A shelf over the originating canvas and its one document, not a miniature board editor. */
export function BoardInspector(props: BoardInspectorProps) {
  const { doc, state, pendingEdits, onEdited, run, isLive, navigation, objectNavigation, audition, commands } = props;
  const snapshot = useDocumentSnapshot(doc);
  const [message, setMessage] = useState<string | null>(null);
  const disabled = snapshot.readOnly !== null || state.busy || state.revision !== snapshot.revision;
  const refuse = (why: string): void => {
    if (props.reportNotice?.(why) !== true) setMessage(why);
  };
  const invoke = async (action: BoardInspectorAction): Promise<BoardInspectorResult> => {
    setMessage(null);
    try {
      const result = await run(action, state);
      if (!result.ok) refuse(result.message);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      refuse(message);
      return { ok: false, message };
    }
  };
  const content = <>
    <header class="tkr-board-inspector-header">
      <h2>Board inspector</h2>
      <p title={doc.identity.path}>{doc.identity.path.split(/[\\/]/).at(-1)}</p>
      <span class="tkr-board-inspector-facts">{snapshot.grid.width} × {snapshot.grid.height} cells · {snapshot.layers} {snapshot.layers === 1 ? "layer" : "layers"}</span>
    </header>
    <div class="tkr-board-inspector-content">
      <BoardPropertiesView doc={doc} disabled={disabled} onEdited={onEdited} pendingEdits={pendingEdits}
        {...(isLive === undefined ? {} : { isLive })}
        {...(props.onSettingsPreview === undefined ? {} : { onPreview: props.onSettingsPreview })}
        {...(navigation === undefined ? {} : { navigation })}
        {...(audition === undefined ? {} : { audition })}
        open={state.settings} onOpen={(open) => { void invoke({ type: "settings", open }); }}
        onChooseStart={() => { void invoke({ type: "pick-start" }); }}
        onSetStart={async (column, row, layer) => (await invoke({ type: "set-start", column, row, layer })).ok} />
      {state.mode !== "tiles" || state.settings ? null : state.tileSelection == null
        ? <p class="tkr-board-inspector-hint">Nothing selected on layer {state.layer + 1}. Pick tiles with Select (S) to move, copy or erase them, or choose an object in the scene outline.</p>
        : <BoardTileSelectionView selection={state.tileSelection} disabled={disabled}
          onOffset={(columns, rows) => { void invoke({ type: "tile-offset", columns, rows }); }}
          onMove={(copy) => { void invoke({ type: "move-tiles", copy }); }}
          onErase={() => { void invoke({ type: "erase-tiles" }); }}
          onClear={() => { void invoke({ type: "clear-tiles" }); }} />}
      <div hidden={state.mode === "tiles" || state.settings}>
        <BoardObjectsView doc={doc} snapshot={snapshot} mode={state.objectMode} selection={state.selection}
          pointSelection={state.pointSelection} disabled={disabled || state.mode === "tiles" || state.settings} pendingEdits={pendingEdits} onEdited={onEdited}
          lockedGuides={state.lockedGuides}
          {...(isLive === undefined ? {} : { isLive })}
          {...(objectNavigation === undefined ? {} : { navigation: objectNavigation })}
          onSelect={(index) => { void invoke({ type: "select", index }); }}
          onReturnToDraft={(selection) => { void invoke({ type: "return-to-draft", selection }); }}
          onSelectPoints={(indices) => { void invoke({ type: "select-points", indices }); }}
          onCreate={async () => (await invoke({ type: "create" })).ok}
          onDelete={async () => (await invoke({ type: "remove" })).ok}
          onReorder={async (index) => (await invoke({ type: "move", index })).ok}
          onPickTransparent={(accept) => { void invoke({ type: "pick-transparent" }).then((result) => { if (result.ok && result.colour !== undefined) accept(result.colour); }); }} />
      </div>
      {message === null ? null : <p role="status">{message}</p>}
    </div>
  </>;
  return commands === undefined
    ? <section class="tkr-board-inspector" aria-label="Board inspector">{content}</section>
    : <CommandScope commands={commands} as="section" class="tkr-board-inspector" aria-label="Board inspector"
        {...(props.onKeyDown === undefined ? {} : { onKeyDown: props.onKeyDown })}>{content}</CommandScope>;
}
