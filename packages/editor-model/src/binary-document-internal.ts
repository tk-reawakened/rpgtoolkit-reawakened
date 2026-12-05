import type { BinaryDocument } from "./binary-document.ts";

interface BinaryDocumentAccess {
  readonly read: (revision: number) => { readonly ok: true; readonly value: unknown } | { readonly ok: false };
  readonly find: (predicate: (identity: object) => boolean) => object | null;
}

/** Private capabilities are not properties discoverable on a public document. */
const accessByDocument = new WeakMap<object, BinaryDocumentAccess>();

export function registerBinaryDocumentAccess(document: object, access: BinaryDocumentAccess): void {
  accessByDocument.set(document, access);
}

export function readBinaryDocumentModel<Model, Command, Fields extends object, HistoryCommand, Value>(
  document: BinaryDocument<Model, Command, Fields, HistoryCommand>,
  revision: number,
  read: (model: Model) => Value,
): { readonly ok: true; readonly value: Value } | { readonly ok: false } {
  const current = accessByDocument.get(document)!.read(revision);
  // The constructor registers this document's Model; the map erases only that generic type.
  return current.ok ? { ok: true, value: read(current.value as Model) } : current;
}

export function findBinaryDocumentRetainedResource<Model, Command, Fields extends object, HistoryCommand>(
  document: BinaryDocument<Model, Command, Fields, HistoryCommand>,
  predicate: (identity: object) => boolean,
): object | null {
  return accessByDocument.get(document)!.find(predicate);
}
