export interface ProjectEntryValidationSnapshot {
  readonly mainPath: string;
  readonly digest: string;
  readonly generation: number;
}

/** Keeps an old main-file check from being reused or invalidated by a newer verification attempt. */
export class ProjectEntryValidation {
  private generation = 0;
  private value: ProjectEntryValidationSnapshot | null = null;

  begin(): number {
    this.value = null;
    return ++this.generation;
  }

  publish(generation: number, mainPath: string, digest: string): boolean {
    if (generation !== this.generation) return false;
    this.value = { mainPath, digest, generation };
    return true;
  }

  current(): ProjectEntryValidationSnapshot | null {
    return this.value;
  }

  matches(mainPath: string, digest: string, generation: number): boolean {
    const value = this.value;
    return value !== null && value.mainPath === mainPath && value.digest === digest && value.generation === generation;
  }

  invalidate(mainPath: string, digest: string, generation: number): boolean {
    if (!this.matches(mainPath, digest, generation)) return false;
    this.value = null;
    return true;
  }
}
