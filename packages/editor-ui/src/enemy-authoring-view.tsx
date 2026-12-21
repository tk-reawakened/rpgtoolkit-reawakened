import {
  ENEMY_AI_LEVELS,
  ENEMY_LIST_FIELDS,
  ENEMY_LIST_LABELS,
  ENEMY_LIST_NOTES,
  ENEMY_REFERENCE_FOLDERS,
  createEditTracker,
  enemyAiLevelBehaviour,
  enemyAiLevelCommandId,
  enemyAiLevelLabel,
  enemyCanRunLabel,
  enemyNumberRange,
  projectLayoutForDocumentPath,
  referencePath,
  type AssetKind,
  type EnemyListField,
  type EnemyReferenceTarget,
  type EnemySection,
  type PendingEdits,
  type PickOutcome,
  type SpriteCommand,
} from '@tk-reawakened/editor-model';
import type { Capabilities, DocumentEdited, FileSystemService } from '@tk-reawakened/platform-services';
import type { ComponentChildren, JSX } from 'preact';
import { Fragment } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { CommandButton } from './command-scope.tsx';
import type { SpriteViewDocument } from './sprite-view.tsx';
import { useDocumentSnapshot } from './use-document.ts';

/**
 * The enemy editor's four authoring sections (story 29.8, #1734;
 * docs/design/definition-authoring-workspace.md#enemy-sections-story-298-1734). Overview, Moves, Tactics and Rewards
 * are views of the one `.ene` document; Appearance stays the shared SpriteView, which shows the enemy's battle and
 * custom stances only. Every button dispatches a registered command (ADR 0038); typing a field is an edit.
 */

export interface EnemyAuthoringHandlers {
  choose(target: EnemyReferenceTarget): void;
  openReference(target: EnemyReferenceTarget): void;
  addEntry(list: EnemyListField): void;
  removeEntry(list: EnemyListField): void;
  setAiLevel(level: number): void;
  toggleCustomAi(): void;
  toggleCanRun(): void;
}

export interface EnemyPanels {
  readonly active: EnemySection;
  readonly panelId: (section: EnemySection) => string;
  readonly tabId: (section: EnemySection) => string;
}

export interface EnemyAuthoringViewProps {
  readonly doc: SpriteViewDocument;
  readonly fs: Pick<FileSystemService, 'readProject'>;
  readonly capabilities: Capabilities;
  readonly onEdited: (event: DocumentEdited) => void;
  readonly pickAsset?: (request: { readonly kind: AssetKind; readonly extensions: readonly string[]; readonly field: string }) => Promise<PickOutcome>;
  readonly open?: (path: string) => Promise<string | null>;
  readonly pendingEdits?: PendingEdits;
  readonly sections: EnemyPanels;
  readonly handlers: { current: EnemyAuthoringHandlers | null };
  readonly onReferenceFocus: (target: EnemyReferenceTarget | null) => void;
}

type Drafts = Readonly<Record<string, string>>;
type Cleanup = readonly (readonly [string, string])[];
type PendingDraft = { readonly generation: number; readonly count: number };

let viewsMade = 0;

const REFERENCE_LABELS: Readonly<Record<'aiProgram' | 'defeatProgram' | 'runAwayProgram', string>> = {
  aiProgram: 'AI program',
  defeatProgram: 'Defeat program',
  runAwayProgram: 'Run-away program',
};

const REFERENCE_EXTENSIONS: Readonly<Record<EnemyReferenceTarget['field'], readonly string[]>> = {
  aiProgram: ['.prg'],
  defeatProgram: ['.prg'],
  runAwayProgram: ['.prg'],
  specialMoves: ['.spc'],
  weaknesses: ['.spc'],
  strengths: ['.spc'],
};

const AI_COMMAND: Readonly<Record<number, string>> = Object.fromEntries(
  ENEMY_AI_LEVELS.map((level) => [level.value, enemyAiLevelCommandId(level.value)]),
);

const LIST_SINGULAR: Readonly<Record<EnemyListField, string>> = {
  specialMoves: 'Special move',
  weaknesses: 'Weakness',
  strengths: 'Strength',
};

const LIST_COMMAND_PART: Readonly<Record<EnemyListField, string>> = {
  specialMoves: 'SpecialMoves',
  weaknesses: 'Weaknesses',
  strengths: 'Strengths',
};

function panelProps(sections: EnemyPanels, section: EnemySection): JSX.IntrinsicElements['div'] {
  return {
    class: 'tkr-definition-panel',
    role: 'tabpanel',
    id: sections.panelId(section),
    'aria-labelledby': sections.tabId(section),
    hidden: sections.active !== section,
  };
}

function without(drafts: Drafts, key: string): Drafts {
  const { [key]: _removed, ...rest } = drafts;
  return rest;
}

function integerValue(raw: string, minimum: number, maximum: number): number | null {
  if (raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum ? value : null;
}

export function EnemyAuthoringView({ doc, fs: _fs, capabilities: _capabilities, onEdited, pickAsset, open,
  pendingEdits, sections, handlers, onReferenceFocus }: EnemyAuthoringViewProps) {
  const snapshot = useDocumentSnapshot(doc);
  const enemy = snapshot.enemy;
  const [drafts, setDrafts] = useState<Drafts>({});
  const [feedback, setFeedback] = useState('');
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [ids] = useState(() => {
    viewsMade += 1;
    return `tkr-enemy-${viewsMade}`;
  });
  const [pendingCount, setPendingCount] = useState(0);
  const submitted = useRef(createEditTracker());
  const draftVersions = useRef(new Map<string, number>());
  const mutationGeneration = useRef(0);
  const observedSnapshot = useRef(snapshot);
  const pendingDraftKeys = useRef(new Map<string, PendingDraft>());
  const activeTarget = useRef<EnemyReferenceTarget | null>(null);
  const disabled = snapshot.readOnly !== null || snapshot.conflict !== null || snapshot.saving;
  const layout = projectLayoutForDocumentPath(doc.identity.path);

  const isDraftPending = (key: string): boolean => {
    const pending = pendingDraftKeys.current.get(key);
    return pending?.generation === mutationGeneration.current && pending.count > 0;
  };

  useLayoutEffect(() => { pendingEdits?.register(submitted.current); }, [pendingEdits]);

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
        setDrafts({});
        setErrors({});
        setFeedback('Enemy fields were reloaded from disk.');
      }
    });
  }, [doc]);

  const submit = (command: SpriteCommand, clear: Cleanup = [], purgePrefix: string | null = null): void => {
    const generation = mutationGeneration.current;
    const finishSubmission = submitted.current.begin();
    for (const [key] of clear) {
      const pending = pendingDraftKeys.current.get(key);
      pendingDraftKeys.current.set(key, { generation, count: pending?.generation === generation ? pending.count + 1 : 1 });
    }
    setPendingCount((count) => count + 1);
    void (async (): Promise<void> => {
      try {
        if (generation !== mutationGeneration.current) return;
        if (doc.getSnapshot().conflict !== null) {
          setFeedback('Resolve the external-change conflict before applying enemy edits.');
          return;
        }
        const result = await doc.apply(command);
        if (generation !== mutationGeneration.current) return;
        if (!result.ok) {
          setFeedback(result.rejection.message);
          return;
        }
        setFeedback('Enemy change recorded. Save the document to keep it.');
        onEdited({ document: doc.identity.key, editId: result.editId, label: 'Edit enemy' });
        if (clear.length > 0) {
          setDrafts((current) => {
            const next = { ...current };
            for (const [key, value] of clear) if (next[key] === value) delete next[key];
            return next;
          });
        }
        if (purgePrefix !== null) {
          setDrafts((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith(purgePrefix))));
        }
      } catch (error) {
        if (generation === mutationGeneration.current) setFeedback(error instanceof Error ? error.message : 'The enemy change could not be applied.');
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
    })();
  };

  const text = (key: string, value: string): string => drafts[key] ?? value;
  const editText = (key: string, value: string): void => {
    draftVersions.current.set(key, (draftVersions.current.get(key) ?? 0) + 1);
    setDrafts((current) => ({ ...current, [key]: value }));
  };
  const setError = (key: string, message: string | null): void => setErrors((current) => {
    if (message === null) return key in current ? without(current, key) : current;
    return current[key] === message ? current : { ...current, [key]: message };
  });

  const focus = (target: EnemyReferenceTarget): void => {
    activeTarget.current = target;
    onReferenceFocus(target);
  };

  const listTarget = (list: EnemyListField): EnemyReferenceTarget => {
    const active = activeTarget.current;
    const index = active?.field === list && active.index !== undefined ? active.index : 0;
    return { field: list, index };
  };

  const applyTextValue = (key: string, value: string, command: (value: string) => SpriteCommand): void => {
    if (value.includes('\0')) { setFeedback('This text field cannot contain a NUL character.'); return; }
    submit(command(value), [[key, value]]);
  };

  const commitInteger = (raw: string, field: Parameters<typeof enemyNumberRange>[0], current: number, key: string): void => {
    const range = enemyNumberRange(field);
    const value = integerValue(raw, range.minimum, range.maximum);
    if (value === null) {
      const message = `Enter a whole number from ${range.minimum} to ${range.maximum}.`;
      setError(key, message);
      setFeedback(message);
      return;
    }
    setError(key, null);
    if (value === current && !isDraftPending(key)) {
      setDrafts((draft) => without(draft, key));
      return;
    }
    submit({ type: 'set-enemy-number', field, value }, [[key, raw]]);
  };

  const referenceValue = (target: EnemyReferenceTarget): string => {
    if (enemy === null) return '';
    if (target.field === 'specialMoves' || target.field === 'weaknesses' || target.field === 'strengths') {
      return enemy[target.field][target.index ?? 0] ?? '';
    }
    return enemy[target.field];
  };

  const choose = async (target: EnemyReferenceTarget): Promise<void> => {
    if (pickAsset === undefined) { setFeedback('This host has no asset picker; type the reference instead.'); return; }
    const label = target.field === 'specialMoves' || target.field === 'weaknesses' || target.field === 'strengths'
      ? ENEMY_LIST_LABELS[target.field]
      : REFERENCE_LABELS[target.field];
    const key = target.field + (target.index === undefined ? '' : `:${target.index}`);
    const version = draftVersions.current.get(key) ?? 0;
    const generation = mutationGeneration.current;
    try {
      const outcome = await pickAsset({ kind: ENEMY_REFERENCE_FOLDERS[target.field], extensions: REFERENCE_EXTENSIONS[target.field], field: `Choose the enemy's ${label.toLowerCase()}` });
      if (!outcome.chosen || generation !== mutationGeneration.current) return;
      if ((draftVersions.current.get(key) ?? 0) !== version) {
        setFeedback('A newer reference edit was kept; the picker selection was not applied.');
        return;
      }
      editText(key, outcome.reference);
      if (target.index === undefined) {
        applyTextValue(key, outcome.reference, (value) => ({ type: 'set-enemy-text', field: target.field as 'aiProgram' | 'defeatProgram' | 'runAwayProgram', value }));
      } else {
        submit({ type: 'set-enemy-list-entry', list: target.field as EnemyListField, index: target.index, value: outcome.reference }, [[key, outcome.reference]]);
      }
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'The asset picker could not complete.');
    }
  };

  const openReference = async (target: EnemyReferenceTarget): Promise<void> => {
    const reference = referenceValue(target).trim();
    if (reference === '') { setFeedback('This reference field is empty.'); return; }
    if (open === undefined) { setFeedback('This host cannot open referenced files.'); return; }
    const path = referencePath(layout, ENEMY_REFERENCE_FOLDERS[target.field], reference);
    const message = await open(path);
    if (message !== null) setFeedback(message);
  };

  useEffect(() => {
    handlers.current = {
      choose: (target) => { void choose(target.field === 'specialMoves' || target.field === 'weaknesses' || target.field === 'strengths' ? listTarget(target.field) : target); },
      openReference: (target) => { void openReference(target); },
      addEntry: (list) => { submit({ type: 'add-enemy-list-entry', list }); },
      removeEntry: (list) => {
        const target = listTarget(list);
        submit({ type: 'remove-enemy-list-entry', list, index: target.index ?? 0 }, [], `${list}:`);
      },
      setAiLevel: (level) => { submit({ type: 'set-enemy-ai-level', value: level }); },
      toggleCustomAi: () => { if (enemy !== null) submit({ type: 'set-enemy-flag', field: 'customAi', value: enemy.customAi === 1 ? 0 : 1 }); },
      toggleCanRun: () => { if (enemy !== null) submit({ type: 'set-enemy-flag', field: 'canRun', value: enemy.canRun === 1 ? 0 : 1 }); },
    };
    return () => { handlers.current = null; };
  });

  const textInput = (label: string, key: string, value: string, command: (value: string) => SpriteCommand, extraDisabled = false, onFocus?: () => void): JSX.Element => (
    <label>{label}<input aria-label={label} value={text(key, value)} disabled={disabled || extraDisabled}
      onFocus={onFocus}
      onInput={(event) => editText(key, event.currentTarget.value)}
      onBlur={(event) => { if (drafts[key] !== undefined) applyTextValue(key, event.currentTarget.value, command); }} /></label>
  );

  const numericInput = (label: string, key: string, value: number, field: Parameters<typeof enemyNumberRange>[0], extraDisabled = false): JSX.Element => {
    const error = errors[key];
    const range = enemyNumberRange(field);
    const errorId = `${ids}-error-${key.replace(/[^a-zA-Z0-9]/g, '-')}`;
    const odds = field === 'criticalOn' || field === 'criticalBy' ? `${ids}-critical-odds` : undefined;
    return <Fragment key={key}><label>{label}<input aria-label={label} type="number" step="1" min={range.minimum} max={range.maximum}
      value={text(key, String(value))} disabled={disabled || extraDisabled}
      aria-invalid={error === undefined ? undefined : 'true'} aria-describedby={error === undefined ? odds : odds === undefined ? errorId : `${errorId} ${odds}`}
      onInput={(event) => editText(key, event.currentTarget.value)}
      onBlur={(event) => commitInteger(event.currentTarget.value, field, value, key)} /></label>
      {error !== undefined && <p class="tkr-field-error" id={errorId} role="alert">{error}</p>}</Fragment>;
  };

  const referenceRow = (field: 'aiProgram' | 'defeatProgram' | 'runAwayProgram', extraDisabled = false): JSX.Element => {
    const label = REFERENCE_LABELS[field];
    const target: EnemyReferenceTarget = { field };
    return <div class="tkr-enemy-reference" onFocus={() => focus(target)} onPointerDown={() => focus(target)}>
      {textInput(label, field, enemy?.[field] ?? '', (value) => ({ type: 'set-enemy-text', field, value }), extraDisabled, () => focus(target))}
      <span class="tkr-enemy-reference-actions">
        <CommandButton command={`enemy.choose${field[0]?.toUpperCase() ?? ''}${field.slice(1)}`} aria-label={`Choose ${label.toLowerCase()}`}>Choose…</CommandButton>
        <CommandButton command="enemy.openReference" aria-label={`Open ${label.toLowerCase()}`}>Open</CommandButton>
      </span>
    </div>;
  };

  const listSection = (list: EnemyListField): JSX.Element => {
    const label = ENEMY_LIST_LABELS[list];
    const rows = enemy?.[list] ?? [];
    const singular = LIST_SINGULAR[list];
    return <fieldset class="tkr-enemy-list" disabled={disabled}>
      <legend>{label}</legend>
      <p class="tkr-enemy-hint">{ENEMY_LIST_NOTES[list]}</p>
      {rows.length === 0
        ? <p role="status">No {label.toLowerCase()} yet.</p>
        : rows.map((value, index) => {
          const target: EnemyReferenceTarget = { field: list, index };
          const key = `${list}:${index}`;
          return <div class="tkr-enemy-reference" key={key} onFocus={() => focus(target)} onPointerDown={() => focus(target)}>
            {textInput(`${singular} ${index + 1}`, key, value, (next) => ({ type: 'set-enemy-list-entry', list, index, value: next }), false, () => focus(target))}
            <span class="tkr-enemy-reference-actions">
              <CommandButton command={`enemy.choose${LIST_COMMAND_PART[list]}`} aria-label={`Choose ${singular.toLowerCase()} ${index + 1}`}>Choose…</CommandButton>
              <CommandButton command="enemy.openReference" aria-label={`Open ${singular.toLowerCase()} ${index + 1}`}>Open</CommandButton>
              <CommandButton command={`enemy.remove${LIST_COMMAND_PART[list]}`} aria-label={`Remove ${singular.toLowerCase()} ${index + 1}`}>Remove</CommandButton>
            </span>
          </div>;
        })}
      <CommandButton command={`enemy.add${LIST_COMMAND_PART[list]}`} aria-label={`Add ${singular.toLowerCase()} row`}>Add row</CommandButton>
    </fieldset>;
  };

  if (enemy === null) {
    return <section class="tkr-enemy-authoring" aria-label="Enemy authoring"><p>This document has no enemy-only fields.</p></section>;
  }

  const aiLabel = enemyAiLevelLabel(enemy.aiLevel);
  const aiBehaviour = enemyAiLevelBehaviour(enemy.aiLevel);
  const referenceNote = <p class="tkr-enemy-hint">Unlinked references can be typed or chosen. Opening a referenced program or special move depends on this host; a host that cannot open it says so.</p>;

  return <section class="tkr-enemy-authoring" aria-label="Enemy authoring">
    <div {...panelProps(sections, 'overview')} class="tkr-definition-panel tkr-enemy-panel tkr-enemy-overview">
      {/* The character editor's Overview shape (connected-editor mockup): identity, then stats in grids. */}
      <fieldset class="tkr-enemy-identity" disabled={disabled}>
        <legend>Identity</legend>
        {textInput('Enemy name', 'name', enemy.name, (value) => ({ type: 'set-enemy-text', field: 'name', value }))}
      </fieldset>
      <fieldset class="tkr-enemy-stats" disabled={disabled}>
        <legend>Combat stats</legend>
        <div class="tkr-enemy-grid">
          {numericInput('Health (HP)', 'hp', enemy.hp, 'hp')}
          {numericInput('Special-move power (SMP)', 'smp', enemy.smp, 'smp')}
          {numericInput('Fighting power (FP)', 'fp', enemy.fp, 'fp')}
          {numericInput('Defence (DP)', 'dp', enemy.dp, 'dp')}
        </div>
      </fieldset>
      <fieldset class="tkr-enemy-criticals" disabled={disabled}>
        <legend>Critical chances</legend>
        <div class="tkr-enemy-grid">
          {numericInput('Critical hit received', 'criticalOn', enemy.criticalOn, 'criticalOn')}
          {numericInput('Critical hit dealt', 'criticalBy', enemy.criticalBy, 'criticalBy')}
        </div>
        <p class="tkr-enemy-hint">Independent chances</p>
        <p class="tkr-enemy-hint" id={`${ids}-critical-odds`}>
          <span>−1: Never</span>{' · '}<span>0: Always</span>{' · '}<span>1 in (N+1)</span>
        </p>
      </fieldset>
      <p role="status" class="tkr-enemy-summary">{enemyCanRunLabel(enemy.canRun)} AI: {aiLabel}. Experience {enemy.experienceReward}, gold {enemy.goldReward}.</p>
      <div role="group" aria-label="Encounter actions" class="tkr-enemy-actions">
        <CommandButton command="enemy.addToGame">Add to game encounters</CommandButton>
      </div>
    </div>

    <div {...panelProps(sections, 'moves')} class="tkr-definition-panel tkr-enemy-panel tkr-enemy-moves">
      <p class="tkr-enemy-hint">These lists store special-move files (.spc). Empty rows are kept as stored; removing a row shifts later rows down one slot.</p>
      {ENEMY_LIST_FIELDS.map(listSection)}
      {referenceNote}
    </div>

    <div {...panelProps(sections, 'tactics')} class="tkr-definition-panel tkr-enemy-panel tkr-enemy-tactics">
      <fieldset class="tkr-enemy-run" disabled={disabled}>
        <legend>Running away</legend>
        <CommandButton command="enemy.toggleCanRun" aria-pressed={enemy.canRun === 1}>The player may run from this enemy</CommandButton>
        <p class="tkr-enemy-hint">{enemyCanRunLabel(enemy.canRun)} The run-away program runs when the player escapes, whichever flag is stored.</p>
        {referenceRow('runAwayProgram')}
      </fieldset>
      <fieldset class="tkr-enemy-ai" disabled={disabled}>
        <legend>Built-in AI</legend>
        <div role="group" aria-label="Enemy AI level" class="tkr-enemy-ai-levels">
          {ENEMY_AI_LEVELS.map((level) => <CommandButton key={level.value} command={AI_COMMAND[level.value] ?? ''} aria-pressed={enemy.aiLevel === level.value}>
            {level.label}
          </CommandButton>)}
        </div>
        <p role="status" class="tkr-enemy-hint">Stored level: {aiLabel}. {aiBehaviour}</p>
        <CommandButton command="enemy.toggleCustomAi" aria-pressed={enemy.customAi === 1}>Use the custom AI program instead</CommandButton>
        <p class="tkr-enemy-hint">When the custom AI flag is on, the battle runs the AI program instead of the built-in level. The level keeps its stored value.</p>
        {referenceRow('aiProgram', enemy.customAi !== 1)}
        {enemy.customAi !== 1 && <p class="tkr-enemy-hint">The AI program is stored but not used until the custom AI flag is on.</p>}
      </fieldset>
      {referenceNote}
    </div>

    <div {...panelProps(sections, 'rewards')} class="tkr-definition-panel tkr-enemy-panel tkr-enemy-rewards">
      <p class="tkr-enemy-hint">Awarded when the enemy is defeated and the battle ends. Values are stored as signed 32-bit numbers; the editor does not add its own rule.</p>
      <fieldset class="tkr-enemy-rewards" disabled={disabled}>
        <legend>Defeat rewards</legend>
        <div class="tkr-enemy-grid">
          {numericInput('Experience reward', 'experienceReward', enemy.experienceReward, 'experienceReward')}
          {numericInput('Gold reward', 'goldReward', enemy.goldReward, 'goldReward')}
        </div>
        {referenceRow('defeatProgram')}
      </fieldset>
      {referenceNote}
    </div>

    <p class="tkr-definition-status" role="status">{feedback}{pendingCount > 0 ? ` (${pendingCount} pending)` : ''}</p>
  </section>;
}
