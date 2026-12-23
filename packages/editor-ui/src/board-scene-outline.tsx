import { HelpTip } from "./help-tip.tsx";
import {
  BOARD_GUIDE_GROUPS,
  boardObjectGuide,
  boardObjectLabel,
  type BoardDocumentSnapshot,
  type BoardEditor,
  type BoardEditorState,
  type BoardGuideGroup,
  type BoardObjectKind,
  type BoardObjectSelection,
  type BoardOutlineCommandContext,
  type CommandRegistry,
} from "@tk-reawakened/editor-model";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { CommandButton } from "./command-scope.tsx";
import { IconGlyph } from "./icon-action.tsx";

export interface BoardSceneOutlineProps {
  readonly board: BoardDocumentSnapshot;
  readonly state: BoardEditorState;
  readonly editor: BoardEditor;
  readonly commands: CommandRegistry;
}

type BoardOutlineObject = BoardDocumentSnapshot["vectors"][number]
  | BoardDocumentSnapshot["programs"][number]
  | BoardDocumentSnapshot["sprites"][number]
  | BoardDocumentSnapshot["images"][number];

type BoardOutlineEntry = {
  readonly kind: BoardObjectKind;
  readonly index: number;
  readonly object: BoardOutlineObject;
  readonly selection: BoardObjectSelection;
  readonly label: string;
  readonly nameKey: string;
};

const OBJECT_FAMILIES: readonly { readonly kind: BoardObjectKind; readonly objects: (board: BoardDocumentSnapshot) => readonly BoardOutlineObject[] }[] = [
  { kind: "vectors", objects: (board) => board.vectors },
  { kind: "programs", objects: (board) => board.programs },
  { kind: "sprites", objects: (board) => board.sprites },
  { kind: "images", objects: (board) => board.images },
];

export const OUTLINE_COMMAND_PART: Readonly<Record<BoardGuideGroup, string>> = {
  walls: "Walls",
  "walk-behind": "WalkBehind",
  "other-geometry": "OtherGeometry",
  interactions: "Interactions",
  people: "People",
  images: "Images",
};

let outlinesMade = 0;

function describeLayerStatus(
  board: BoardDocumentSnapshot,
  state: BoardEditorState,
  kind: BoardObjectKind,
  object: BoardOutlineObject,
  group: BoardGuideGroup,
): string | null {
  const status: string[] = [];
  const hiddenByType = (kind === "vectors" && "type" in object && state.hiddenObjectTypes.includes(object.type))
    || (kind === "programs" && state.hiddenObjectTypes.includes("program"));
  if (state.hiddenGuides.includes(group)) status.push("Hidden guide");
  if (hiddenByType) status.push("Filtered by type");
  if (state.hidden.includes(object.layer - 1)) status.push("Hidden layer");
  if (object.layer - 1 !== state.layer) status.push("Other layer");
  if (state.lockedGuides.includes(group)) status.push("Locked");
  if (object.layer < 1 || object.layer > board.layers) status.push("Invalid layer");
  return status.length === 0 ? null : status.join("; ");
}

function layerName(board: BoardDocumentSnapshot, layer: number): string {
  return board.layerTitles[layer] || `Layer ${layer}`;
}

export function boardOutlineCommandContext(
  board: BoardDocumentSnapshot,
  state: BoardEditorState,
  editor: BoardEditor,
  sceneControls: () => HTMLElement | null,
): BoardOutlineCommandContext {
  const selectedObject = state.objectSelection === null
    ? undefined
    : board[state.objectSelection.kind][state.objectSelection.index];
  return {
    hiddenGuides: state.hiddenGuides,
    lockedGuides: state.lockedGuides,
    canRevealSelectedLayer: selectedObject === undefined ? "Select object first"
      : selectedObject.layer < 1 || selectedObject.layer > board.layers ? "Layer not found"
      : selectedObject.layer - 1 !== state.layer || "Layer already current",
    hasOverlap: state.overlap.length > 0,
    setGuideVisible: editor.setGuideVisible,
    setGuideLocked: editor.setGuideLocked,
    revealSelectedLayer: () => {
      const selection = state.objectSelection;
      if (selection === null) return;
      const object = board[selection.kind][selection.index];
      if (object === undefined) return;
      const layer = object.layer - 1;
      if (layer < 0 || layer >= board.layers) return;
      // Both a button and the palette can run this command. Return focus before the Reveal button disappears.
      sceneControls()?.querySelector('[data-command="board.outline.revealSelectedLayer"]:focus')
        ?.closest("li")?.querySelector<HTMLButtonElement>('button[aria-current="true"]')?.focus();
      editor.setLayerVisible(layer, true);
      editor.setLayer(layer);
    },
    dismissOverlap: editor.dismissOverlap,
  };
}

export function BoardSceneOutline({ board, state, editor, commands }: BoardSceneOutlineProps) {
  const id = useRef(0);
  if (id.current === 0) id.current = ++outlinesMade;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const target = dialog.current;
    if (target === null) return;
    if (state.overlap.length > 0 && !target.open) target.showModal();
    else if (state.overlap.length === 0 && target.open) target.close();
  }, [state.overlap]);

  const { groupedEntries, nameCounts } = useMemo(() => {
    const groupedEntries = new Map<BoardGuideGroup, BoardOutlineEntry[]>(
      BOARD_GUIDE_GROUPS.map(({ id: group }) => [group, []] as const),
    );
    const nameCounts = new Map<string, number>();
    for (const { kind, objects } of OBJECT_FAMILIES) {
      objects(board).forEach((object, index) => {
        const group = boardObjectGuide(kind, object);
        const label = boardObjectLabel(kind, index, object);
        const nameKey = `${group}:${object.layer}:${label}`;
        groupedEntries.get(group)!.push({ kind, index, object, selection: { kind, index }, label, nameKey });
        nameCounts.set(nameKey, (nameCounts.get(nameKey) ?? 0) + 1);
      });
    }
    return { groupedEntries, nameCounts };
  }, [board]);

  const candidates = (selection: BoardObjectSelection): { readonly label: string; readonly description: string } | null => {
    const object = board[selection.kind][selection.index] as BoardOutlineObject | undefined;
    if (object === undefined) return null;
    const type = selection.kind === "vectors" ? "Vector"
      : selection.kind === "programs" ? "Program"
        : selection.kind === "sprites" ? "Item" : "Image";
    return {
      label: boardObjectLabel(selection.kind, selection.index, object),
      description: `${type} slot ${selection.index}; ${layerName(board, object.layer)}`,
    };
  };

  return <div class="tkr-board-scene-outline">
    <details class="tkr-board-outline" open>
      <summary>Scene outline</summary>
      <HelpTip label="Scene outline"><p class="tkr-board-outline-instruction">Everything placed on this board, by kind. Pick a row to select that object on the board and in the inspector. With the Select tool, clicking where objects overlap lets you choose which one. The lock stops canvas edits to a kind; Overlays in the toolbar shows or hides its guides. Neither changes the game.</p></HelpTip>
      {BOARD_GUIDE_GROUPS.every(({ id: group }) => (groupedEntries.get(group) ?? []).length === 0)
        ? <p class="tkr-board-outline-empty">Nothing placed yet. Switch mode to draw regions or place programs, sprites and images.</p> : null}
      {BOARD_GUIDE_GROUPS.map(({ id: group, label }) => {
        const entries = groupedEntries.get(group) ?? [];
        const locked = state.lockedGuides.includes(group);
        // Story 30.3: the outline lists what is on the board; a kind with nothing placed shows no row.
        if (entries.length === 0 && !locked) return null;
        return <section class="tkr-board-outline-group" key={group} aria-labelledby={`tkr-board-outline-${id.current}-${group}`}>
          <header>
            <h3 id={`tkr-board-outline-${id.current}-${group}`}>{label}</h3>
            <CommandButton
              command={`board.outline.toggle${OUTLINE_COMMAND_PART[group]}Lock`}
              class={locked ? "tkr-board-outline-lock tkr-board-outline-locked" : "tkr-board-outline-lock"}
              aria-label={`Lock ${label} edits`}
              title={locked ? `${label} edits are locked. Unlock to edit them on the canvas.` : `Lock ${label} edits on the canvas`}
              aria-pressed={locked}
            ><IconGlyph icon="lock" /></CommandButton>
          </header>
          {entries.length === 0
            ? <p class="tkr-board-outline-empty">No objects</p>
            : <ul>{entries.map(({ kind, index, object, selection, label, nameKey }) => {
              const status = describeLayerStatus(board, state, kind, object, group);
              const selected = state.objectSelection?.kind === kind && state.objectSelection.index === index;
              const statusId = `tkr-board-outline-${id.current}-${group}-${kind}-${index}-status`;
              return <li key={`${kind}-${index}`}>
                <button
                  type="button"
                  class="tkr-board-outline-object"
                  data-editor-commands="exclude"
                  aria-current={selected ? "true" : undefined}
                  aria-describedby={status === null ? undefined : statusId}
                  onClick={() => editor.selectTarget(selection)}
                >{label}{(nameCounts.get(nameKey) ?? 0) > 1 ? <small> · Slot {index}</small> : null}</button>
                <span class="tkr-board-outline-layer">{layerName(board, object.layer)}</span>
                {status !== null && <span class="tkr-board-outline-status" id={statusId}>{status}</span>}
                {selected && object.layer >= 1 && object.layer <= board.layers && object.layer - 1 !== state.layer &&
                  <CommandButton
                    command="board.outline.revealSelectedLayer"
                    class="tkr-board-outline-reveal"
                    aria-label="Reveal selected layer"
                  >Reveal selected layer</CommandButton>}
              </li>;
            })}</ul>}
        </section>;
      })}
    </details>
    <dialog
      ref={dialog}
      class="tkr-board-outline-overlap"
      aria-labelledby={`tkr-board-outline-${id.current}-overlap-title`}
      onCancel={() => commands.execute("board.outline.dismissOverlap")}
    >
      <h2 id={`tkr-board-outline-${id.current}-overlap-title`}>Choose an object</h2>
      <ul>{state.overlap.map((target, index) => {
        const candidate = candidates(target);
        if (candidate === null) return null;
        const descriptionId = `tkr-board-outline-${id.current}-overlap-${target.kind}-${target.index}-description`;
        return <li key={`${target.kind}-${target.index}`}>
          <button
            type="button"
            data-editor-commands="exclude"
            aria-describedby={descriptionId}
            autoFocus={index === 0}
            onClick={() => editor.chooseOverlap(target)}
          >{candidate.label}</button>
          <span class="tkr-board-outline-candidate-meta" id={descriptionId}>{candidate.description}</span>
        </li>;
      })}</ul>
      <CommandButton command="board.outline.dismissOverlap">Cancel</CommandButton>
    </dialog>
  </div>;
}
