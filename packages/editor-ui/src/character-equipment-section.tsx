import {
  characterAccessorySlots,
  characterBodySlots,
  characterEquipmentSummary,
  type CharacterAuthoringFields,
} from "@tk-reawakened/editor-model";
import type { JSX } from "preact";
import type { SpriteForm } from "./sprite-form.tsx";

/**
 * The character's Equipment section (story 29.4, #2965; docs/design/definition-authoring-workspace.md#character-equipment-in-detail-story-294-2965).
 * Body-slot eligibility and accessory names: allowed positions only, never inventory or worn equipment.
 */

export interface CharacterEquipmentSectionProps {
  readonly character: CharacterAuthoringFields;
  readonly form: SpriteForm;
  readonly disabled: boolean;
}

export function CharacterEquipmentSection({ character, form, disabled }: CharacterEquipmentSectionProps): JSX.Element {
  const body = characterBodySlots(character);
  const accessories = characterAccessorySlots(character);
  return <div class="tkr-character-equipment">
    <p class="tkr-character-section-help">Which positions this character can equip, and the names of its custom accessory positions. Leave a name empty for an unused slot.</p>

    <div role="group" aria-label="Body slots" class="tkr-character-equipment-group">
      <h3>Equipment slots</h3>
      {body.map((entry) => {
        const used = form.choice(`body:${entry.index}`, `${entry.label} body slot used`, (now) => (now.character!.bodySlots[entry.index] ?? 0) === 0 ? 0 : 1,
          (value) => ({ type: "set-character-body-slot", index: entry.index, value }));
        return <label key={entry.index} class="tkr-character-equipment-check">
          <input type="checkbox" aria-label={`${entry.label} body slot used`} checked={used.value !== 0} disabled={disabled}
            onChange={(event) => used.choose(event.currentTarget.checked ? 1 : 0)} />
          {entry.label}
        </label>;
      })}
    </div>

    <div role="group" aria-label="Accessory slots" class="tkr-character-equipment-group">
      <h3>Accessories</h3>
      {accessories.map((entry) => <div key={entry.index} class="tkr-character-accessory">
        {form.text(`accessory:${entry.index}`, `Accessory ${entry.index} slot name`, (now) => now.character!.accessorySlots[entry.index] ?? "",
          (value) => ({ type: "set-character-accessory", index: entry.index, value }), disabled)}
      </div>)}
    </div>

    <p role="status" aria-label="Equipment summary">{characterEquipmentSummary(character)}</p>
  </div>;
}
