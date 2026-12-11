import { readFileSync } from "node:fs";
import { BinaryReader, readAnimation, readBoard, readItem, writeBoard } from "@tk-reawakened/core";
import { buildNewBoard } from "@tk-reawakened/editor-model";
import { boardObjectsProofFiles, OBJECTS_BOARD, OBJECTS_ITEM } from "./board-objects-proof.ts";

/**
 * Story 30.7 (#2984): the authored fixture for the connected board-authoring journey. It is the object proof's board
 * plus one losslessly recognised `send(...)` exit and a destination board, so one journey can paint, shape, select an
 * overlap, visit a shared item and source, edit an exit, set the atmosphere, save, reopen and run the real board test.
 * The example game supplies the tileset, character and main file; these are small authored files only (G7).
 */
export const JOURNEY_BOARD = "Game/Example/Boards/journey.brd";
export const JOURNEY_DESTINATION = "Game/Example/Boards/journey-hall.brd";
export const JOURNEY_ITEM = OBJECTS_ITEM;
export const JOURNEY_PROGRAM = "Game/Example/Prg/objects-link.prg";
export const JOURNEY_TILESET = "Game/Example/Tiles/village.tst";
export const JOURNEY_CHARACTER = "Game/Example/Chrs/ada.tem";
export const JOURNEY_EXIT_SOURCE = 'send("journey-hall.brd", 1, 1, 1)';

/** The authored files the journey adds to `docs/spec/examples/game`; callers supply the example game itself. */
export function boardJourneyFiles(): readonly { readonly path: string; readonly bytes: Uint8Array }[] {
  const objects = boardObjectsProofFiles();
  const source = objects.find((file) => file.path === OBJECTS_BOARD);
  const item = objects.find((file) => file.path === OBJECTS_ITEM);
  const animation = objects.find((file) => file.path === "Game/Example/Misc/objects-rest.anm");
  const bitmap = objects.find((file) => file.path === "Game/Example/Bitmap/objects.bmp");
  const program = objects.find((file) => file.path === JOURNEY_PROGRAM);
  if (source === undefined || item === undefined || animation === undefined || bitmap === undefined || program === undefined) {
    throw new Error("The authored board-object fixture is incomplete");
  }
  const parsed = readBoard(new BinaryReader(source.bytes));
  if (!parsed.ok) throw new Error(parsed.error.message);
  const fileProgram = parsed.value.programs[1];
  const emptyProgram = parsed.value.programs[0];
  if (fileProgram === undefined || emptyProgram === undefined) throw new Error("The authored board has no reusable program slots");
  // The send() region is separate from the file-backed program so the journey can visit a real program source and
  // still edit a recognised exit without the overlap chooser offering two identical labels.
  const written = writeBoard({
    ...parsed.value,
    sprites: parsed.value.sprites.map((sprite, index) => index === 1 ? { ...sprite, x: 64, y: 96 } : sprite),
    images: parsed.value.images.map((image, index) => index === 1 ? { ...image, left: 64, top: 64 } : image),
    programs: [
      emptyProgram,
      fileProgram,
      {
        ...fileProgram,
        program: JOURNEY_EXIT_SOURCE,
        handle: "journey exit",
        points: [{ x: 128, y: 160 }, { x: 224, y: 160 }, { x: 224, y: 224 }, { x: 128, y: 224 }],
      },
    ],
    properties: { ...parsed.value.properties, backgroundImage: "", start: { x: 2, y: 2, layer: 1 } },
  });
  if (!written.ok) throw new Error(written.error.message);
  const destination = buildNewBoard({ name: "journey-hall", coordSystem: "2d", pixelCoordinates: false, width: 8, height: 8, layers: 2, backgroundImage: "", template: null });
  if (!destination.ok) throw new Error(destination.message);
  const hall = readBoard(new BinaryReader(destination.bytes));
  if (!hall.ok) throw new Error(hall.error.message);
  const hallWritten = writeBoard({ ...hall.value, properties: { ...hall.value.properties, start: { x: 2, y: 2, layer: 1 } } });
  if (!hallWritten.ok) throw new Error(hallWritten.error.message);
  // Read the shared item and animation once, so a corrupt example fails here rather than mid-journey.
  if (!readItem(new BinaryReader(item.bytes)).ok) throw new Error("The journey item could not be read");
  if (!readAnimation(new BinaryReader(animation.bytes)).ok) throw new Error("The journey animation could not be read");
  return [
    { path: JOURNEY_BOARD, bytes: written.value },
    { path: JOURNEY_DESTINATION, bytes: hallWritten.value },
    { path: JOURNEY_ITEM, bytes: item.bytes.slice() },
    { path: "Game/Example/Misc/objects-rest.anm", bytes: animation.bytes.slice() },
    { path: "Game/Example/Bitmap/objects.bmp", bytes: bitmap.bytes.slice() },
    { path: JOURNEY_PROGRAM, bytes: program.bytes.slice() },
    { path: "Game/Example/Prg/journey-note.prg", bytes: new TextEncoder().encode("// A board thread keeps the entry program distinct.\nend()\n") },
  ];
}

/** The example game that supplies the main file, tileset and party character. */
export function journeyExampleGameRoot(): string {
  return new URL("../../docs/spec/examples/game", import.meta.url).pathname;
}

/** The example game's main file bytes. */
export function journeyMainBytes(): Uint8Array {
  return new Uint8Array(readFileSync(new URL("../../docs/spec/examples/game/Main/example.gam", import.meta.url)));
}
