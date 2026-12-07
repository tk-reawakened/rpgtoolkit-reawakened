export interface PayloadIndexEntry {
  readonly pack: string;
  readonly path: string;
  readonly asset: string;
  readonly bytes: number;
  readonly sha256: string;
}
export interface PayloadIndex {
  readonly schema: string;
  readonly schemaVersion: number;
  readonly release: string;
  readonly files: readonly PayloadIndexEntry[];
}
export function readPayloadIndex(root: string): PayloadIndex;
export function payloadSourcePath(root: string, entry: PayloadIndexEntry): string;
export function copyPayloads(root: string, destination: string, buildRoot: string, options?: { readonly clear?: boolean }): readonly string[];
