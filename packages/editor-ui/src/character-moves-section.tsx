import {
  CHARACTER_MOVE_COMMANDS,
  CHARACTER_MOVE_FIRST_SLOT,
  CHARACTER_MOVE_LAST_SLOT,
  CHARACTER_MOVE_NUMBER_MESSAGE,
  characterMoveAvailability,
  characterMoveFieldProblem,
  characterMoveFileName,
  configuredCharacterMoves,
  parseCharacterMoveNumber,
  projectLayoutForDocumentPath,
  referencePath,
  type CharacterAuthoringFields,
  type SpriteCommand,
} from "@tk-reawakened/editor-model";
import type { FileSystemService } from "@tk-reawakened/platform-services";
import type { TargetedFocusEvent, TargetedInputEvent } from "preact";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AssetRefreshContext } from "./asset-refresh.ts";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import type { CharacterDrafts, CharacterEditing } from "./character-editing.ts";
import { CharacterReferenceRow } from "./character-reference-row.tsx";

/**
 * The character's Moves section (story 29.4, #2965; docs/design/definition-authoring-workspace.md#character-moves-in-detail-story-294-2965).
 * A sparse list of configured slots beside the selected slot's fields; every slot keeps its stored number.
 */

const MOVE_FIELDS = [
  ["file", "Special-move file"],
  ["minExp", "Minimum experience"],
  ["minLevel", "Minimum level"],
  ["condVar", "Condition variable"],
  ["condValue", "Required variable value"],
] as const;

type MoveField = (typeof MOVE_FIELDS)[number][0];
type MoveFieldChange = Extract<SpriteCommand, { readonly type: "set-character-move-fields" }>["changes"][number];

export interface CharacterMovesSectionProps {
  readonly character: CharacterAuthoringFields;
  readonly editing: CharacterEditing;
  readonly pickerAvailable: boolean;
  /** The slot on screen, owned by the parent so a problem in another slot can be shown from anywhere in the editor. */
  readonly slot: number;
  readonly setSlot: (slot: number) => void;
  /** Counts requests to put the keyboard in the shown slot's invalid field. */
  readonly recovery: number;
  readonly fs: Pick<FileSystemService, "readProject">;
  readonly projectId: string;
  readonly documentPath: string;
  /** Open the selected slot's linked file in its editor, remembering the way back; resolves with a message when it could not. */
  readonly open?: (path: string) => Promise<string | null>;
  /** Whether this host can open a project path; absent means the registered document kind decides. */
  readonly canOpen?: (path: string) => boolean;
}

const SLOTS = Array.from(
  { length: CHARACTER_MOVE_LAST_SLOT - CHARACTER_MOVE_FIRST_SLOT + 1 },
  (_, index) => index + CHARACTER_MOVE_FIRST_SLOT,
);

export function CharacterMovesSection({ character, editing, pickerAvailable, slot, setSlot, recovery, fs, projectId, documentPath, open, canOpen }: CharacterMovesSectionProps) {
  const detail = useRef<HTMLDivElement>(null);
  // After layout: showing the section first puts the pane back at its top, and focusing then scrolls to the field.
  useEffect(() => {
    if (recovery > 0) detail.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [recovery]);
  const assetRevision = useContext(AssetRefreshContext);
  const rows = configuredCharacterMoves(character);
  const stored = character.specialMoves[slot];
  const current = stored ?? { file: "", minExp: 0, minLevel: 0, condVar: "", condValue: "" };
  const configured = stored !== undefined && stored.file !== "";
  const fieldKey = (field: MoveField): string => `move:${slot}:${field}`;
  const storedReference = current.file.trim();
  const referencePathInProject = storedReference === "" ? null : referencePath(projectLayoutForDocumentPath(documentPath), "specialMoves", storedReference);
  const [referenceStatus, setReferenceStatus] = useState("No move file");

  useEffect(() => {
    let active = true;
    if (referencePathInProject === null) {
      setReferenceStatus("No move file");
      return () => { active = false; };
    }
    setReferenceStatus("Checking project…");
    void fs.readProject(projectId, referencePathInProject).then((result) => {
      if (!active) return;
      if (result.ok) setReferenceStatus(`Found: ${referencePathInProject}`);
      else if (result.error.code === "not-found") setReferenceStatus(`Missing file: ${referencePathInProject}`);
      else setReferenceStatus(`Unreadable file: ${referencePathInProject} (${result.error.message})`);
    }).catch((error: unknown) => {
      if (active) setReferenceStatus(`Unreadable file: ${referencePathInProject}${error instanceof Error ? ` (${error.message})` : ""}`);
    });
    return () => { active = false; };
  }, [referencePathInProject, fs, projectId, assetRevision]);

  const clearSlotDrafts = (): void => {
    editing.clearDrafts(MOVE_FIELDS.map(([field]) => fieldKey(field)));
    for (const [field] of MOVE_FIELDS) editing.setError(fieldKey(field), null);
  };

  const applyMoveSlot = (targetSlot: number, drafts: CharacterDrafts, skipPending: boolean): void => {
    const changes: MoveFieldChange[] = [];
    const clear: Array<readonly [string, string]> = [];
    const storedMove = character.specialMoves[targetSlot] ?? { file: "", minExp: 0, minLevel: 0, condVar: "", condValue: "" };
    let invalid = false;
    for (const [field] of MOVE_FIELDS) {
      const key = `move:${targetSlot}:${field}`;
      const raw = drafts[key];
      if (raw === undefined || (skipPending && editing.isPending(key))) continue;
      const problem = characterMoveFieldProblem(field, raw);
      editing.setError(key, problem);
      if (problem !== null) {
        invalid = true;
        continue;
      }
      clear.push([key, raw]);
      if (field === "minExp" || field === "minLevel") {
        changes.push({ field, value: parseCharacterMoveNumber(raw) as number });
      } else {
        changes.push({ field, value: raw });
      }
    }
    if (invalid) {
      editing.feedback(`Fix slot ${targetSlot}`);
      return;
    }
    if (clear.length === 0) {
      if (!skipPending) editing.feedback("No changes");
      return;
    }
    if (changes.every((change) => storedMove[change.field] === change.value) && !editing.isPending(`move:${targetSlot}:`)) {
      editing.clearDrafts(clear.map(([key]) => key));
      return;
    }
    editing.submit({ type: "set-character-move-fields", index: targetSlot, changes }, clear);
  };
  const applyMove = (): void => applyMoveSlot(slot, editing.drafts, false);
  const flushMoveDrafts = (drafts: CharacterDrafts): void => {
    const slots = new Set<number>();
    for (const key of Object.keys(drafts)) {
      const match = /^move:(\d+):(file|minExp|minLevel|condVar|condValue)$/.exec(key);
      if (match !== null) slots.add(Number(match[1]));
    }
    for (const targetSlot of [...slots].sort((a, b) => a - b)) applyMoveSlot(targetSlot, drafts, true);
  };
  useLayoutEffect(() => editing.registerDraftFlusher("moves", flushMoveDrafts), [editing, character]);

  const removeMove = (): void => {
    if (!configured) return;
    clearSlotDrafts();
    editing.submit({ type: "set-character-move-fields", index: slot, changes: [{ field: "file", value: "" }] });
  };

  const chooseMoveFile = async (): Promise<void> => {
    await editing.requestAsset(fieldKey("file"), { kind: "specialMoves", extensions: [".spc"], field: "the special-move file" });
  };

  const canOpenMoveFile = open !== undefined
    && /\.spc$/i.test(storedReference)
    && referencePathInProject !== null
    && (canOpen?.(referencePathInProject) ?? true);
  const openMoveFile = async (): Promise<void> => {
    if (storedReference === "") { editing.feedback("No move file"); return; }
    if (!/\.spc$/i.test(storedReference)) { editing.feedback("Enter .spc file"); return; }
    if (open === undefined || referencePathInProject === null) { editing.feedback("Opening unavailable"); return; }
    const problem = await open(referencePathInProject);
    if (problem !== null) editing.feedback(problem);
  };

  const addMove = (): void => {
    const empty = SLOTS.find((candidate) => (character.specialMoves[candidate]?.file ?? "") === "");
    if (empty === undefined) {
      editing.feedback("All slots used");
      return;
    }
    setSlot(empty);
  };

  const commands = useEditorCommands(CHARACTER_MOVE_COMMANDS, {
    slot,
    disabled: editing.disabled,
    pickerAvailable,
    configured,
    moveFile: storedReference,
    canOpenMoveFile,
    chooseMoveFile,
    applyMove,
    removeMove,
    openMoveFile,
  });

  const availability = characterMoveAvailability(current);

  return <CommandScope commands={commands} as="div" class="tkr-character-moves">
    <div class="tkr-character-move-list" role="group" aria-label="Configured special moves">
      <h3>Configured moves</h3>
      {rows.length === 0
        ? <p role="status">No configured moves</p>
        : <ul class="tkr-character-move-rows">
          {rows.map((row) => <li key={row.slot}>
            <button type="button" data-editor-commands="exclude" aria-pressed={row.slot === slot}
              aria-label={`Select special-move slot ${row.slot}`} onClick={() => setSlot(row.slot)}>
              <span class="tkr-character-move-row-title">Slot {row.slot}: {characterMoveFileName(row.move.file)}</span>
              <span class="tkr-character-move-row-summary">{row.availability.availableFromStart ? "Available from start" : "Any condition unlocks"}</span>
            </button>
            <details>
              <summary aria-label={`Unlock conditions, slot ${row.slot}`}>Unlock conditions</summary>
              <p>{row.availability.summary}</p>
            </details>
          </li>)}
        </ul>}
      <button type="button" data-editor-commands="exclude" aria-label="Add a special move" onClick={addMove}>Add a move…</button>
    </div>

    <div ref={detail} class="tkr-character-move-detail">
      <label>Special-move slot (1–200)
        <select aria-label="Special-move slot" value={String(slot)} disabled={editing.disabled} onChange={(event) => setSlot(Number(event.currentTarget.value))}>
          {SLOTS.map((number) => <option value={String(number)} key={number}>{number}</option>)}
        </select>
      </label>
      <details>
        <summary>Slot details</summary>
        <ul class="tkr-character-section-help"><li>Slot number stays</li><li>Empty slot adds</li><li>Used slot replaces</li><li>Other fields stay</li></ul>
      </details>
      <p role="status" aria-label="Special-move unlock summary">{availability.summary}</p>
      {MOVE_FIELDS.map(([field, label]) => {
        const key = fieldKey(field);
        const error = editing.error(key);
        const errorId = `tkr-character-move-error-${slot}-${field}`;
        const value = String(current[field]);
        const numeric = field === "minExp" || field === "minLevel";
        const shared = {
          "aria-label": label,
          value: editing.text(key, value),
          disabled: editing.disabled,
          "aria-invalid": error === undefined ? undefined : "true",
          "aria-describedby": error === undefined ? undefined : errorId,
          onInput: (event: TargetedInputEvent<HTMLInputElement>) => {
            const raw = event.currentTarget.value;
            editing.editText(key, raw);
            if (error !== undefined && characterMoveFieldProblem(field, raw) === null) editing.setError(key, null);
          },
          onBlur: (event: TargetedFocusEvent<HTMLInputElement>) => editing.setError(key, characterMoveFieldProblem(field, event.currentTarget.value)),
        } as const;
        if (field === "file") return <CharacterReferenceRow key={field} label={label} input={shared}
          actionsLabel="Move file actions" actions={<>
            <CommandButton command="character.chooseMoveFile" aria-label="Choose special-move file…">Choose special-move file…</CommandButton>
            <CommandButton command="character.openMoveFile" aria-label="Open special-move file">Open special-move file</CommandButton>
          </>}>
            <p role="status" aria-label="Special-move reference status">{referenceStatus}</p>
            {/* Open follows the applied file, so say which one that is while a different file is typed above it. */}
            {storedReference !== "" && editing.text(key, value).trim() !== storedReference
              && <p class="tkr-character-move-applied">Opens applied file: <code>{storedReference}</code></p>}
            {!pickerAvailable && <p>Type a reference</p>}
            {error !== undefined && <p id={errorId} class="tkr-field-error">{error}</p>}
          </CharacterReferenceRow>;
        return <div class="tkr-character-move-field" key={field}>
          {numeric
            ? <label>{label}<input {...shared} type="number" step="1" /></label>
            : <label>{label}<input {...shared} type="text" /></label>}
          {error !== undefined && <p id={errorId} class="tkr-field-error">{error}</p>}
        </div>;
      })}
      <div role="group" aria-label="Special-move slot actions">
        <CommandButton command="character.applyMove" aria-label={`Apply special-move slot ${slot}`}>Apply special-move slot {slot}</CommandButton>
        <CommandButton command="character.removeMove" aria-label={`Remove special-move slot ${slot}`}>Remove special-move slot {slot}</CommandButton>
      </div>
      {editing.error(fieldKey("minExp")) !== undefined || editing.error(fieldKey("minLevel")) !== undefined
        ? <p class="tkr-character-section-help">{CHARACTER_MOVE_NUMBER_MESSAGE}</p>
        : null}
    </div>
  </CommandScope>;
}
