import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { createDocumentIdentity, defaultItemSection, openSpriteDocument, type SpriteDocument } from "../src/index.ts";
import { exampleCharacter, exampleItem } from "./fixtures.ts";

async function open(kind: "character" | "item", path: string, bytes: Uint8Array) {
  const host = createMemoryPlatformServices({ files: { [path]: bytes } });
  const identity = createDocumentIdentity("memory-project", path);
  const opened = await openSpriteDocument(kind, host.fs, identity);
  ok(opened.ok, `${path} opens`);
  return { host, identity, doc: opened.document };
}

function apply(doc: SpriteDocument, command: Parameters<SpriteDocument["apply"]>[0]): void {
  const result = doc.apply(command);
  ok(result.ok, result.ok ? "command accepted" : result.rejection.message);
}

test("every item capability field round-trips through the shared item writer", async () => {
  const path = "Item/lantern.itm";
  const { host, identity, doc } = await open("item", path, exampleItem());
  const initial = doc.getSnapshot().item;
  ok(initial !== null);
  equal(doc.getSnapshot().character, null);

  apply(doc, { type: "set-item-text", field: "name", value: "Quest Lantern" });
  apply(doc, { type: "set-item-text", field: "description", value: "Lights the old road." });
  apply(doc, { type: "set-item-text", field: "accessoryName", value: "Belt" });
  apply(doc, { type: "set-item-flag", field: "equipable", value: 1 });
  apply(doc, { type: "set-item-flag", field: "menuUsable", value: 1 });
  apply(doc, { type: "set-item-flag", field: "boardUsable", value: 1 });
  apply(doc, { type: "set-item-flag", field: "battleUsable", value: 1 });
  apply(doc, { type: "set-item-flag", field: "keyItem", value: 1 });
  apply(doc, { type: "set-item-price", field: "buyPrice", value: 1200 });
  apply(doc, { type: "set-item-price", field: "sellPrice", value: 400 });
  apply(doc, { type: "set-item-character", index: 1, value: "Mira" });
  apply(doc, { type: "set-item-equip-slot", index: 1, value: 1 });
  apply(doc, { type: "set-item-equip-slot", index: 7, value: 1 });
  apply(doc, { type: "set-item-bonus", index: 0, value: 10 });
  apply(doc, { type: "set-item-bonus", index: 1, value: -2 });
  apply(doc, { type: "set-item-bonus", index: 2, value: 3 });
  apply(doc, { type: "set-item-bonus", index: 3, value: 4 });
  apply(doc, { type: "set-item-text", field: "onEquipProgram", value: "Prg/equip.prg" });
  apply(doc, { type: "set-item-text", field: "onRemoveProgram", value: "Prg/remove.prg" });
  apply(doc, { type: "set-item-text", field: "menuUseProgram", value: "Prg/menu.prg" });
  apply(doc, { type: "set-item-text", field: "battleUseProgram", value: "Prg/battle.prg" });
  apply(doc, { type: "set-item-text", field: "multitaskProgram", value: "Prg/glow.prg" });
  apply(doc, { type: "set-item-text", field: "activationProgram", value: "Prg/talk.prg" });
  apply(doc, { type: "set-item-use", context: "menu", field: "hp", value: -5 });
  apply(doc, { type: "set-item-use", context: "menu", field: "smp", value: 12 });
  apply(doc, { type: "set-item-use", context: "battle", field: "hp", value: 20 });
  apply(doc, { type: "set-item-use", context: "battle", field: "smp", value: -3 });
  apply(doc, { type: "set-item-battle-animation", file: "Misc/lantern_battle.anm" });
  ok((await doc.save()).ok);

  const reopened = await openSpriteDocument("item", host.fs, identity);
  ok(reopened.ok);
  const item = reopened.document.getSnapshot().item;
  ok(item !== null);
  equal(item.name, "Quest Lantern");
  equal(item.description, "Lights the old road.");
  equal(item.accessoryName, "Belt");
  deepEqual([item.equipable, item.menuUsable, item.boardUsable, item.battleUsable], [1, 1, 1, 1]);
  equal(item.keyItem, 1);
  deepEqual([item.buyPrice, item.sellPrice], [1200, 400]);
  equal(item.allowedCharacters[1], "Mira");
  equal(item.equipSlots[1], 1);
  equal(item.equipSlots[7], 1);
  deepEqual(item.equipBonus, [10, -2, 3, 4]);
  equal(item.onEquipProgram, "Prg/equip.prg");
  equal(item.onRemoveProgram, "Prg/remove.prg");
  equal(item.menuUseProgram, "Prg/menu.prg");
  equal(item.battleUseProgram, "Prg/battle.prg");
  equal(item.multitaskProgram, "Prg/glow.prg");
  equal(item.activationProgram, "Prg/talk.prg");
  deepEqual([item.menuUseHp, item.menuUseSmp], [-5, 12]);
  deepEqual([item.battleUseHp, item.battleUseSmp], [20, -3]);
  equal(reopened.document.getSnapshot().battleAnimations[0], "Misc/lantern_battle.anm", "the battle animation is the one shared stored field");
  deepEqual(reopened.document.serialize(), host.bytesOf(path));
});

test("turning a capability off changes only its flag; values stay, undo restores the switch", async () => {
  const path = "Item/lantern.itm";
  const { doc } = await open("item", path, exampleItem());
  apply(doc, { type: "set-item-flag", field: "equipable", value: 1 });
  apply(doc, { type: "set-item-bonus", index: 0, value: 17 });
  apply(doc, { type: "set-item-text", field: "onEquipProgram", value: "Prg/equip.prg" });
  apply(doc, { type: "set-item-flag", field: "equipable", value: 0 });
  const off = doc.getSnapshot().item;
  ok(off !== null);
  equal(off.equipable, 0);
  equal(off.equipBonus[0], 17, "an inactive capability keeps its saved bonus");
  equal(off.onEquipProgram, "Prg/equip.prg", "an inactive capability keeps its saved program");
  apply(doc, { type: "set-item-flag", field: "equipable", value: 1 });
  equal(doc.getSnapshot().item?.equipable, 1);
  ok(doc.undo().ok);
  equal(doc.getSnapshot().item?.equipable, 0, "undo restores the switch without touching the bonus");
  equal(doc.getSnapshot().item?.equipBonus[0], 17);
});

test("listing characters with no name is refused, and clearing the last listed name is refused", async () => {
  const path = "Item/lantern.itm";
  const { doc } = await open("item", path, exampleItem());
  const before = doc.getSnapshot();
  const listed = doc.apply({ type: "set-item-flag", field: "usedBy", value: 1 });
  ok(!listed.ok);
  equal(listed.rejection.reason, "invalid");
  ok(listed.rejection.message.includes("Choose at least one character"));
  deepEqual(doc.getSnapshot(), before, "the refused edit changes nothing");

  apply(doc, { type: "set-item-character", index: 1, value: "Mira" });
  apply(doc, { type: "set-item-flag", field: "usedBy", value: 1 });
  equal(doc.getSnapshot().item?.usedBy, 1);
  const cleared = doc.apply({ type: "set-item-character", index: 1, value: "" });
  ok(!cleared.ok);
  equal(cleared.rejection.message.includes("Keep at least one character listed"), true);
  equal(doc.getSnapshot().item?.allowedCharacters[1], "Mira");
});

test("older item versions keep their 16-bit numeric width instead of being upgraded", async () => {
  const path = "Item/old.itm";
  const { host, identity, doc } = await open("item", path, exampleItem(2));
  const tooLarge = doc.apply({ type: "set-item-price", field: "buyPrice", value: 40_000 });
  ok(!tooLarge.ok);
  ok(tooLarge.rejection.message.includes("version 2"));
  ok(tooLarge.rejection.message.includes("32767"));
  const effect = doc.apply({ type: "set-item-use", context: "menu", field: "hp", value: 40_000 });
  ok(!effect.ok);
  apply(doc, { type: "set-item-price", field: "buyPrice", value: 32_000 });
  ok((await doc.save()).ok);
  const reopened = await openSpriteDocument("item", host.fs, identity);
  ok(reopened.ok);
  equal(reopened.document.getSnapshot().item?.minor, 2, "the saved item keeps its version");
  equal(reopened.document.getSnapshot().item?.buyPrice, 32_000);

  const wide = await open("item", "Item/wide.itm", exampleItem(3));
  apply(wide.doc, { type: "set-item-price", field: "buyPrice", value: 40_000 });
  equal(wide.doc.getSnapshot().item?.buyPrice, 40_000);
});

test("an item refuses character fields and a character refuses item fields", async () => {
  const item = await open("item", "Item/lantern.itm", exampleItem());
  const character = await open("character", "Chrs/hero.tem", exampleCharacter());
  const originalPrice = item.doc.getSnapshot().item?.buyPrice;
  const onItem = item.doc.apply({ type: "set-character-stat", field: "hp", value: 2 });
  ok(!onItem.ok);
  ok(onItem.rejection.message.includes("no character fields"));
  const onCharacter = character.doc.apply({ type: "set-item-price", field: "buyPrice", value: 5 });
  ok(!onCharacter.ok);
  ok(onCharacter.rejection.message.includes("no item fields"));
  equal(item.doc.getSnapshot().item?.buyPrice, originalPrice, "the item's own price was not changed by the character edit");
});

test("the workspace's default section makes a board NPC open on appearance", () => {
  equal(defaultItemSection({ boardUsable: 1, equipable: 0, menuUsable: 0, battleUsable: 0 }), "appearance");
  equal(defaultItemSection({ boardUsable: 1, equipable: 1, menuUsable: 0, battleUsable: 0 }), "overview");
  equal(defaultItemSection({ boardUsable: 0, equipable: 0, menuUsable: 1, battleUsable: 0 }), "overview");
  equal(defaultItemSection(null), "overview");
});
