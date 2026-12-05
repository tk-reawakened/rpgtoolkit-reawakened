import type { CurationRequest, CurationSnapshot, TilesetCurationPort } from "@tk-reawakened/editor-model";
import { platformError, type PlatformResult } from "@tk-reawakened/platform-services";

export interface TilesetCurationBridgeRequest {
  readonly type: "tileset-curation";
  readonly requestId: string;
  readonly request: CurationRequest;
}

export interface TilesetCurationBridgeResponse {
  readonly type: "tileset-curation-result";
  readonly requestId: string;
  readonly result: PlatformResult<CurationSnapshot>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isProjectPath = (value: unknown): value is string => typeof value === "string" && value.length > 0
  && !value.startsWith("/") && !value.includes("\\") && value.split("/").every((part) => part !== "" && part !== "." && part !== "..");
const isInteger = (value: unknown, minimum = 1): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= minimum;
const isNativeTilePath = (value: unknown): value is string => isProjectPath(value) && /\.tkrtle$/i.test(value);

interface CurationEnvelope {
  readonly type: "tileset-curation";
  readonly requestId: string;
  readonly request: unknown;
}

function curationEnvelope(value: unknown): CurationEnvelope | null {
  return isRecord(value) && value.type === "tileset-curation" && typeof value.requestId === "string" && value.requestId.length > 0
    ? { type: value.type, requestId: value.requestId, request: value.request } : null;
}

/** Runtime validation for untrusted VS Code webview messages; TypeScript declarations are not a boundary check. */
export function parseTilesetCurationBridgeRequest(value: unknown): TilesetCurationBridgeRequest | null {
  const envelope = curationEnvelope(value);
  return envelope === null ? null : parseCurationPayload(envelope);
}

function parseCurationPayload(value: CurationEnvelope): TilesetCurationBridgeRequest | null {
  if (!isRecord(value.request)) return null;
  const request = value.request;
  switch (request.action) {
    case "open":
      return isProjectPath(request.path) && /\.(?:tst|iso|tkrtst)$/i.test(request.path) ? { type: value.type, requestId: value.requestId, request: { action: "open", path: request.path } } : null;
    case "choose":
      return (request.pane === "left" || request.pane === "right") && (request.path === null || (isProjectPath(request.path) && /\.(?:tst|iso|tkrtst)$/i.test(request.path))) && typeof request.discardDraft === "boolean"
        ? { type: value.type, requestId: value.requestId, request: { action: "choose", pane: request.pane, path: request.path, discardDraft: request.discardDraft } } : null;
    case "select":
      return (request.pane === "left" || request.pane === "right") && (request.index === null || isInteger(request.index, 1))
        ? { type: value.type, requestId: value.requestId, request: { action: "select", pane: request.pane, index: request.index } } : null;
    case "display":
      return isInteger(request.columns, 1) && request.columns <= 32 ? { type: value.type, requestId: value.requestId, request: { action: "display", columns: request.columns } } : null;
    case "page":
      return (request.pane === "left" || request.pane === "right") && isInteger(request.start)
        ? { type: value.type, requestId: value.requestId, request: { action: "page", pane: request.pane, start: request.start } } : null;
    case "insertion-preview-page":
      return isInteger(request.start)
        ? { type: value.type, requestId: value.requestId, request: { action: "insertion-preview-page", start: request.start } } : null;
    case "operate": {
      if (!isRecord(request.operation)) return null;
      const operation = request.operation;
      if (operation.kind === "delete" || operation.kind === "blank" || operation.kind === "dedupe") return { type: value.type, requestId: value.requestId, request: { action: "operate", operation: { kind: operation.kind } } };
      if (operation.kind === "move" && isInteger(operation.position, 1)) return { type: value.type, requestId: value.requestId, request: { action: "operate", operation: { kind: "move", position: operation.position } } };
      if (operation.kind === "insert" && isInteger(operation.position) && (operation.newTilePath === null || isNativeTilePath(operation.newTilePath))) return { type: value.type, requestId: value.requestId, request: { action: "operate", operation: { kind: "insert", position: operation.position, newTilePath: operation.newTilePath } } };
      if (operation.kind === "duplicate" && isInteger(operation.position) && isNativeTilePath(operation.newTilePath)) return { type: value.type, requestId: value.requestId, request: { action: "operate", operation: { kind: "duplicate", position: operation.position, newTilePath: operation.newTilePath } } };
      if (operation.kind === "import-gph" && isInteger(operation.position) && typeof operation.wildcard === "string" && operation.wildcard.trim() !== "") return { type: value.type, requestId: value.requestId, request: { action: "operate", operation: { kind: "import-gph", position: operation.position, wildcard: operation.wildcard } } };
      if (operation.kind === "export-gph" && isProjectPath(operation.destination) && /\.gph$/i.test(operation.destination)) return { type: value.type, requestId: value.requestId, request: { action: "operate", operation: { kind: "export-gph", destination: operation.destination } } };
      return null;
    }
    case "undo": case "redo": case "review": case "discard": case "cancel": case "recovery-list": case "accept-insertion": case "cancel-insertion":
      return { type: value.type, requestId: value.requestId, request: { action: request.action } };
    case "confirm":
      return typeof request.reviewId === "string" && request.reviewId.length > 0 && typeof request.acknowledgeIndices === "boolean" && typeof request.acknowledgeFootprint === "boolean" && typeof request.acknowledgeNonAtomic === "boolean"
        ? { type: value.type, requestId: value.requestId, request: { action: "confirm", reviewId: request.reviewId, acknowledgeIndices: request.acknowledgeIndices, acknowledgeFootprint: request.acknowledgeFootprint, acknowledgeNonAtomic: request.acknowledgeNonAtomic } } : null;
    case "recover":
      return typeof request.groupId === "string" && request.groupId.length > 0 && (request.mode === "remaining" || request.mode === "inverse") && Array.isArray(request.repairPaths) && request.repairPaths.every(isProjectPath) && Array.isArray(request.adoptPaths) && request.adoptPaths.every(isProjectPath)
        ? { type: value.type, requestId: value.requestId, request: { action: "recover", groupId: request.groupId, mode: request.mode, repairPaths: [...request.repairPaths], adoptPaths: [...request.adoptPaths] } } : null;
    case "history-review":
      if (!isRecord(request.source)) return null;
      if (request.source.kind === "timeline" && typeof request.source.entryId === "string" && request.source.entryId.length > 0) {
        return { type: value.type, requestId: value.requestId, request: { action: "history-review", source: { kind: "timeline", entryId: request.source.entryId } } };
      }
      return request.source.kind === "checkpoint" && typeof request.source.groupId === "string" && request.source.groupId.length > 0
        && (request.source.path === null || isProjectPath(request.source.path))
        ? { type: value.type, requestId: value.requestId, request: { action: "history-review", source: { kind: "checkpoint", groupId: request.source.groupId, path: request.source.path } } }
        : null;
    case "discard-accepted":
      return isProjectPath(request.path) ? { type: value.type, requestId: value.requestId, request: { action: "discard-accepted", path: request.path } } : null;
    default:
      return null;
  }
}

/** Dispatch only validated requests and translate host exceptions into an honest platform error response. */
export async function handleTilesetCurationBridgeRequest(
  value: unknown,
  port: TilesetCurationPort | undefined,
  isCurrent: (() => boolean) | null = null,
): Promise<TilesetCurationBridgeResponse | null> {
  const envelope = curationEnvelope(value);
  if (envelope === null || isCurrent?.() === false) return null;
  const message = parseCurationPayload(envelope);
  let result: PlatformResult<CurationSnapshot>;
  if (message === null) result = platformError("invalid-request", "The tileset curation request is missing required fields or has invalid values.");
  else if (port === undefined) result = platformError("unavailable", "This editor has no current owning-game curation session.");
  else {
    try { result = await port.dispatch(message.request, isCurrent); }
    catch (error) { result = platformError("unavailable", error instanceof Error ? error.message : String(error)); }
  }
  return isCurrent?.() === false ? null : { type: "tileset-curation-result", requestId: envelope.requestId, result };
}
