import type { BinaryHistoryResource, BinaryHistoryRetention, Rejection } from "./binary-document.ts";

/** Private, replayable inventories avoid copying shared image inventories into every history entry. */
export class HistoryRetentionLedger {
  readonly #limits: readonly number[];
  readonly #used: number[];
  readonly #resources = new Map<object, { readonly charge: readonly number[]; references: number }>();

  constructor(limits: readonly number[]) {
    this.#limits = limits.slice();
    this.#used = limits.map(() => 0);
  }

  /** Calculate the replacement without releasing the redo branch until the command is accepted. */
  refuse(next: BinaryHistoryRetention, removed: Iterable<BinaryHistoryRetention>): Rejection | null {
    const used = this.#used.slice();
    const released = new Map<object, number>();
    for (const retention of removed) {
      addCharge(used, retention.charge, -1);
      for (const resource of distinctResources(retention)) {
        released.set(resource.identity, (released.get(resource.identity) ?? 0) + 1);
      }
    }
    for (const [identity, count] of released) {
      const held = this.#resources.get(identity);
      if (held !== undefined && held.references === count) addCharge(used, held.charge, -1);
    }
    addCharge(used, next.charge, 1);
    for (const resource of distinctResources(next)) {
      const held = this.#resources.get(resource.identity);
      if (held === undefined || held.references === (released.get(resource.identity) ?? 0)) {
        addCharge(used, resource.charge, 1);
      }
    }
    if (used.some((value, index) => value > this.#limits[index]!)) {
      return { reason: "invalid", message: "There is not enough retained history capacity for this edit. Nothing was changed or discarded." };
    }
    return null;
  }

  retain(retention: BinaryHistoryRetention): void {
    addCharge(this.#used, retention.charge, 1);
    for (const resource of distinctResources(retention)) {
      const held = this.#resources.get(resource.identity);
      if (held !== undefined) held.references += 1;
      else {
        this.#resources.set(resource.identity, { charge: resource.charge, references: 1 });
        addCharge(this.#used, resource.charge, 1);
      }
    }
  }

  release(retention: BinaryHistoryRetention): void {
    addCharge(this.#used, retention.charge, -1);
    for (const resource of distinctResources(retention)) {
      const held = this.#resources.get(resource.identity)!;
      held.references -= 1;
      if (held.references === 0) {
        this.#resources.delete(resource.identity);
        addCharge(this.#used, held.charge, -1);
      }
    }
  }

  find(predicate: (identity: object) => boolean): object | null {
    for (const identity of this.#resources.keys()) if (predicate(identity)) return identity;
    return null;
  }
}

function addCharge(total: number[], charge: readonly number[], direction: 1 | -1): void {
  for (let index = 0; index < total.length; index += 1) total[index] = total[index]! + direction * charge[index]!;
}

function* distinctResources(retention: BinaryHistoryRetention): Iterable<BinaryHistoryResource> {
  const seen = new Set<object>();
  for (const resource of retention.resources()) {
    if (seen.has(resource.identity)) continue;
    seen.add(resource.identity);
    yield resource;
  }
}
