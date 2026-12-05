import type { CheckpointGroup, CurationRequest } from "@tk-reawakened/editor-model";

type CurationOwner = NonNullable<CheckpointGroup["curationOwner"]>;

/** The shared recovery view chooses the saved version; the host opens its original game's curator. */
export type OpenCurationReview = (owner: CurationOwner, request: Extract<CurationRequest, { action: "history-review" | "recover" }>) => Promise<string | null>;

export function originalCurationOwner(path: string, groups: readonly { readonly owner: CurationOwner }[]): CurationOwner {
  const owner = groups[0]?.owner;
  if (owner === undefined || groups.some((group) => group.owner.mainPath !== owner.mainPath || group.owner.projectFolder !== owner.projectFolder)) {
    throw new Error(`${path} does not have one unambiguous original game in curation history.`);
  }
  return owner;
}
