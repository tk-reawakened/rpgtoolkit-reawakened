/** Source-preserving paint-layer insertion for native artwork (docs/spec/formats/native-artwork-source.md). */
import { isMap, isSeq, parseDocument } from "yaml";
import { readArtworkSource, type ArtworkLayer, type ArtworkSourceEditResult } from "./artwork-source.ts";
import { appendSourceSequenceItem, applySplices } from "./splice.ts";

/** Add one fresh ordinary layer without regenerating any existing authored YAML. */
export function insertArtworkSourceLayer(source: string, layer: ArtworkLayer): ArtworkSourceEditResult {
  const parsed = readArtworkSource(source);
  if (!parsed.ok) return parsed;
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(layer.id) || layer.name.trim() === "" || typeof layer.visible !== "boolean" || !Number.isInteger(layer.opacity) || layer.opacity < 0 || layer.opacity > 255) {
    return { ok: false, problems: [{ kind: "edit", path: "layers", message: "The new artwork layer has invalid fields.", line: null }] };
  }
  if (parsed.artwork.layers.length >= 128) return { ok: false, problems: [{ kind: "edit", path: "layers", message: "The artwork source already has the maximum 128 layers.", line: null }] };
  if ([...parsed.artwork.layers.map(({ id }) => id), ...parsed.artwork.retired.layers].includes(layer.id)) {
    return { ok: false, problems: [{ kind: "edit", path: "layers", message: `Layer ID ${layer.id} is active or retired.`, line: null }] };
  }
  const document = parseDocument(source, { version: "1.2", schema: "core" });
  const root = document.contents;
  const list = isMap(root) ? root.get("layers", true) : null;
  const splice = isSeq(list) ? appendSourceSequenceItem(source, list, {
    id: layer.id, name: layer.name, visible: layer.visible, opacity: layer.opacity,
  }) : null;
  if (splice === null) return { ok: false, problems: [{ kind: "edit", path: "layers", message: "The artwork layer list cannot be safely located.", line: null }] };
  const edited = applySplices(source, [splice]);
  const checked = readArtworkSource(edited);
  return checked.ok ? { ok: true, text: edited } : { ok: false, problems: checked.problems };
}
