import type { ArtworkOverride, ArtworkRecipe } from "@tk-reawakened/native-data";
import type { DecodedTexture, PixelPoint } from "@tk-reawakened/core";
import type { FileSystemService, ReadSignal } from "@tk-reawakened/platform-services";
import type { ApplyResult } from "./binary-document.ts";
import type { ArtworkEffect } from "./artwork-effects.ts";
import type { ArtworkSourceDocument } from "./artwork-source-document.ts";
import type { PixelRgba, TilesetArtTransformOperation } from "./tileset-art-tools.ts";

/** Half-open pixel rectangle in frame canvas coordinates. */
export type ArtworkPixelRect = readonly [x: number, y: number, width: number, height: number];
export interface ArtworkPixelTarget {
  readonly frameId: string;
  readonly layerId: string;
}
export type ArtworkPixelScope =
  | { readonly kind: "rectangle"; readonly rect: ArtworkPixelRect }
  | { readonly kind: "cells"; readonly rects: readonly ArtworkPixelRect[] };

const artworkPixelBasisBrand: unique symbol = Symbol("ArtworkPixelBasis");
const artworkPixelEffectHandleBrand: unique symbol = Symbol("ArtworkPixelEffectHandle");
/** Opaque capture token. It contains no public pixel or model access. */
export interface ArtworkPixelBasis { readonly [artworkPixelBasisBrand]: true }
/** Opaque, revision-bound prepared effect. It contains no public pixel or model access. */
export interface ArtworkPixelEffectHandle { readonly [artworkPixelEffectHandleBrand]: true }

export type ArtworkPixelOperation =
  | { readonly type: "stroke"; readonly tool: "pencil" | "eraser"; readonly points: readonly PixelPoint[]; readonly rgba: PixelRgba }
  | { readonly type: "shape"; readonly tool: "line" | "rectangle" | "rectangle-filled" | "ellipse" | "ellipse-filled"; readonly start: PixelPoint; readonly end: PixelPoint; readonly rgba: PixelRgba }
  | { readonly type: "fill" | "replace"; readonly seed: PixelPoint; readonly rgba: PixelRgba }
  | { readonly type: "move" | "copy"; readonly destination: PixelPoint }
  | { readonly type: "transform"; readonly operation: TilesetArtTransformOperation }
  | { readonly type: "clear" };

/** Native overlay takes a private captured target/scope instead of caller-owned mutable pixels. */
export type ArtworkPixelEffect = Exclude<ArtworkEffect, { readonly kind: "overlay" }> | {
  readonly kind: "overlay";
  readonly source: { readonly target: ArtworkPixelTarget; readonly scope: ArtworkPixelScope };
  readonly opacity: number;
};

export type ArtworkPixelResult<T> = { readonly ok: true } & T | { readonly ok: false; readonly message: string };
export type ArtworkPixelPreviewResult = ArtworkPixelResult<{
  readonly picture: DecodedTexture;
  readonly basis: ArtworkPixelBasis | null;
}>;
export type ArtworkPixelEffectPreviewResult = ArtworkPixelResult<{
  readonly picture: DecodedTexture;
  readonly handle: ArtworkPixelEffectHandle | null;
}>;

export interface ArtworkPixelAuthoring {
  preview(options: {
    readonly revision: number;
    readonly frameId: string;
    readonly layerId: string | null;
    readonly projection: "composite" | "cel";
  }, signal: ReadSignal): Promise<ArtworkPixelPreviewResult>;
  previewDraft(options: {
    readonly revision: number;
    readonly frameId: string;
    readonly recipe?: ArtworkRecipe | null;
    readonly overrides?: readonly ArtworkOverride[];
  }, signal: ReadSignal): Promise<ArtworkPixelPreviewResult>;
  sample(options: {
    readonly basis: ArtworkPixelBasis;
    readonly target: ArtworkPixelTarget;
    readonly point: PixelPoint;
  }, signal: ReadSignal): Promise<ArtworkPixelResult<{ readonly rgba: PixelRgba }>>;
  apply(options: {
    readonly basis: ArtworkPixelBasis;
    readonly target: ArtworkPixelTarget;
    readonly scope: ArtworkPixelScope;
    readonly operation: ArtworkPixelOperation;
  }, signal: ReadSignal): Promise<ApplyResult>;
  addLayer(options: {
    readonly revision: number;
    readonly layerId: string;
    readonly name: string;
  }, signal: ReadSignal): Promise<ApplyResult>;
  prepareEffect(options: {
    readonly basis: ArtworkPixelBasis;
    readonly target: ArtworkPixelTarget;
    readonly scope: ArtworkPixelScope;
    readonly effect: ArtworkPixelEffect;
    readonly projection: "composite" | "cel";
    readonly backupLayerId: string;
    readonly backupLayerName: string;
  }, signal: ReadSignal): Promise<ArtworkPixelEffectPreviewResult>;
  applyEffect(handle: ArtworkPixelEffectHandle, signal: ReadSignal): Promise<ApplyResult>;
  cancelEffect(handle: ArtworkPixelEffectHandle): void;
  dispose(): void;
}

export type ArtworkPixelFs = Pick<FileSystemService, "listProject" | "readProjectBounded">;
export interface CreateArtworkPixelAuthoringOptions { readonly fs: ArtworkPixelFs }

/** Bind pixel capture/authoring to this accepted artwork document; authority is not transferable. */
export type CreateArtworkPixelAuthoring = (
  document: ArtworkSourceDocument,
  options: CreateArtworkPixelAuthoringOptions,
) => ArtworkPixelAuthoring;
