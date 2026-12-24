import { useSaveState } from "./save-state.ts";
import {
  CHARACTER_AUTHORING_COMMANDS,
  CHARACTER_MOVE_FIRST_SLOT,
  classifyImageReference,
  projectLayoutForDocumentPath,
  reservedFolder,
  createEditTracker,
  spritePicturePreview,
  referencePath,
  spriteTileBitmapPreviewFromAssets,
  spriteTileFrameFromReference,
  type AssetKind,
  type CharacterSection,
  type PendingEdits,
  type PickOutcome,
  type SpriteCommand,
  type SpritePreviewFrame,
} from "@tk-reawakened/editor-model";
import type { Capabilities, DocumentEdited, FileSystemService } from "@tk-reawakened/platform-services";
import { Fragment, type ComponentChildren, type JSX } from "preact";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AssetRefreshContext } from "./asset-refresh.ts";
import { CharacterEquipmentSection } from "./character-equipment-section.tsx";
import type { CharacterEditing } from "./character-editing.ts";
import { CharacterMovesSection } from "./character-moves-section.tsx";
import { CharacterReferenceRow } from "./character-reference-row.tsx";
import { CharacterProgressionPreview } from "./character-progression-preview.tsx";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import type { SpriteViewDocument } from "./sprite-view.tsx";
import { useDocumentSnapshot } from "./use-document.ts";
import { IntegerField } from "./integer-field.tsx";

const VARIABLES = [
  ["Experience", 0], ["Defence (DP)", 1], ["Fighting power (FP)", 2], ["Health (HP)", 3],
  ["Maximum health (max HP)", 4], ["Character name", 5], ["Special-move power (SMP)", 6],
  ["Maximum special-move power (max SMP)", 7], ["Level", 8],
] as const;
const STATS = [
  ["experience", "Experience"], ["hp", "Health (HP)"], ["maxHp", "Maximum health (max HP)"],
  ["dp", "Defence (DP)"], ["fp", "Fighting power (FP)"], ["smp", "Special-move power (SMP)"],
  ["maxSmp", "Maximum special-move power (max SMP)"], ["level", "Level"],
] as const;
const INCREASES = [[0, "HP"], [1, "DP"], [2, "FP"], [3, "SMP"]] as const;
const INT32_MIN = -2_147_483_648;
const INT32_MAX = 2_147_483_647;
const INT16_MIN = -32_768;
const INT16_MAX = 32_767;
const INT8_MIN = -128;
const INT8_MAX = 127;
let viewsMade = 0;
/** The Overview's starting-stat tables (connected-editor mockup): values with a maximum, then single starting values. */
const STAT_TABLES: readonly { readonly title: string; readonly paired: boolean; readonly rows: readonly (readonly [string, string, readonly (typeof STATS)[number][0][]])[] }[] = [
  { title: "Vitality", paired: true, rows: [["Health", "HP", ["hp", "maxHp"]], ["Special-move power", "SMP", ["smp", "maxSmp"]]] },
  { title: "Combat & level", paired: false, rows: [["Fighting power", "FP", ["fp"]], ["Defence", "DP", ["dp"]], ["Level", "", ["level"]], ["Experience", "XP", ["experience"]]] },
];

export interface CharacterAuthoringViewProps {
  readonly doc: SpriteViewDocument;
  readonly fs: Pick<FileSystemService, "readProject">;
  readonly capabilities: Capabilities;
  readonly onEdited: (event: DocumentEdited) => void;
  readonly pickAsset?: (request: { readonly kind: AssetKind; readonly extensions: readonly string[]; readonly field: string }) => Promise<PickOutcome>;
  /** Open a linked project file in its editor, remembering the way back; resolves with a message when it could not. */
  readonly open?: (path: string) => Promise<string | null>;
  /** Whether this host can open a project path; absent means the registered document kind decides. */
  readonly canOpen?: (path: string) => boolean;
  /** Track submitted edit acknowledgements so host save, close and revert can settle this view's work (#2613). */
  readonly pendingEdits?: PendingEdits;
  /** Set by the character workspace: show only the active section's groups, as tab panels. Absent: show every group. */
  readonly sections?: CharacterPanels;
}

/** How the workspace's section tabs name the panels this view renders. */
export interface CharacterPanels {
  readonly active: CharacterSection;
  readonly panelId: (section: CharacterSection) => string;
  readonly tabId: (section: CharacterSection) => string;
  readonly show: (section: CharacterSection) => void;
}

type TextField = "name" | "profilePicture" | "specialMoveCategory" | "levelUpProgram";
type Command = SpriteCommand;
type CommandInput = Command;
type Cleanup = readonly (readonly [string, string])[];
type Drafts = Readonly<Record<string, string>>;
type AssetPickRequest = { readonly kind: AssetKind; readonly extensions: readonly string[]; readonly field: string };
type PendingDraft = { readonly generation: number; readonly count: number };


const PROFILE_EMPTY = "No profile picture";

function paintFrame(canvas: HTMLCanvasElement | null, frame: SpritePreviewFrame | null): void {
  if (canvas === null || frame === null) return;
  canvas.width = frame.width;
  canvas.height = frame.height;
  const context = canvas.getContext("2d");
  if (context !== null) context.putImageData(new ImageData(new Uint8ClampedArray(frame.rgba), frame.width, frame.height), 0, 0);
}

export function ProfilePicturePreview({
  reference, fs, projectId, documentPath, compact = false,
}: {
  readonly reference: string;
  readonly fs: Pick<FileSystemService, "readProject">;
  readonly projectId: string;
  readonly documentPath: string;
  /** A small thumbnail with no status text, for the workspace header; shows nothing until a picture loads. */
  readonly compact?: boolean;
}) {
  const assetRevision = useContext(AssetRefreshContext);
  const [frame, setFrame] = useState<SpritePreviewFrame | null>(null);
  const [message, setMessage] = useState(PROFILE_EMPTY);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let active = true;
    setFrame(null);
    if (reference.trim() === "") {
      setMessage(PROFILE_EMPTY);
      return () => { active = false; };
    }
    setMessage("Loading the preview…");
    const value = reference.trim();
    const kind = classifyImageReference(value);
    const layout = projectLayoutForDocumentPath(documentPath);
    // The first project path that could not be read, so a missing file is reported as missing, not as unpreviewable.
    let missing: string | null = null;
    const load = async (path: string): Promise<Uint8Array | null> => {
      const rooted = path.startsWith("Tiles/") ? `${reservedFolder(layout, "tiles")}/${path.slice(6)}` : path;
      const result = await fs.readProject(projectId, rooted);
      if (!result.ok) missing ??= rooted;
      return result.ok ? result.value : null;
    };
    // Every non-empty reference that is not a tile is a picture path (docs/spec/formats/character.md field 14).
    const readFrame = async (): Promise<SpritePreviewFrame | null> => {
      if (kind.kind === "picture") {
        const path = referencePath(layout, "bitmaps", kind.path);
        const bytes = await load(path);
        return bytes === null ? null : spritePicturePreview(bytes, path);
      }
      if (kind.kind === "tile" || kind.kind === "singleTile" || value.toLowerCase().endsWith(".tan")) {
        return spriteTileFrameFromReference(value, load);
      }
      if (kind.kind === "tileBitmap") {
        const path = referencePath(layout, "bitmaps", kind.path);
        const bytes = await load(path);
        return bytes === null ? null : spriteTileBitmapPreviewFromAssets(bytes, path, load);
      }
      return null;
    };
    void readFrame().then((preview) => {
      if (!active) return;
      setFrame(preview);
      setMessage(preview !== null ? `${preview.width} × ${preview.height} profile picture preview.`
        : missing !== null ? `Not found in the project: ${missing}.`
          : "Preview unavailable: the file could not be shown as a picture.");
    }).catch((error: unknown) => {
      if (active) setMessage(`Preview unavailable: ${error instanceof Error ? error.message : "project file could not be read"}`);
    });
    return () => { active = false; };
  }, [reference, fs, projectId, documentPath, assetRevision]);
  useEffect(() => paintFrame(canvas.current, frame), [frame]);
  if (compact) return frame === null ? null : <canvas ref={canvas} class="tkr-definition-portrait" role="img" aria-label="Profile picture" />;
  return <div class="tkr-character-picture-preview">
    {frame === null ? <p role="status">{message}</p> : <canvas ref={canvas} role="img" aria-label={`Profile picture: ${message}`} />}
    {frame !== null && <p role="status">{message}</p>}
  </div>;
}

function integerValue(raw: string, minimum: number, maximum: number): number | null {
  if (raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum ? value : null;
}

/** T-50/T-51/T-53/T-54 fields from `docs/spec/formats/character.md#layout`; shared graphics stay in SpriteView. */
export function CharacterAuthoringView({ doc, fs, capabilities: _capabilities, onEdited, pickAsset, open, canOpen, pendingEdits, sections }: CharacterAuthoringViewProps) {
  const saveState = useSaveState();
  const snapshot = useDocumentSnapshot(doc);
  const character = snapshot.character;
  const [feedback, setFeedback] = useState("");
  const layout = projectLayoutForDocumentPath(doc.identity.path);
  const levelUpProgram = (character?.levelUpProgram ?? "").trim();
  const levelUpProgramPath = levelUpProgram === "" ? "" : referencePath(layout, "programs", levelUpProgram);
  const canOpenLevelUpProgram = open !== undefined
    && /\.prg$/i.test(levelUpProgram)
    && (canOpen?.(levelUpProgramPath) ?? true);
  const openLevelUpProgram = async (): Promise<void> => {
    if (levelUpProgram === "") { setFeedback("No level-up program"); return; }
    if (!/\.prg$/i.test(levelUpProgram)) { setFeedback("Enter .prg file"); return; }
    if (open === undefined) { setFeedback("Opening unavailable"); return; }
    const problem = await open(levelUpProgramPath);
    if (problem !== null) setFeedback(problem);
  };
  const [drafts, setDrafts] = useState<Drafts>({});
  const draftsRef = useRef<Drafts>(drafts);
  const publishDrafts = (next: Drafts): void => { draftsRef.current = next; setDrafts(next); };
  // Field-level number errors, keyed like drafts. An invalid value is never submitted; its text stays for correction.
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const errorsRef = useRef(errors);
  const [locked, setLocked] = useState(false);
  const [moveSlot, setMoveSlot] = useState(CHARACTER_MOVE_FIRST_SLOT);
  const [moveRecovery, setMoveRecovery] = useState(0);
  // `useId` would repeat across separately rendered views (see settings-view.tsx), so take a prefix once.
  const [ids] = useState(() => {
    viewsMade += 1;
    return `tkr-character-${viewsMade}`;
  });
  const [pendingCount, setPendingCount] = useState(0);
  // Hand each accepted command directly to the shared document; no later edit waits in this page for an earlier acknowledgement.
  const submitted = useRef(createEditTracker());
  const draftVersions = useRef(new Map<string, number>());
  const mutationGeneration = useRef(0);
  const observedSnapshot = useRef(snapshot);
  const pendingDraftKeys = useRef(new Map<string, PendingDraft>());
  const draftFlushers = useRef(new Map<string, (drafts: Drafts) => void>());
  const registerDraftFlusher = useRef<CharacterEditing["registerDraftFlusher"] | null>(null);
  const flushDrafts = useRef<() => void>(() => {});
  if (registerDraftFlusher.current === null) {
    registerDraftFlusher.current = (key, flush) => {
      draftFlushers.current.set(key, flush);
      return () => { if (draftFlushers.current.get(key) === flush) draftFlushers.current.delete(key); };
    };
  }
  const disabled = locked || snapshot.readOnly !== null || snapshot.conflict !== null || snapshot.saving;
  const projectId = doc.identity.projectId;
  const isDraftPending = (key: string): boolean => {
    const pending = pendingDraftKeys.current.get(key);
    return pending?.generation === mutationGeneration.current && pending.count > 0;
  };

  useLayoutEffect(() => pendingEdits?.register({
    busy: () => submitted.current.busy(),
    holdsDraft: () => Object.keys(draftsRef.current).length > 0,
    lock: setLocked,
    refusal: (reason) => {
      if (reason === undefined || reason === "revert" || reason === "query" || reason === "autosave") return null;
      const keys = Object.keys(draftsRef.current);
      if (keys.length === 0) return null;
      for (const key of keys) {
        const error = errorsRef.current[key];
        if (error !== undefined) return error;
      }
      return "a character field still holds text that could not be applied; correct it or discard it";
    },
    idle: async (reason) => {
      if (reason === "revert") {
        mutationGeneration.current += 1;
        pendingDraftKeys.current.clear();
        draftVersions.current.clear();
        errorsRef.current = {};
        publishDrafts({});
        setErrors({});
        setFeedback("");
      } else if (reason === "explicit") {
        flushDrafts.current();
      }
      await submitted.current.idle(reason);
    },
  }), [pendingEdits]);

  useEffect(() => {
    observedSnapshot.current = doc.getSnapshot();
    return doc.subscribe(() => {
      const previous = observedSnapshot.current;
      const next = doc.getSnapshot();
      observedSnapshot.current = next;
      if (previous.conflict !== null && next.conflict === null && !next.dirty && next.edits.length === 0) {
        mutationGeneration.current += 1;
        pendingDraftKeys.current.clear();
        draftVersions.current.clear();
        publishDrafts({});
        errorsRef.current = {};
        setErrors({});
        setFeedback("Character fields were reloaded from disk.");
      }
    });
  }, [doc]);

  const submit = (command: CommandInput, clear: Cleanup = []): void => {
    const generation = mutationGeneration.current;
    const finishSubmission = submitted.current.begin();
    for (const [key] of clear) {
      const pending = pendingDraftKeys.current.get(key);
      pendingDraftKeys.current.set(key, {
        generation,
        count: pending?.generation === generation ? pending.count + 1 : 1,
      });
    }
    setPendingCount((count) => count + 1);
    const apply = async (): Promise<void> => {
      try {
        if (generation !== mutationGeneration.current) return;
        if (doc.getSnapshot().conflict !== null) {
          setFeedback("Resolve the external-change conflict before applying character edits.");
          return;
        }
        // Submit at acceptance so the shared document owns this command if this view closes before its result arrives.
        const result = await doc.apply(command);
        if (generation !== mutationGeneration.current) return;
        if (!result.ok) {
          setFeedback(result.rejection.message);
          return;
        }
        setFeedback(saveState.note("Character change recorded. Save the document to keep it.") ?? "");
        onEdited({ document: doc.identity.key, editId: result.editId, label: "Edit character" });
        if (clear.length > 0) {
          const next = { ...draftsRef.current };
          for (const [key, submitted] of clear) if (next[key] === submitted) delete next[key];
          publishDrafts(next);
        }
      } catch (error) {
        if (generation === mutationGeneration.current) setFeedback(error instanceof Error ? error.message : "The character change could not be applied.");
      } finally {
        for (const [key] of clear) {
          const pending = pendingDraftKeys.current.get(key);
          if (pending?.generation !== generation) continue;
          if (pending.count <= 1) pendingDraftKeys.current.delete(key);
          else pendingDraftKeys.current.set(key, { generation, count: pending.count - 1 });
        }
        setPendingCount((count) => Math.max(0, count - 1));
        finishSubmission();
      }
    };
    void apply();
  };

  if (character === null) return <section class="tkr-character-authoring" aria-label="Character authoring"><p>This document has no character-only fields.</p></section>;

  const text = (key: string, value: string): string => drafts[key] ?? value;
  const editText = (key: string, value: string): void => {
    draftVersions.current.set(key, (draftVersions.current.get(key) ?? 0) + 1);
    publishDrafts({ ...draftsRef.current, [key]: value });
  };
  const clearDrafts = (keys: readonly string[]): void => publishDrafts(keys.reduce(without, draftsRef.current));
  const requestAsset = async (key: string, request: AssetPickRequest): Promise<string | null> => {
    if (pickAsset === undefined) return null;
    const version = draftVersions.current.get(key) ?? 0;
    const generation = mutationGeneration.current;
    try {
      const outcome = await pickAsset(request);
      if (!outcome.chosen) return null;
      if (generation !== mutationGeneration.current) return null;
      if ((draftVersions.current.get(key) ?? 0) !== version) {
        setFeedback("A newer reference edit was kept; the picker selection was not applied.");
        return null;
      }
      editText(key, outcome.reference);
      return outcome.reference;
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "The asset picker could not complete.");
      return null;
    }
  };
  const applyTextValue = (field: TextField, key: string, value: string): void => {
    if (value.includes("\0")) { setFeedback("This text field cannot contain NUL."); return; }
    if (value === character[field] && !isDraftPending(key)) { publishDrafts(without(draftsRef.current, key)); return; }
    submit({ type: "set-character-text", field, value }, [[key, value]]);
  };
  const commitText = (field: TextField, key: string, value: string): void => {
    if (draftsRef.current[key] !== value) return;
    applyTextValue(field, key, value);
  };
  const pickProfileReference = async (kind: "bitmaps" | "tiles"): Promise<void> => {
    const reference = await requestAsset("profilePicture", {
      kind, extensions: kind === "bitmaps" ? [".bmp", ".png", ".jpg", ".gif", ".tbm"] : [".tan", ".gph"],
      field: kind === "bitmaps" ? "the character's profile picture" : "the character's profile tile",
    });
    if (reference !== null) applyTextValue("profilePicture", "profilePicture", reference);
  };
  const pickLevelUpProgram = async (): Promise<void> => {
    const reference = await requestAsset("levelUpProgram", {
      kind: "programs", extensions: [".prg"], field: "the level-up program",
    });
    if (reference !== null) applyTextValue("levelUpProgram", "levelUpProgram", reference);
  };
  const applyVariableValue = (index: number, key: string, value: string): void => {
    if (value.includes("\0")) { setFeedback("Script variable names cannot contain NUL."); return; }
    if (value === (character.variableNames[index] ?? "") && !isDraftPending(key)) {
      publishDrafts(without(draftsRef.current, key));
      return;
    }
    submit({ type: "set-character-variable", index, value }, [[key, value]]);
  };
  const rangeMessage = (minimum: number, maximum: number): string => `Enter a whole number from ${minimum} to ${maximum}.`;
  const setError = (key: string, message: string | null): void => {
    const current = errorsRef.current;
    const next = message === null ? key in current ? without(current, key) : current
      : current[key] === message ? current : { ...current, [key]: message };
    if (next === current) return;
    errorsRef.current = next;
    setErrors(next);
  };
  const commitInteger = (raw: string, minimum: number, maximum: number, current: number, command: (value: number) => Command, key: string): void => {
    const value = integerValue(raw, minimum, maximum);
    if (value === null) {
      setError(key, rangeMessage(minimum, maximum));
      setFeedback(rangeMessage(minimum, maximum));
      return;
    }
    setError(key, null);
    if (value === current && !isDraftPending(key)) {
      publishDrafts(without(draftsRef.current, key));
      return;
    }
    submit(command(value), [[key, raw]]);
  };
  const flushCharacterDrafts = (): void => {
    const currentDrafts = draftsRef.current;
    for (const [key, raw] of Object.entries(currentDrafts)) {
      if (isDraftPending(key)) continue;
      if (key === "name" || key === "profilePicture" || key === "specialMoveCategory" || key === "levelUpProgram") {
        applyTextValue(key, key, raw);
      } else if (key === "movesEnabled") {
        commitInteger(raw, 0, 1, character.hasSpecialMoves, (value) => ({ type: "set-character-moves-enabled", value }), key);
      } else if (key.startsWith("variable:")) {
        const index = Number(key.slice("variable:".length));
        if (VARIABLES.some(([, candidate]) => candidate === index)) applyVariableValue(index, key, raw);
      } else if (key.startsWith("stat:")) {
        const field = STATS.find(([candidate]) => candidate === key.slice("stat:".length))?.[0];
        if (field !== undefined) {
          const minimum = field === "experience" || field === "level" || field === "maxHp" || field === "maxSmp" ? 0 : INT32_MIN;
          commitInteger(raw, minimum, INT32_MAX, character.stats[field], (value) => ({ type: "set-character-stat", field, value }), key);
        }
      } else if (key === "growth:firstLevelExp") {
        commitInteger(raw, 0, snapshot.minor === 3 ? INT8_MAX : INT32_MAX, character.firstLevelExp, (value) => ({ type: "set-character-growth", field: "firstLevelExp", value }), key);
      } else if (key === "growth:experienceIncrease") {
        commitInteger(raw, 0, INT16_MAX, character.experienceIncrease, (value) => ({ type: "set-character-growth", field: "experienceIncrease", value }), key);
      } else if (key === "growth:maxLevel") {
        commitInteger(raw, 0, INT32_MAX, character.maxLevel, (value) => ({ type: "set-character-growth", field: "maxLevel", value }), key);
      } else if (key === "growth:levelUpType") {
        commitInteger(raw, 0, 1, character.levelUpType, (value) => ({ type: "set-character-growth", field: "levelUpType", value }), key);
      } else if (key.startsWith("increase:")) {
        const index = Number(key.slice("increase:".length));
        if (INCREASES.some(([candidate]) => candidate === index)) {
          commitInteger(raw, 0, INT16_MAX, character.levelIncreases[index] ?? 0, (value) => ({ type: "set-character-increase", index, value }), key);
        }
      }
    }
    for (const flush of draftFlushers.current.values()) flush(currentDrafts);
  };
  flushDrafts.current = flushCharacterDrafts;
  const commitDiscrete = (key: string, value: number, command: Command): void => {
    const encoded = String(value);
    editText(key, encoded);
    submit(command, [[key, encoded]]);
  };
  const editing: CharacterEditing = {
    drafts,
    disabled,
    text,
    editText,
    clearDrafts,
    error: (key) => errors[key],
    setError,
    isPending: isDraftPending,
    registerDraftFlusher: registerDraftFlusher.current!,
    submit,
    commitDiscrete,
    requestAsset,
    feedback: setFeedback,
  };
  // A move field that cannot be stored stops a save, but its slot or section may not be the one on screen.
  const invalidMoveSlots = Object.keys(errors).flatMap((key) => {
    const match = /^move:(\d+):/.exec(key);
    return match === null || drafts[key] === undefined ? [] : [Number(match[1])];
  });
  const movesShown = sections === undefined || sections.active === "moves";
  const hiddenMoveProblem = movesShown && invalidMoveSlots.includes(moveSlot) ? null : invalidMoveSlots[0] ?? null;
  const authoringCommands = useEditorCommands(CHARACTER_AUTHORING_COMMANDS, {
    disabled,
    pickerAvailable: pickAsset !== undefined,
    levelUpProgram,
    canOpenLevelUpProgram,
    chooseProfileBitmap: () => pickProfileReference("bitmaps"),
    chooseProfileTile: () => pickProfileReference("tiles"),
    chooseLevelUpProgram: pickLevelUpProgram,
    openLevelUpProgram,
    hiddenMoveProblem,
    showMoveProblem: () => {
      if (hiddenMoveProblem === null) return;
      sections?.show("moves");
      setMoveSlot(hiddenMoveProblem);
      setMoveRecovery((count) => count + 1);
    },
  });
  const textInput = (label: string, key: string, value: string, field: TextField): JSX.Element => (
    <label>{label}<input aria-label={label} value={text(key, value)} disabled={disabled} onInput={(event) => editText(key, event.currentTarget.value)} onBlur={(event) => commitText(field, key, event.currentTarget.value)} /></label>
  );
  const numericInput = (label: string, key: string, value: number, minimum: number, maximum: number, command: (value: number) => Command, compact = false): JSX.Element => {
    const error = errors[key];
    const errorId = `${ids}-error-${key.replace(/[^a-zA-Z0-9]/g, "-")}`;
    const Wrapper = compact ? "div" : Fragment;
    return <Wrapper key={key} {...(compact ? { class: "tkr-character-stat-cell" } : {})}>
      <IntegerField label={label} hideLabel={compact} value={text(key, String(value))} minimum={minimum} maximum={maximum} disabled={disabled} error={error} errorId={errorId}
        onInput={(raw) => {
          editText(key, raw);
          if (error !== undefined && integerValue(raw, minimum, maximum) !== null) setError(key, null);
        }}
        onCommit={(raw) => commitInteger(raw, minimum, maximum, value, command, key)} />
    </Wrapper>;
  };

  // In the workspace each group is a tab panel that stays mounted while hidden, so drafts and the selected move slot
  // survive a section change (docs/design/definition-authoring-workspace.md). Standalone, every group shows at once.
  const panel = (name: CharacterSection, children: ComponentChildren): ComponentChildren => sections === undefined
    ? children
    : <div class="tkr-definition-panel" role="tabpanel" id={sections.panelId(name)} aria-labelledby={sections.tabId(name)} hidden={sections.active !== name}>{children}</div>;

  return <CommandScope commands={authoringCommands} as="section" class={sections === undefined ? "tkr-character-authoring" : "tkr-character-authoring tkr-character-authoring-sectioned"} aria-label="Character authoring">
    {sections === undefined && <h2>Character</h2>}
    {hiddenMoveProblem !== null && <p class="tkr-character-move-problem" role="alert">
      <CommandButton command="character.showMoveProblem">Fix move slot {hiddenMoveProblem}</CommandButton>
    </p>}
    {panel("overview", <>
    {/* Identity: the portrait beside the name and its reference, as in the connected-editor mockup. */}
    <fieldset class="tkr-character-identity" disabled={disabled}>
      <legend>Identity</legend>
      <div class="tkr-character-identity-grid">
        <div class="tkr-character-profile-frame">
          <ProfilePicturePreview reference={text("profilePicture", character.profilePicture)} fs={fs} projectId={projectId} documentPath={doc.identity.path} />
        </div>
        <div class="tkr-character-identity-fields">
          {textInput("Character name", "name", character.name, "name")}
          <CharacterReferenceRow label="Profile picture" actionsLabel="Profile picture actions" input={{
            "aria-label": "Profile picture reference",
            value: text("profilePicture", character.profilePicture),
            disabled,
            onInput: (event) => editText("profilePicture", event.currentTarget.value),
            onBlur: (event) => commitText("profilePicture", "profilePicture", event.currentTarget.value),
          }} actions={<>
            <CommandButton command="character.chooseProfileBitmap" aria-label="Choose profile bitmap…">Choose profile bitmap…</CommandButton>
            <CommandButton command="character.chooseProfileTile" aria-label="Choose profile tile…">Choose profile tile…</CommandButton>
          </>}>
            {pickAsset === undefined && <p class="tkr-character-section-help">Type a reference</p>}
          </CharacterReferenceRow>
        </div>
      </div>
    </fieldset>

    {/* Starting stats as two compact tables: values with a maximum, then single starting values. */}
    <fieldset class="tkr-character-stats" disabled={disabled}>
      <legend>Starting stats</legend>
      <div class="tkr-character-stat-columns">
        {STAT_TABLES.map((table) => <div key={table.title} role="group" aria-label={table.title} class={`tkr-character-stat-table${table.paired ? "" : " tkr-character-stat-table-single"}`}>
          <div class="tkr-character-stat-heading" aria-hidden="true">
            <span>{table.title}</span>{table.paired ? <><span>Current</span><span>Maximum</span></> : <span>Starting</span>}
          </div>
          {table.rows.map(([name, abbreviation, fields]) => <div key={name} class="tkr-character-stat-row">
            <span class="tkr-character-stat-name" aria-hidden="true">{name}{abbreviation !== "" && <abbr>{abbreviation}</abbr>}</span>
            {fields.map((field) => {
              const label = STATS.find(([candidate]) => candidate === field)![1];
              const minimum = field === "experience" || field === "level" || field === "maxHp" || field === "maxSmp" ? 0 : INT32_MIN;
              return numericInput(label, `stat:${field}`, character.stats[field], minimum, INT32_MAX, (value) => ({ type: "set-character-stat", field, value }), true);
            })}
          </div>)}
        </div>)}
      </div>
      {sections !== undefined && <CommandButton command="character.showAdvanced" class="tkr-character-bindings-link">Script bindings</CommandButton>}
    </fieldset>
    </>)}

    {panel("advanced", <fieldset disabled={disabled}>
      <legend>Script bindings</legend>
      <details>
      <summary>Binding details</summary>
      <p class="tkr-character-section-help">The script variables that hold this character's values while the game runs. Renaming the character does not change them.</p>
      </details>
      {VARIABLES.map(([label, index]) => {
        const key = `variable:${index}`;
        const value = character.variableNames[index] ?? "";
        return <label key={index}>{`${label} variable`}<input aria-label={`${label} variable`} value={text(key, value)} onInput={(event) => editText(key, event.currentTarget.value)} onBlur={(event) => {
          const next = event.currentTarget.value;
          if (draftsRef.current[key] !== next) return;
          applyVariableValue(index, key, next);
        }} /></label>;
      })}
    </fieldset>)}

    {panel("moves", <fieldset disabled={disabled}>
      <legend>Special moves</legend>
      {textInput("Special-move category", "specialMoveCategory", character.specialMoveCategory, "specialMoveCategory")}
      <label>Character has special moves
        <select aria-label="Character has special moves" value={text("movesEnabled", String(character.hasSpecialMoves))} onChange={(event) => {
          const value = Number(event.currentTarget.value);
          const current = Number(text("movesEnabled", String(character.hasSpecialMoves)));
          if (value !== current) commitDiscrete("movesEnabled", value, { type: "set-character-moves-enabled", value });
        }}>
          <option value="0">Yes</option><option value="1">No</option>
        </select>
      </label>
      {character.hasSpecialMoves !== 0 && <p role="status" class="tkr-character-section-help"><span>Moves disabled</span>{" · "}<span>Slots stay editable</span></p>}
      <CharacterMovesSection slot={moveSlot} setSlot={setMoveSlot} recovery={moveRecovery} character={character} editing={editing} pickerAvailable={pickAsset !== undefined}
        fs={fs} projectId={projectId} documentPath={doc.identity.path}
        {...(open === undefined ? {} : { open })}
        {...(canOpen === undefined ? {} : { canOpen })} />
    </fieldset>)}

    {panel("equipment", <fieldset disabled={disabled}>
      <legend>Equipment slots</legend>
      <CharacterEquipmentSection character={character} editing={editing} />
    </fieldset>)}

    {panel("progression", <fieldset disabled={disabled}>
      <legend>Level progression</legend>
      {numericInput("Experience for first level-up", "growth:firstLevelExp", character.firstLevelExp, 0, snapshot.minor === 3 ? INT8_MAX : INT32_MAX, (value) => ({ type: "set-character-growth", field: "firstLevelExp", value }))}
      {numericInput("Experience increase per level", "growth:experienceIncrease", character.experienceIncrease, 0, INT16_MAX, (value) => ({ type: "set-character-growth", field: "experienceIncrease", value }))}
      {numericInput("Maximum level (0 disables progression)", "growth:maxLevel", character.maxLevel, 0, INT32_MAX, (value) => ({ type: "set-character-growth", field: "maxLevel", value }))}
      {INCREASES.map(([index, label]) => numericInput(`${label} increase per level`, `increase:${index}`, character.levelIncreases[index] ?? 0, 0, INT16_MAX, (value) => ({ type: "set-character-increase", index, value })))}
      {textInput("Level-up program", "levelUpProgram", character.levelUpProgram, "levelUpProgram")}
      <CommandButton command="character.chooseLevelUpProgram" aria-label="Choose level-up program">Choose level-up program…</CommandButton>
      <CommandButton command="character.openLevelUpProgram" aria-label="Open level-up program">Open level-up program</CommandButton>
      {pickAsset === undefined && <p>Type a reference</p>}
      <label>Level-up type
        <select aria-label="Level-up type" value={text("growth:levelUpType", String(character.levelUpType))} onChange={(event) => {
          const value = Number(event.currentTarget.value);
          const current = Number(text("growth:levelUpType", String(character.levelUpType)));
          if (value !== current) commitDiscrete("growth:levelUpType", value, { type: "set-character-growth", field: "levelUpType", value });
        }}>
          <option value="0">Percent increase</option><option value="1">Fixed-point increase</option>
        </select>
      </label>
      <p class="tkr-character-section-help">The first level-up needs the starting experience shown above. Each later threshold adds this increase: a percentage of the previous requirement in percentage mode, or that many points in fixed-point mode. Stat increases use the same mode and are added to the maximum values.</p>
      <CharacterProgressionPreview character={character} />
    </fieldset>)}

    <p role="status" aria-live="polite" aria-label="Character edit status">{feedback || (pendingCount > 0 ? "Applying character changes…" : "")}</p>
  </CommandScope>;
}


function without(drafts: Drafts, key: string): Drafts {
  if (!(key in drafts)) return drafts;
  const next = { ...drafts };
  delete next[key];
  return next;
}
