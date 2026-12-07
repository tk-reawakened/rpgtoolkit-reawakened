import { decodeBase64, parsePackManifest, type ContentCatalog, type ContentPack } from "./content-pack.ts";
import { BUNDLED_DEFERRED, BUNDLED_PACKS, BUNDLED_RELEASE, type BundledDeferred, type BundledPack } from "./bundled-content.generated.ts";

export type { BundledDeferred };

/**
 * Reads one deferred file from wherever the host keeps its content payload. The bytes are still checked against the
 * recorded size and SHA-256 by `verifyContentInstall`; this reader only delivers them, so it can be a same-origin fetch
 * in the browser or an extension asset read in VS Code.
 */
export type BundledPayloadReader = (entry: BundledDeferred) => Promise<Uint8Array | undefined>;

/** A bundled pack: the manifest is parsed once, and each file's bytes are decoded the first time they are read. */
function bundledPack(bundle: BundledPack, readPayload: BundledPayloadReader | undefined): ContentPack {
  const parsed = parsePackManifest(bundle.manifest);
  if (!parsed.ok) throw new Error(`The bundled pack is invalid: ${parsed.problems.join(" ")}`);
  const decoded = new Map<string, Uint8Array>();
  const deferred = new Set(Object.keys(bundle.deferred ?? {}));
  const pack: ContentPack = {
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
    deferred,
  };
  if (readPayload !== undefined && deferred.size > 0) {
    pack.readDeferred = (path) => {
      const entry = bundle.deferred?.[path];
      if (entry === undefined) return Promise.resolve(undefined);
      return readPayload({ pack: parsed.manifest.id, path, asset: `${parsed.manifest.id}/${path}`, bytes: entry.bytes, sha256: entry.sha256 });
    };
  }
  return pack;
}

/**
 * The content released with this editor (release-manifest.md): every pack the build embeds, plus the index of files too
 * large to embed that the host ships as a payload. `readPayload` is the host's own reader for those files; without one,
 * a deferred file reads as missing and verification refuses it rather than writing unverified bytes.
 */
export function createBundledCatalog(readPayload?: BundledPayloadReader): ContentCatalog {
  return { release: BUNDLED_RELEASE, packs: BUNDLED_PACKS.map((bundle) => bundledPack(bundle, readPayload)) };
}

/** The released catalog with no payload reader; embedded packs install normally, deferred files refuse until a host supplies one. */
export const BUNDLED_CATALOG: ContentCatalog = createBundledCatalog();

/** Every deferred file in this release, with the asset name the host ships it under. */
export const BUNDLED_DEFERRED_PAYLOADS: readonly BundledDeferred[] = BUNDLED_DEFERRED;
