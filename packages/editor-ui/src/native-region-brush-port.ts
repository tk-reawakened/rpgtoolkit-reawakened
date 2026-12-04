import type { ApplyResult, NativeRegionBrush, NativeRegionBrushCreation } from "@tk-reawakened/editor-model";
import type { PlatformResult, ReadSignal } from "@tk-reawakened/platform-services";
import type { BrowserSession } from "./brush.ts";

export interface NativeRegionBrushCreateRequest {
  readonly frameId: string;
  readonly regionId: string;
  readonly fileName: string;
  readonly expectedRevision: number;
}

/** Bound to one source document and project; selection never paints a scene. */
export interface NativeRegionBrushAuthoring {
  revision(): number;
  create(request: NativeRegionBrushCreateRequest, signal: ReadSignal): Promise<PlatformResult<NativeRegionBrushCreation>>;
  select(tilesetPath: string, signal: ReadSignal): Promise<PlatformResult<void>>;
}

export interface NativeRegionBrushSelection {
  readonly token: string;
  readonly brush: NativeRegionBrush;
}
export interface NativeRegionBrushStampRequest {
  readonly token: string;
  readonly tilesetPath: string;
  readonly floor: string;
  readonly x: number;
  readonly y: number;
  readonly expectedRevision: number;
}

export type NativeBrushStampSignal = ReadSignal;
/** The receiver retains the resolved graph; a message never supplies trusted native tile cells. */
export interface NativeSceneBrushPort {
  readonly session: BrowserSession;
  revision(): number;
  /** Local document revisions publish synchronously. A stamp commit identifies its originating signal. */
  subscribeRevision?(listener: (stampSignal: NativeBrushStampSignal | null) => void): () => void;
  prepare(tilesetPath: string, signal: ReadSignal): Promise<PlatformResult<NativeRegionBrushSelection>>;
  stamp(request: NativeRegionBrushStampRequest, signal: ReadSignal): Promise<ApplyResult>;
}
