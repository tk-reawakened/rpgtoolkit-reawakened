import {
  characterAccessorySlots,
  characterBodySlots,
  characterEquipmentSummary,
  type CharacterAuthoringFields,
} from "@tk-reawakened/editor-model";
import type { JSX } from "preact";
import type { CharacterEditing } from "./character-editing.ts";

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
  return <div class="tkr-character-equipment">
    <p class="tkr-character-section-help">These settings say which equipment positions this character allows and which custom accessory positions an item may name. They do not give the character any item, show what is worn, or change its stats.</p>

    <div role="group" aria-label="Body slots" class="tkr-character-equipment-group">
      <h3>Body slots</h3>
      <p class="tkr-character-section-help">Ticked means the character may wear armour in that position. Unticked means it may not.</p>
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
      <h3>Accessory positions</h3>
      <p class="tkr-character-section-help">A non-empty name labels a custom accessory position that an item can name. An empty name means the slot is unused.</p>
      {accessories.map((entry) => {
        const key = `accessory:${entry.index}`;
        const label = `Accessory ${entry.index} slot name`;
        return <label key={entry.index}>{label}
          <input aria-label={label} value={editing.text(key, entry.name)} disabled={editing.disabled}
            onInput={(event) => editing.editText(key, event.currentTarget.value)}
            onBlur={(event) => {
              const next = event.currentTarget.value;
              if (editing.drafts[key] !== next) return;
              if (next === entry.name && !editing.isPending(key)) { editing.clearDrafts([key]); return; }
              if (next.includes("\0")) { editing.feedback("Accessory slot names cannot contain NUL."); return; }
              editing.submit({ type: "set-character-accessory", index: entry.index, value: next }, [[key, next]]);
            }} />
        </label>;
      })}
    </div>

    <p role="status" aria-label="Equipment summary">{characterEquipmentSummary(character)}</p>
  </div>;
}
