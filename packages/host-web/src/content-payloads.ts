import { BUNDLED_DEFERRED_PAYLOADS, STARTER_DEFINITIONS, createBundledCatalog, startersWithTitle, type BundledDeferred, type BundledPayloadReader, type StarterDefinition } from "@tk-reawakened/editor-model";

/**
 * Read a released pack's deferred files from this host's same-origin payload directory. The build copies them under
 * `dist/content/<asset>` and the service worker precaches them, so an installed editor reads them with no network.
 */
export function createFetchPayloadReader(baseUrl = "./dist/content/", fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)): BundledPayloadReader {
  return async (entry: BundledDeferred) => {
    try {
      const response = await fetchImpl(`${baseUrl}${entry.asset}`);
      if (!response.ok) return undefined;
      return new Uint8Array(await response.arrayBuffer());
    } catch {
      return undefined;
    }
  };
}

/** The starter catalogue this host offers: the built-in items, with the Demo also carrying the title screen when its payload is shipped. */
export function webStarterDefinitions(baseUrl?: string, fetchImpl?: typeof fetch): readonly StarterDefinition[] {
  if (BUNDLED_DEFERRED_PAYLOADS.length === 0) return STARTER_DEFINITIONS;
  return startersWithTitle(createBundledCatalog(createFetchPayloadReader(baseUrl, fetchImpl)));
}
