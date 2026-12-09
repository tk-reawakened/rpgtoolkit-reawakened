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

type CurationPayload =
  | { readonly ok: true; readonly message: TilesetCurationBridgeRequest }
  | { readonly ok: false; readonly action: string | null; readonly field: string };

const rejectCuration = (action: string | null, field: string): CurationPayload => ({ ok: false, action, field });
const acceptCuration = (value: CurationEnvelope, request: CurationRequest): CurationPayload => ({
  ok: true,
  message: { type: value.type, requestId: value.requestId, request },
});

function parseCurationPayload(value: CurationEnvelope): TilesetCurationBridgeRequest | null {
  const parsed = validateCurationPayload(value);
  return parsed.ok ? parsed.message : null;
}

/** Validate every field and report the action and field that failed, so a rejected request explains how to fix it. */
function validateCurationPayload(value: CurationEnvelope): CurationPayload {
  const request = value.request;
  if (!isRecord(request)) return rejectCuration(null, "request");
  switch (request.action) {
    case "open": {
      const path = request.path;
      return isProjectPath(path) && /\.(?:tst|iso|tkrtst)$/i.test(path) ? acceptCuration(value, { action: "open", path }) : rejectCuration("open", "path");
    }
    case "choose": {
      const pane = request.pane;
      if (pane !== "left" && pane !== "right") return rejectCuration("choose", "pane");
      const path = request.path;
      let chosenPath: string | null;
      if (path === null) chosenPath = null;
      else if (isProjectPath(path) && /\.(?:tst|iso|tkrtst)$/i.test(path)) chosenPath = path;
      else return rejectCuration("choose", "path");
      const discardDraft = request.discardDraft;
      return typeof discardDraft === "boolean" ? acceptCuration(value, { action: "choose", pane, path: chosenPath, discardDraft }) : rejectCuration("choose", "discardDraft");
    }
    case "select": {
      const pane = request.pane;
      if (pane !== "left" && pane !== "right") return rejectCuration("select", "pane");
      const index = request.index;
      let selected: number | null;
      if (index === null) selected = null;
      else if (isInteger(index, 1)) selected = index;
      else return rejectCuration("select", "index");
      return acceptCuration(value, { action: "select", pane, index: selected });
    }
    case "display": {
      const columns = request.columns;
      return isInteger(columns, 1) && columns <= 32 ? acceptCuration(value, { action: "display", columns }) : rejectCuration("display", "columns");
    }
    case "page": {
      const pane = request.pane;
      if (pane !== "left" && pane !== "right") return rejectCuration("page", "pane");
      const start = request.start;
      return isInteger(start) ? acceptCuration(value, { action: "page", pane, start }) : rejectCuration("page", "start");
    }
    case "insertion-preview-page": {
      const start = request.start;
      return isInteger(start) ? acceptCuration(value, { action: "insertion-preview-page", start }) : rejectCuration("insertion-preview-page", "start");
    }
    case "operate": {
      const operation = request.operation;
      if (!isRecord(operation)) return rejectCuration("operate", "operation");
      switch (operation.kind) {
        case "delete": case "blank": case "dedupe":
          return acceptCuration(value, { action: "operate", operation: { kind: operation.kind } });
        case "move": {
          const position = operation.position;
          return isInteger(position) ? acceptCuration(value, { action: "operate", operation: { kind: "move", position } }) : rejectCuration("operate.move", "position");
        }
        case "insert": {
          const position = operation.position;
          if (!isInteger(position)) return rejectCuration("operate.insert", "position");
          const newTilePath = operation.newTilePath;
          if (newTilePath !== null && !isNativeTilePath(newTilePath)) return rejectCuration("operate.insert", "newTilePath");
          return acceptCuration(value, { action: "operate", operation: { kind: "insert", position, newTilePath } });
        }
        case "duplicate": {
          const position = operation.position;
          if (!isInteger(position)) return rejectCuration("operate.duplicate", "position");
          const newTilePath = operation.newTilePath;
          return isNativeTilePath(newTilePath) ? acceptCuration(value, { action: "operate", operation: { kind: "duplicate", position, newTilePath } }) : rejectCuration("operate.duplicate", "newTilePath");
        }
        case "import-gph": {
          const position = operation.position;
          if (!isInteger(position)) return rejectCuration("operate.import-gph", "position");
          const wildcard = operation.wildcard;
          return typeof wildcard === "string" && wildcard.trim() !== "" ? acceptCuration(value, { action: "operate", operation: { kind: "import-gph", position, wildcard } }) : rejectCuration("operate.import-gph", "wildcard");
        }
        case "export-gph": {
          const destination = operation.destination;
          return isProjectPath(destination) && /\.gph$/i.test(destination) ? acceptCuration(value, { action: "operate", operation: { kind: "export-gph", destination } }) : rejectCuration("operate.export-gph", "destination");
        }
        default:
          return rejectCuration("operate", "kind");
      }
    }
    case "undo": case "redo": case "review": case "discard": case "cancel": case "recovery-list": case "accept-insertion": case "cancel-insertion":
      return acceptCuration(value, { action: request.action });
    case "confirm": {
      const reviewId = request.reviewId;
      if (typeof reviewId !== "string" || reviewId.length === 0) return rejectCuration("confirm", "reviewId");
      const acknowledgeIndices = request.acknowledgeIndices;
      if (typeof acknowledgeIndices !== "boolean") return rejectCuration("confirm", "acknowledgeIndices");
      const acknowledgeFootprint = request.acknowledgeFootprint;
      if (typeof acknowledgeFootprint !== "boolean") return rejectCuration("confirm", "acknowledgeFootprint");
      const acknowledgeNonAtomic = request.acknowledgeNonAtomic;
      if (typeof acknowledgeNonAtomic !== "boolean") return rejectCuration("confirm", "acknowledgeNonAtomic");
      return acceptCuration(value, { action: "confirm", reviewId, acknowledgeIndices, acknowledgeFootprint, acknowledgeNonAtomic });
    }
    case "recover": {
      const groupId = request.groupId;
      if (typeof groupId !== "string" || groupId.length === 0) return rejectCuration("recover", "groupId");
      const mode = request.mode;
      if (mode !== "remaining" && mode !== "inverse") return rejectCuration("recover", "mode");
      const repairPaths = request.repairPaths;
      if (!Array.isArray(repairPaths) || !repairPaths.every(isProjectPath)) return rejectCuration("recover", "repairPaths");
      const adoptPaths = request.adoptPaths;
      if (!Array.isArray(adoptPaths) || !adoptPaths.every(isProjectPath)) return rejectCuration("recover", "adoptPaths");
      return acceptCuration(value, { action: "recover", groupId, mode, repairPaths: [...repairPaths], adoptPaths: [...adoptPaths] });
    }
    case "history-review": {
      const source = request.source;
      if (!isRecord(source)) return rejectCuration("history-review", "source");
      if (source.kind === "timeline") {
        const entryId = source.entryId;
        return typeof entryId === "string" && entryId.length > 0
          ? acceptCuration(value, { action: "history-review", source: { kind: "timeline", entryId } })
          : rejectCuration("history-review", "entryId");
      }
      if (source.kind !== "checkpoint") return rejectCuration("history-review", "source.kind");
      const groupId = source.groupId;
      if (typeof groupId !== "string" || groupId.length === 0) return rejectCuration("history-review", "groupId");
      const path = source.path;
      let checkpointPath: string | null;
      if (path === null) checkpointPath = null;
      else if (isProjectPath(path)) checkpointPath = path;
      else return rejectCuration("history-review", "path");
      return acceptCuration(value, { action: "history-review", source: { kind: "checkpoint", groupId, path: checkpointPath } });
    }
    case "discard-accepted": {
      const path = request.path;
      return isProjectPath(path) ? acceptCuration(value, { action: "discard-accepted", path }) : rejectCuration("discard-accepted", "path");
    }
    default:
      return rejectCuration(null, "action");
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
  const message = validateCurationPayload(envelope);
  let result: PlatformResult<CurationSnapshot>;
  if (!message.ok) {
    result = platformError("invalid-request", message.action === null
      ? `The tileset curation request has a missing or invalid "${message.field}" field.`
      : `The tileset curation "${message.action}" request has a missing or invalid "${message.field}" field.`);
  } else if (port === undefined) result = platformError("unavailable", "This editor has no current owning-game curation session.");
  else {
    try { result = await port.dispatch(message.message.request, isCurrent); }
    catch (error) { result = platformError("unavailable", error instanceof Error ? error.message : String(error)); }
  }
  return isCurrent?.() === false ? null : { type: "tileset-curation-result", requestId: envelope.requestId, result };
}
