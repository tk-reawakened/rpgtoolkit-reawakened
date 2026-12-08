/**
 * Bind a starter special move to each selected cast member (#4753) and write its `.spc` file.
 *
 * The four selected roles already ship animated special stances (`Bitmap/battle/<id>/special-0{1..3}.png`
 * played by `Misc/battle/<id>/special.anm`), but no character file listed a move, so the stock Special
 * command had nothing to list and the action proof had to borrow a synthetic mage. This script adds only
 * data: one `SpcMove/<file>.spc` per role and the first `specialMoves` slot that names it. No art is
 * written, replaced or resampled.
 *
 * Deterministic and idempotent: a file is written only when its bytes would change.
 *
 * Run from the repository root:
 *   node media/basic-demo/workbench/people-creatures/write-special-moves.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { BinaryReader, createEmptySpecialMove, readCharacter, writeCharacter, writeSpecialMove } from "@tk-reawakened/core";

const archive = "media/basic-demo";
const out = `${archive}/SpcMove`;
mkdirSync(out, { recursive: true });

/**
 * The name and numbers describe the shipped pose, not a new design. Each pose holds up and shows one
 * object (Pip a green tonic, Destiny a violet phone with signal arcs, the Shopkeeper a coin, the Courier
 * a parcel); the move is named for that object and aimed at one foe so the stance reads as an attack.
 *
 * The move goes in slot 1, not slot 0: the character editor exposes slots 1-200
 * (`packages/editor-ui/src/character-authoring-view.tsx`), and the format's slot 0 is not editable there
 * (docs/spec/formats/character.md#layout).
 */
const MOVES = [
  { role: "pip", file: "pip-tonic-toss.spc", name: "Tonic Toss", damage: 9, smpCost: 4, description: "Pip hurls a fizzing green tonic at one foe." },
  { role: "destiny", file: "destiny-signal-burst.spc", name: "Signal Burst", damage: 12, smpCost: 6, description: "Destiny fires a burst of violet signal from her phone at one foe." },
  { role: "townsperson-shopkeeper", file: "shopkeeper-coin-toss.spc", name: "Coin Toss", damage: 8, smpCost: 3, description: "The shopkeeper flicks a spinning coin at one foe." },
  { role: "townsperson-courier", file: "courier-parcel-drop.spc", name: "Parcel Drop", damage: 11, smpCost: 5, description: "The courier lobs a heavy parcel at one foe." },
];

const unwrap = (result) => {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};
const same = (a, b) => a.length === b.length && a.every((byte, index) => byte === b[index]);
function writeIfChanged(path, bytes) {
  let current;
  try { current = new Uint8Array(readFileSync(path)); } catch { current = null; }
  if (current !== null && same(current, bytes)) return false;
  writeFileSync(path, bytes);
  return true;
}

let written = 0;
for (const move of MOVES) {
  const moveBytes = unwrap(writeSpecialMove({
    ...createEmptySpecialMove(),
    minor: 2,
    name: move.name,
    damage: move.damage,
    smpCost: move.smpCost,
    targetSmpDrain: 0,
    usableInBattle: 0,
    usableFromMenu: 0,
    statusEffect: "",
    animation: "",
    description: move.description,
  }));
  if (writeIfChanged(`${out}/${move.file}`, moveBytes)) written += 1;

  const actorPath = `${archive}/Chrs/people/${move.role}.tem`;
  const character = unwrap(readCharacter(new BinaryReader(new Uint8Array(readFileSync(actorPath)), actorPath)));
  // Bind the first editor-visible slot. Clear slot 0 only when it still holds one of this family's moves (the
  // earlier slot-0 binding), so an unrelated move someone else stored there is never erased.
  const STARTER_FILES = new Set(MOVES.map((candidate) => candidate.file).concat("destiny-gem-burst.spc"));
  const slots = character.specialMoves.map((slot, index) => {
    if (index === 1) return { ...slot, file: move.file, minExp: 0, minLevel: 1, condVar: "", condValue: "" };
    if (index === 0 && STARTER_FILES.has(slot.file)) return { file: "", minExp: 0, minLevel: 0, condVar: "", condValue: "" };
    return slot;
  });
  const actorBytes = unwrap(writeCharacter({
    ...character,
    specialMoves: slots,
    specialMoveCategory: "Skills",
    hasSpecialMoves: 0,
  }));
  if (writeIfChanged(actorPath, actorBytes)) written += 1;
  console.log(`${move.role}: ${move.name} (${move.damage} FP, ${move.smpCost} SMP) -> SpcMove/${move.file}`);
}
console.log(`${MOVES.length} starter special moves bound; ${written} file(s) changed`);
