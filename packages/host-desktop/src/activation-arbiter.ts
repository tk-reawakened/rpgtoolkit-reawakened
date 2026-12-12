export interface ActivationRequest {
  readonly order: number;
  readonly candidateId: string;
}

export type ActivationOutcome<T> =
  | { readonly kind: "ready"; readonly value: T }
  | { readonly kind: "rejected" }
  | { readonly kind: "invalid"; readonly value: T };

/** Orders concurrent activation attempts without allowing an invalid newer candidate to cancel a valid one. */
export class ActivationArbiter {
  private nextOrder = 0;
  private committedOrder = 0;
  private readonly pending = new Map<number, string>();
  private readonly waiters = new Set<() => void>();

  begin(candidateId: string): ActivationRequest {
    const request = { order: ++this.nextOrder, candidateId };
    this.pending.set(request.order, request.candidateId);
    return request;
  }

  isPending(request: ActivationRequest): boolean {
    return this.pending.get(request.order) === request.candidateId;
  }

  isSuperseded(request: ActivationRequest): boolean {
    return this.committedOrder > request.order;
  }

  async waitForTurn(request: ActivationRequest): Promise<boolean> {
    while (this.isPending(request) && this.committedOrder <= request.order && this.hasLaterRequest(request.order)) {
      await new Promise<void>((resolve) => this.waiters.add(resolve));
    }
    return this.isPending(request) && this.committedOrder <= request.order;
  }

  commit(request: ActivationRequest): boolean {
    if (!this.isPending(request) || this.committedOrder > request.order || this.hasLaterRequest(request.order)) return false;
    this.committedOrder = request.order;
    this.wakeWaiters();
    return true;
  }

  invalidateCandidate(candidateId: string): void {
    let changed = false;
    for (const [order, pendingCandidateId] of this.pending) {
      if (pendingCandidateId !== candidateId) continue;
      this.pending.delete(order);
      changed = true;
    }
    if (changed) this.wakeWaiters();
  }

  async run<T>(
    request: ActivationRequest,
    reread: () => Promise<T>,
    acceptable: (value: T) => boolean,
    stillCurrent: () => boolean,
  ): Promise<ActivationOutcome<T>> {
    while (true) {
      if (!await this.waitForTurn(request) || !this.isPending(request) || this.isSuperseded(request) || !stillCurrent()) {
        return { kind: "rejected" };
      }
      if (this.hasLaterRequest(request.order)) continue;

      const requestOrderAtReadStart = this.nextOrder;
      const value = await reread();
      if (!this.isPending(request) || this.isSuperseded(request) || !stillCurrent()) return { kind: "rejected" };
      if (this.nextOrder > requestOrderAtReadStart) continue;
      if (!acceptable(value)) return { kind: "invalid", value };
      if (this.commit(request)) return { kind: "ready", value };
      if (!this.isPending(request) || this.isSuperseded(request)) return { kind: "rejected" };
    }
  }

  finish(request: ActivationRequest): void {
    if (!this.isPending(request)) return;
    this.pending.delete(request.order);
    this.wakeWaiters();
  }

  private hasLaterRequest(order: number): boolean {
    for (const pendingOrder of this.pending.keys()) {
      if (pendingOrder > order) return true;
    }
    return false;
  }

  private wakeWaiters(): void {
    for (const wake of this.waiters) wake();
    this.waiters.clear();
  }
}
