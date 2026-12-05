import { decodeBase64, parsePackManifest, type ContentCatalog, type ContentPack } from "./content-pack.ts";
import { BUNDLED_PACKS, BUNDLED_RELEASE, type BundledPack } from "./bundled-content.generated.ts";

/** A bundled pack: the manifest is parsed once, and each file's bytes are decoded the first time they are read. */
function bundledPack(bundle: BundledPack): ContentPack {
  const parsed = parsePackManifest(bundle.manifest);
  if (!parsed.ok) throw new Error(`The bundled pack is invalid: ${parsed.problems.join(" ")}`);
  const decoded = new Map<string, Uint8Array>();
  return {
    manifest: parsed.manifest,
    read(path) {
      const known = decoded.get(path);
      if (known !== undefined) return known;
      const encoded = bundle.files[path];
      if (encoded === undefined) return undefined;
      const bytes = decodeBase64(encoded);
      decoded.set(path, bytes);
      return bytes;
    },
  };
}

/**
 * The content released with this editor (release-manifest.md): every pack the build embeds. The bytes are the committed
 * `content/` tree, embedded by `tools/content/generate.mjs`, so every host copies from the same source with no network.
 */
export const BUNDLED_CATALOG: ContentCatalog = { release: BUNDLED_RELEASE, packs: BUNDLED_PACKS.map(bundledPack) };
