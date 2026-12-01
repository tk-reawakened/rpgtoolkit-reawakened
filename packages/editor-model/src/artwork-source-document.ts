import { err, ok, utf8Decode, utf8Encode, type Result } from "@tk-reawakened/core";
import { readArtworkSource, replaceArtworkCelWithEffect, setArtworkSourceProperty, type ArtworkSource } from "@tk-reawakened/native-data";
import { createBinaryDocument, openBinaryDocument, type DocumentCodec, type DocumentStorage, type EditorDocument, type OpenResult as GenericOpenResult, type Rejection, type DocumentSnapshot } from "./binary-document.ts";
import type { DocumentIdentity } from "./identity.ts";

export type ArtworkSourceCommand =
  | { readonly type: "set-artwork-source-property"; readonly collection: "layers" | "regions" | "frames"; readonly recordId: string; readonly property: string; readonly value: string | number | boolean }
  | { readonly type: "apply-artwork-cel-effect"; readonly frameId: string; readonly layerId: string; readonly original: string; readonly png: string };
export interface ArtworkSourceModel { readonly text: string; readonly artwork: ArtworkSource }
export type ArtworkSourceSnapshot = DocumentSnapshot<ArtworkSourceCommand> & { readonly artwork: ArtworkSource; readonly revision: number };
export type ArtworkSourceDocument = EditorDocument<ArtworkSourceSnapshot, ArtworkSourceCommand>;
export type ArtworkSourceOpenResult = GenericOpenResult<ArtworkSourceDocument>;

function read(bytes: Uint8Array, path: string): Result<ArtworkSourceModel> {
  let source: string;
  try { source = utf8Decode(bytes); }
  catch { return err({ offset: 0, section: "docs/spec/formats/native-artwork-source.md#stamp-path-identity-and-records", message: `Invalid UTF-8 in artwork source ${path}; the file was not opened.` }); }
  const parsed = readArtworkSource(source);
  return parsed.ok ? ok({ text: source, artwork: parsed.artwork }) : err({ offset: 0, section: "docs/spec/formats/native-artwork-source.md#structural-schema", message: parsed.problems.map((problem) => `${problem.path}${problem.line === null ? "" : ` (line ${problem.line})`}: ${problem.message}`).join("\n") });
}
const write = (model: ArtworkSourceModel): Result<Uint8Array> => ok(utf8Encode(model.text));
function isCommand(value: unknown): value is ArtworkSourceCommand {
  if (typeof value !== "object" || value === null) return false;
  const command = value as Record<string, unknown>;
  if (command.type === "apply-artwork-cel-effect") {
    return typeof command.frameId === "string" && typeof command.layerId === "string"
      && typeof command.original === "string" && typeof command.png === "string";
  }
  return command.type === "set-artwork-source-property"
    && (command.collection === "layers" || command.collection === "regions" || command.collection === "frames")
    && typeof command.recordId === "string" && command.recordId.length > 0
    && typeof command.property === "string" && command.property.length > 0
    && (typeof command.value === "string" || typeof command.value === "number" || typeof command.value === "boolean");
}
function edit(model: ArtworkSourceModel, command: ArtworkSourceCommand): ArtworkSourceModel | null {
  if (command.type === "apply-artwork-cel-effect") {
    const cel = model.artwork.frames.find((frame) => frame.id === command.frameId)?.cels.find((item) => item.layer === command.layerId);
    if (cel?.png !== command.original) return null;
    const result = replaceArtworkCelWithEffect(model.text, command.frameId, command.layerId, command.png);
    if (!result.ok) return null;
    const parsed = readArtworkSource(result.text);
    return parsed.ok ? { text: result.text, artwork: parsed.artwork } : null;
  }
  const index = model.artwork[command.collection].findIndex((record) => record.id === command.recordId);
  if (index < 0) return null;
  const result = setArtworkSourceProperty(model.text, [command.collection, index, command.property], command.value);
  if (!result.ok) return null;
  const parsed = readArtworkSource(result.text);
  return parsed.ok ? { text: result.text, artwork: parsed.artwork } : null;
}
const codec: DocumentCodec<ArtworkSourceModel, ArtworkSourceCommand, { readonly artwork: ArtworkSource; readonly revision: number }> = {
  kind: "artwork-source",
  read,
  write,
  readOnlyReason: () => null,
  isCommand,
  apply: (model, command) => edit(model, command) ?? model,
  label: (command) => command.type === "apply-artwork-cel-effect" ? "Apply artwork cel effect" : "Edit artwork source property",
  refuse: (next, command, previous): Rejection | null => {
    if (!isCommand(command)) return { reason: "invalid", message: "Invalid artwork source command." };
    if (next.text !== previous.text) return null;
    return { reason: "invalid", message: command.type === "apply-artwork-cel-effect"
      ? "The cel changed, the artwork layer limit was reached, or the effect makes no change."
      : "The artwork source property change is invalid or makes no change." };
  },
  summary: (model) => `Artwork source: ${model.artwork.frames.length} frames, ${model.artwork.layers.length} layers`,
  fields: (model, revision) => ({ artwork: model.artwork, revision: revision ?? 0 }),
};
export const artworkSourceCodec = codec;
export function openArtworkSourceDocument(storage: DocumentStorage, identity: DocumentIdentity): Promise<ArtworkSourceOpenResult> {
  return openBinaryDocument(codec, storage, identity);
}
export function createArtworkSourceDocument(storage: DocumentStorage, identity: DocumentIdentity, bytes: Uint8Array): ArtworkSourceOpenResult {
  return createBinaryDocument(codec, storage, identity, bytes);
}
