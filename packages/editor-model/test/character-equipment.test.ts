import { test } from "node:test";
import { deepEqual, equal } from "node:assert/strict";
import {
  CHARACTER_BODY_SLOT_LABELS,
  characterAccessorySlots,
  characterBodySlots,
  characterEquipmentSummary,
} from "../src/character-equipment.ts";

// Story 29.4 (#2965; docs/design/definition-authoring-workspace.md#character-equipment-in-detail-story-294-2965):
// body bytes and accessory names describe allowed positions, not inventory.

test("six body slots keep their stored indices and read the stored byte", () => {
  const slots = characterBodySlots({ bodySlots: [0, 1, 0, 0, 1, 0, 0], accessorySlots: [] });
  deepEqual(slots.map((slot) => slot.index), [1, 2, 3, 4, 5, 6]);
  deepEqual(slots.map((slot) => slot.label), [...CHARACTER_BODY_SLOT_LABELS]);
  deepEqual(slots.map((slot) => slot.enabled), [true, false, false, true, false, false]);
  // Stored slot 0 is padding and is never presented.
  equal(slots.some((slot) => slot.index === 0), false, "stored slot 0 is not shown");
});

test("missing stored bytes read as not enabled rather than inventing a position", () => {
  const slots = characterBodySlots({ bodySlots: [], accessorySlots: [] });
  equal(slots.length, 6);
  deepEqual(slots.map((slot) => slot.enabled), [false, false, false, false, false, false]);
});

test("ten accessory positions keep empty names as unused and preserve duplicates", () => {
  const slots = characterAccessorySlots({
    bodySlots: [],
    accessorySlots: ["", "Ring", "", "", "Ring", "", "", "", "", "", "Extra"],
  });
  equal(slots.length, 10);
  deepEqual(slots.map((slot) => slot.index), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  equal(slots[0]!.name, "Ring");
  equal(slots[0]!.named, true);
  equal(slots[1]!.name, "");
  equal(slots[1]!.named, false);
  equal(slots[3]!.name, "Ring");
  equal(slots[3]!.named, true);
  // Stored slot 10 is the last editable position; stored slot 0 is padding.
  equal(slots.at(-1)!.name, "Extra");
});

test("the summary names enabled positions and named accessories, or says there are none", () => {
  equal(
    characterEquipmentSummary({ bodySlots: [0, 0, 0, 0, 0, 0, 0], accessorySlots: [] }),
    "Wearable body slots: none. Named accessory positions: none.",
  );
  equal(
    characterEquipmentSummary({ bodySlots: [0, 1, 0, 0, 0, 1, 0], accessorySlots: ["", "Ring", "", "", "", "", "", "", "", "", ""] }),
    "Wearable body slots: Head, Body. Named accessory positions: Accessory 1 (Ring).",
  );
});
