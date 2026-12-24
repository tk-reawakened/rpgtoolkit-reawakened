import {
  ENEMY_AI_LEVELS,
  ENEMY_LIST_FIELDS,
  ENEMY_LIST_LABELS,
  ENEMY_LIST_NOTES,
  ENEMY_REFERENCE_FOLDERS,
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
  type SpriteDocumentSnapshot,
} from '@tk-reawakened/editor-model';
import type { Capabilities, DocumentEdited, FileSystemService } from '@tk-reawakened/platform-services';
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { CommandButton } from './command-scope.tsx';
import type { SpriteViewDocument } from './sprite-view.tsx';
import { useDocumentSnapshot } from './use-document.ts';
import { useSpriteForm } from "./sprite-form.tsx";

/**
 * The enemy editor's four authoring sections (story 29.8, #1734;
 * docs/design/definition-authoring-workspace.md#enemy-sections-story-298-1734). Overview, Moves, Tactics and Rewards
 * are views of the one `.ene` document; Appearance stays the shared SpriteView, which shows the enemy's battle and
 * custom stances only. Every button dispatches a registered command (ADR 0038); typing a field is an edit.
 */

type EnemyFields = NonNullable<SpriteDocumentSnapshot["enemy"]>;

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

export function EnemyAuthoringView({ doc, fs: _fs, capabilities: _capabilities, onEdited, pickAsset, open,
  pendingEdits, sections, handlers, onReferenceFocus }: EnemyAuthoringViewProps) {
  const snapshot = useDocumentSnapshot(doc);
  const enemy = snapshot.enemy;
  const [ids] = useState(() => {
    viewsMade += 1;
    return `tkr-enemy-${viewsMade}`;
  });
  const activeTarget = useRef<EnemyReferenceTarget | null>(null);
  const disabled = snapshot.readOnly !== null || snapshot.conflict !== null || snapshot.saving;
  const layout = projectLayoutForDocumentPath(doc.identity.path);

  const form = useSpriteForm({ doc, pendingEdits, onEdited, noun: "enemy", disabled });
  const { feedback, setFeedback } = form;
  const submit = (command: SpriteCommand): void => { void form.submit(command); };

  const focus = (target: EnemyReferenceTarget): void => {
    activeTarget.current = target;
    onReferenceFocus(target);
  };

  const listTarget = (list: EnemyListField): EnemyReferenceTarget => {
    const active = activeTarget.current;
    const index = active?.field === list && active.index !== undefined ? active.index : 0;
    return { field: list, index };
  };

  const referenceValue = (target: EnemyReferenceTarget): string => {
    if (enemy === null) return '';
    if (target.field === 'specialMoves' || target.field === 'weaknesses' || target.field === 'strengths') {
      return enemy[target.field][target.index ?? 0] ?? '';
    }
    return enemy[target.field];
  };

  const choose = async (target: EnemyReferenceTarget): Promise<void> => {
    if (pickAsset === undefined) { setFeedback('Type a reference'); return; }
    const label = target.field === 'specialMoves' || target.field === 'weaknesses' || target.field === 'strengths'
      ? ENEMY_LIST_LABELS[target.field]
      : REFERENCE_LABELS[target.field];
    const key = target.field + (target.index === undefined ? '' : `:${target.index}`);
    const typed = form.fields.typed(key);
    try {
      const outcome = await pickAsset({ kind: ENEMY_REFERENCE_FOLDERS[target.field], extensions: REFERENCE_EXTENSIONS[target.field], field: `Choose the enemy's ${label.toLowerCase()}` });
      if (!outcome.chosen) return;
      form.place(key, typed, outcome.reference);
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Picker failed');
    }
  };

  const openReference = async (target: EnemyReferenceTarget): Promise<void> => {
    const reference = referenceValue(target).trim();
    if (reference === '') { setFeedback('No reference'); return; }
    if (open === undefined) { setFeedback('Opening unavailable'); return; }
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
        // The rows below move up, so text left in a box would belong to another row.
        void form.submit({ type: 'remove-enemy-list-entry', list, index: target.index ?? 0 })
          .then((problem) => { if (problem === null) form.fields.drop((key) => key.startsWith(`${list}:`)); });
      },
      setAiLevel: (level) => { submit({ type: 'set-enemy-ai-level', value: level }); },
      toggleCustomAi: () => { if (enemy !== null) submit({ type: 'set-enemy-flag', field: 'customAi', value: enemy.customAi === 1 ? 0 : 1 }); },
      toggleCanRun: () => { if (enemy !== null) submit({ type: 'set-enemy-flag', field: 'canRun', value: enemy.canRun !== 0 ? 0 : 1 }); },
    };
    return () => { handlers.current = null; };
  });

  const textInput = (label: string, key: string, read: (enemy: EnemyFields) => string, command: (value: string) => SpriteCommand, extraDisabled = false, onFocus?: () => void): JSX.Element =>
    form.text(key, label, (now) => read(now.enemy!), command, disabled || extraDisabled, { onFocus });

  const numericInput = (label: string, field: Parameters<typeof enemyNumberRange>[0]): JSX.Element =>
    form.number(field, label, (now) => now.enemy![field], enemyNumberRange(field), (value) => ({ type: 'set-enemy-number', field, value }), disabled,
      { hintId: field === 'criticalOn' || field === 'criticalBy' ? `${ids}-critical-odds` : undefined });

  const referenceRow = (field: 'aiProgram' | 'defeatProgram' | 'runAwayProgram', extraDisabled = false): JSX.Element => {
    const label = REFERENCE_LABELS[field];
    const target: EnemyReferenceTarget = { field };
    return <div class="tkr-enemy-reference" onFocus={() => focus(target)} onPointerDown={() => focus(target)}>
      {textInput(label, field, (now) => now[field], (value) => ({ type: 'set-enemy-text', field, value }), extraDisabled, () => focus(target))}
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
        : rows.map((_value, index) => {
          const target: EnemyReferenceTarget = { field: list, index };
          const key = `${list}:${index}`;
          return <div class="tkr-enemy-reference" key={key} onFocus={() => focus(target)} onPointerDown={() => focus(target)}>
            {textInput(`${singular} ${index + 1}`, key, (now) => now[list][index] ?? '', (next) => ({ type: 'set-enemy-list-entry', list, index, value: next }), false, () => focus(target))}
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
    return <section class="tkr-enemy-authoring" aria-label="Enemy authoring"><p>No enemy fields</p></section>;
  }

  const aiLabel = enemyAiLevelLabel(enemy.aiLevel);
  const aiBehaviour = enemyAiLevelBehaviour(enemy.aiLevel);
  const referenceNote = <p class="tkr-enemy-hint">Type or choose</p>;

  return <section class="tkr-enemy-authoring" aria-label="Enemy authoring" {...form.fields.events}>
    <div {...panelProps(sections, 'overview')} class="tkr-definition-panel tkr-enemy-panel tkr-enemy-overview">
      {/* The character editor's Overview shape (connected-editor mockup): identity, then stats in grids. */}
      <fieldset class="tkr-enemy-identity" disabled={disabled}>
        <legend>Identity</legend>
        {textInput('Enemy name', 'name', (now) => now.name, (value) => ({ type: 'set-enemy-text', field: 'name', value }))}
      </fieldset>
      <fieldset class="tkr-enemy-stats" disabled={disabled}>
        <legend>Combat stats</legend>
        <div class="tkr-enemy-grid">
          {numericInput('Health (HP)', 'hp')}
          {numericInput('Special-move power (SMP)', 'smp')}
          {numericInput('Fighting power (FP)', 'fp')}
          {numericInput('Defence (DP)', 'dp')}
        </div>
      </fieldset>
      <fieldset class="tkr-enemy-criticals" disabled={disabled}>
        <legend>Critical chances</legend>
        <div class="tkr-enemy-grid">
          {numericInput('Critical hit received', 'criticalOn')}
          {numericInput('Critical hit dealt', 'criticalBy')}
        </div>
        <p class="tkr-enemy-hint">Independent chances</p>
        <p class="tkr-enemy-hint" id={`${ids}-critical-odds`}>
          <span>Below 0: Never</span>{' · '}<span>0: Always</span>{' · '}<span>1 in (N+1)</span>
        </p>
      </fieldset>
      <p role="status" class="tkr-enemy-summary">{enemyCanRunLabel(enemy.canRun)}. AI: {aiLabel}. Experience {enemy.experienceReward}, gold {enemy.goldReward}.</p>
      <div role="group" aria-label="Encounter actions" class="tkr-enemy-actions">
        <CommandButton command="enemy.addToGame">Add to game encounters</CommandButton>
      </div>
    </div>

    <div {...panelProps(sections, 'moves')} class="tkr-definition-panel tkr-enemy-panel tkr-enemy-moves">
      <p class="tkr-enemy-hint">Removing shifts rows</p>
      {ENEMY_LIST_FIELDS.map(listSection)}
      {referenceNote}
    </div>

    <div {...panelProps(sections, 'tactics')} class="tkr-definition-panel tkr-enemy-panel tkr-enemy-tactics">
      <fieldset class="tkr-enemy-run" disabled={disabled}>
        <legend>Running away</legend>
        <CommandButton command="enemy.toggleCanRun" aria-pressed={enemy.canRun !== 0}>Allow running away</CommandButton>
        <p class="tkr-enemy-hint"><span>{enemyCanRunLabel(enemy.canRun)}</span>{' · '}<span>{enemy.canRun !== 0 ? 'Escape runs program' : 'Blocks whole fight'}</span></p>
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
        <CommandButton command="enemy.toggleCustomAi" aria-pressed={enemy.customAi === 1}>Use custom AI</CommandButton>
        {enemy.customAi === 1 && <p class="tkr-enemy-hint"><span>Program replaces level</span>{' · '}<span>Level kept</span></p>}
        {referenceRow('aiProgram', enemy.customAi !== 1)}
        {enemy.customAi !== 1 && <p class="tkr-enemy-hint">AI program inactive</p>}
      </fieldset>
      {referenceNote}
    </div>

    <div {...panelProps(sections, 'rewards')} class="tkr-definition-panel tkr-enemy-panel tkr-enemy-rewards">
      <p class="tkr-enemy-hint">Awarded after battle</p>
      <fieldset class="tkr-enemy-rewards" disabled={disabled}>
        <legend>Defeat rewards</legend>
        <div class="tkr-enemy-grid">
          {numericInput('Experience reward', 'experienceReward')}
          {numericInput('Gold reward', 'goldReward')}
        </div>
        {referenceRow('defeatProgram')}
      </fieldset>
      {referenceNote}
    </div>

    <p class="tkr-definition-status" role="status">{feedback}{form.pending > 0 ? ` (${form.pending} pending)` : ''}</p>
  </section>;
}
