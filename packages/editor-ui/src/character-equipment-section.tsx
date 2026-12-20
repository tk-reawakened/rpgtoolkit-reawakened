import {
  characterAccessorySlots,
  characterBodySlots,
  characterEquipmentSummary,
  type CharacterAuthoringFields,
} from "@tk-reawakened/editor-model";
import type { JSX } from "preact";
import { useLayoutEffect } from "preact/hooks";
import type { CharacterDrafts, CharacterEditing } from "./character-editing.ts";

/**
 * The character's Equipment section (story 29.4, #2965; docs/design/definition-authoring-workspace.md#character-equipment-in-detail-story-294-2965).
 * Body-slot eligibility and accessory names: allowed positions only, never inventory or worn equipment.
 */

export interface CharacterEquipmentSectionProps {
  readonly character: CharacterAuthoringFields;
  readonly editing: CharacterEditing;
}

export function CharacterEquipmentSection({ character, editing }: CharacterEquipmentSectionProps): JSX.Element {
  const body = characterBodySlots(character);
  const accessories = characterAccessorySlots(character);
  const flushEquipmentDrafts = (drafts: CharacterDrafts): void => {
    for (const entry of body) {
      const key = `body:${entry.index}`;
      const raw = drafts[key];
      if (raw === undefined || editing.isPending(key)) continue;
      const value = Number(raw);
      if (value === (entry.enabled ? 1 : 0)) editing.clearDrafts([key]);
      else editing.submit({ type: "set-character-body-slot", index: entry.index, value }, [[key, raw]]);
    }
    for (const entry of accessories) {
      const key = `accessory:${entry.index}`;
      const raw = drafts[key];
      if (raw === undefined || editing.isPending(key)) continue;
      if (raw.includes("\0")) {
        const message = "Accessory slot names cannot contain NUL.";
        editing.setError(key, message);
        editing.feedback(message);
      } else {
        editing.setError(key, null);
        if (raw === entry.name) editing.clearDrafts([key]);
        else editing.submit({ type: "set-character-accessory", index: entry.index, value: raw }, [[key, raw]]);
      }
    }
  };
  useLayoutEffect(() => editing.registerDraftFlusher("equipment", flushEquipmentDrafts), [editing, character]);
  return <div class="tkr-character-equipment">
    <p class="tkr-character-section-help">Which positions this character can equip, and the names of its custom accessory positions. Leave a name empty for an unused slot.</p>

    <div role="group" aria-label="Body slots" class="tkr-character-equipment-group">
      <h3>Equipment slots</h3>
      {body.map((entry) => {
        const key = `body:${entry.index}`;
        const stored = entry.enabled ? 1 : 0;
        const current = Number(editing.text(key, String(stored)));
        return <label key={entry.index} class="tkr-character-equipment-check">
          <input type="checkbox" aria-label={`${entry.label} body slot used`} checked={current !== 0} disabled={editing.disabled}
            onChange={(event) => {
              const next = event.currentTarget.checked ? 1 : 0;
              if (next !== current) editing.commitDiscrete(key, next, { type: "set-character-body-slot", index: entry.index, value: next });
            }} />
          {entry.label}
        </label>;
      })}
    </div>

    <div role="group" aria-label="Accessory slots" class="tkr-character-equipment-group">
      <h3>Accessories</h3>
      {accessories.map((entry) => {
        const key = `accessory:${entry.index}`;
        const label = `Accessory ${entry.index} slot name`;
        const error = editing.error(key);
        return <div key={entry.index} class="tkr-character-accessory">
          <label>{label}
            <input aria-label={label} value={editing.text(key, entry.name)} disabled={editing.disabled}
              aria-invalid={error === undefined ? undefined : "true"}
              onInput={(event) => {
                const next = event.currentTarget.value;
                editing.editText(key, next);
                if (error !== undefined && !next.includes("\0")) editing.setError(key, null);
              }}
              onBlur={(event) => {
                const next = event.currentTarget.value;
                if (editing.drafts[key] !== next) return;
                if (next.includes("\0")) {
                  const message = "Accessory slot names cannot contain NUL.";
                  editing.setError(key, message);
                  editing.feedback(message);
                  return;
                }
                editing.setError(key, null);
                if (next === entry.name && !editing.isPending(key)) { editing.clearDrafts([key]); return; }
                editing.submit({ type: "set-character-accessory", index: entry.index, value: next }, [[key, next]]);
              }} />
          </label>
          {error !== undefined && <p class="tkr-field-error">{error}</p>}
        </div>;
      })}
    </div>

    <p role="status" aria-label="Equipment summary">{characterEquipmentSummary(character)}</p>
  </div>;
}
