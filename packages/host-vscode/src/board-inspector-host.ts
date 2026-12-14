import * as vscode from "vscode";
import { lockedBoardGuideEdit, type BoardDocumentSnapshot, type VisitSnapshot } from "@tk-reawakened/editor-model";
import type { BoardInspectorState } from "@tk-reawakened/editor-ui";
import { isInspectorAction, isInspectorState, sameInspectorTarget, type BoardCanvasMessage, type BoardCanvasRequest, type BoardShelfMessage, type BoardShelfPayload, type BoardShelfRequest } from "./board-inspector-wire.ts";
import type { GameDocument } from "./custom-editor.ts";
import { handleEditorHostRequest, isEditorHostRequest, type BridgeMessage } from "./document-bridge.ts";

export const BOARD_INSPECTOR_VIEW = "tkr.boardInspector";
const CLOSED = "The original board view has closed. Nothing was changed.";
const CHANGED = "The original board or selection changed. Nothing was changed.";
const LOCKED = "This object's guide is locked in the originating view. Nothing was changed.";
const EMPTY_VISITS: VisitSnapshot = { stack: [], canReturn: false };

interface BoardRoute {
  readonly id: number;
  readonly document: GameDocument<vscode.Uri>;
  readonly panel: vscode.WebviewPanel;
  state: BoardInspectorState | null;
}

/** The active canvas and editable origin are two different things. The native tab picks the former; an unrepeatable
 * panel number, never just its URI, names the latter. A shelf operation cannot gain a new target through focus. */
export function registerBoardInspector(context: vscode.ExtensionContext, html: (webview: vscode.Webview) => string) {
  const routes = new Map<number, BoardRoute>();
  const pending = new Map<number, { readonly route: BoardRoute; readonly shelfRequest: number; readonly session: string }>();
  let nextView = 0;
  let nextAction = 0;
  let shelf: vscode.WebviewView | null = null;
  let session: string | null = null;
  let active: BoardRoute | null = null;
  let detachVisits: () => void = () => undefined;
  const participants = new Map<BoardRoute, () => void>();
  const detachParticipants = (): void => {
    for (const detach of participants.values()) detach();
    participants.clear();
  };
  const post = (message: BoardShelfPayload, to = session): PromiseLike<boolean> =>
    to !== null && to === session && shelf?.visible === true
      ? shelf.webview.postMessage({ ...message, session: to } satisfies BoardShelfMessage)
      : Promise.resolve(false);
  const packet = (route: BoardRoute, value: BridgeMessage, to = session): PromiseLike<boolean> =>
    post({ type: "board-shelf-document", view: route.id, packet: value }, to);
  const publish = (refresh = false): void => {
    void post({ type: "board-shelf-context", view: active?.id ?? null, state: active?.state ?? null, visits: active?.document.visits.getSnapshot() ?? EMPTY_VISITS, ...(refresh ? { refresh: true } : {}) });
  };
  const updateFocus = (): void => {
    const group = vscode.window.tabGroups.activeTabGroup;
    const input = group.activeTab?.input;
    const uri = input instanceof vscode.TabInputCustom && input.viewType === "tkr.board" ? input.uri.toString() : null;
    // In the tool view itself, a custom panel may no longer have DOM focus. The workbench still knows which
    // group has the selected tab; its column distinguishes two live views of the same URI.
    const next = uri === null ? null : [...routes.values()].find((route) => route.panel.visible
      && route.panel.viewColumn === group.viewColumn && route.document.uri.toString() === uri) ?? null;
    if (active === next) return;
    detachVisits();
    active = next;
    detachVisits = next?.document.visits.subscribe(publish) ?? (() => undefined);
    void vscode.commands.executeCommand("setContext", "tkr.boardInspector.available", active !== null);
    publish();
  };
  const inCurrentProject = (route: BoardRoute): boolean => {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    if (!(input instanceof vscode.TabInputCustom) && !(input instanceof vscode.TabInputText)) return true;
    const folder = vscode.workspace.getWorkspaceFolder(input.uri);
    return folder === undefined || folder.uri.toString() === route.document.model.identity.projectId;
  };
  const ensureOrigin = (route: BoardRoute, revision: number): string | null => {
    if (routes.get(route.id) !== route) return CLOSED;
    if (!inCurrentProject(route) || (route.document.model.getSnapshot() as BoardDocumentSnapshot).revision !== revision) return CHANGED;
    return null;
  };
  const lockedObjectEdit = (route: BoardRoute, before: BoardDocumentSnapshot, command: unknown): boolean => {
    const state = route.state;
    if (state === null || state.lockedGuides.length === 0
      || typeof command !== "object" || command === null || !("type" in command) || command.type !== "set-board-fields"
      || !("fields" in command) || typeof command.fields !== "object" || command.fields === null) return false;
    const fields = command.fields as Record<string, unknown>;
    for (const kind of ["vectors", "programs", "sprites", "images"] as const) {
      const next = fields[kind];
      if (Array.isArray(next) && lockedBoardGuideEdit(kind, before[kind], next as BoardDocumentSnapshot[typeof kind], state.lockedGuides) !== null) return true;
    }
    return false;
  };
  const reveal = (): void => { void vscode.commands.executeCommand(`${BOARD_INSPECTOR_VIEW}.focus`); };
  const rejectAction = (view: number, requestId: number, message: string, to: string): void => {
    void post({ type: "board-shelf-result", view, requestId, result: { ok: false, message } }, to);
  };

  const resolveWebviewView = (view: vscode.WebviewView): void => {
    shelf = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "dist")] };
    const listen = view.webview.onDidReceiveMessage((value: unknown) => {
      if (shelf !== view || typeof value !== "object" || value === null || !("type" in value)
        || !("session" in value) || typeof value.session !== "string" || value.session === "") return;
      const from = value.session;
      if (value.type === "board-shelf-ready") {
        if (from !== session) {
          detachParticipants();
          pending.clear();
          session = from;
        }
        updateFocus();
        publish();
        return;
      }
      if (from !== session) return;
      if (!("view" in value) || typeof value.view !== "number") return;
      const route = routes.get(value.view);
      if (value.type === "board-shelf-action" && "requestId" in value && typeof value.requestId === "number"
        && "action" in value && isInspectorAction(value.action) && "context" in value && isInspectorState(value.context)) {
        const request = value as Extract<BoardShelfRequest, { type: "board-shelf-action" }>;
        if (route === undefined) { rejectAction(request.view, request.requestId, CLOSED, from); return; }
        if (ensureOrigin(route, request.context.revision) !== null || route.state === null || !sameInspectorTarget(request.context, route.state)) {
          rejectAction(request.view, request.requestId, CHANGED, from);
          return;
        }
        const requestId = ++nextAction;
        pending.set(requestId, { route, shelfRequest: request.requestId, session: from });
        const action: BoardCanvasMessage = { type: "board-inspector-action", requestId, action: request.action, context: request.context };
        void route.panel.webview.postMessage(action).then((delivered) => {
          if (!delivered && pending.delete(requestId)) rejectAction(route.id, request.requestId, CLOSED, from);
        });
        return;
      }
      if (value.type !== "board-shelf-document" || !("packet" in value) || !isEditorHostRequest(value.packet)) return;
      const request = value.packet;
      if (route === undefined) {
        post({ type: "board-shelf-notice", message: CLOSED });
        return;
      }
      const document = route.document;
      const before = document.model.getSnapshot() as BoardDocumentSnapshot;
      if (request.type === "ready") {
        // A hidden form may be settling an accepted edit. It remains part of this shelf session across editor focus.
        // Only the currently displayed form needs live snapshots; a new focus fetches a fresh one.
        if (!participants.has(route)) {
          const unsubscribe = document.model.subscribe(() => {
            if (route === active) void packet(route, { type: "snapshot", snapshot: document.model.getSnapshot() }, from);
          });
          const detach = document.attachWebview((requestId, reason, saveLock) =>
            packet(route, { type: "settle", requestId, ...(reason === undefined ? {} : { reason }), ...(saveLock === undefined ? {} : { saveLock }) }, from),
          (message) => { void packet(route, message, from); });
          participants.set(route, () => { unsubscribe(); detach(); });
        }
      } else if (request.type === "edit") {
        const refusal = !inCurrentProject(route) || request.expectedRevision !== before.revision
          ? CHANGED : lockedObjectEdit(route, before, request.command) ? LOCKED : null;
        if (refusal !== null) {
          packet(route, { type: "edit-result", requestId: request.requestId, snapshot: before,
            result: { ok: false, rejection: { reason: "invalid", message: refusal } } }, from);
          return;
        }
      } else if (request.type === "set-initial-board") {
        const refusal = () => from === session ? ensureOrigin(route, before.revision) : CLOSED;
        const problem = refusal();
        void (problem === null ? document.setInitialBoard(request.path, refusal) : Promise.resolve({ ok: false as const, message: problem }))
          .then((outcome) => {
            if (routes.get(route.id) === route) packet(route, { type: "initial-board-result", requestId: request.requestId, outcome }, from);
            if (!outcome.ok && route !== active) post({ type: "board-shelf-notice", message: outcome.message }, from);
          });
        return;
      } else if (request.type !== "save" && request.type !== "pick-asset"
        && request.type !== "visit-reference" && request.type !== "return-visit" && request.type !== "settled") return;
      void handleEditorHostRequest(document, request, (reply) => {
        if (from !== session) return; // A recreated shelf reuses its local request counters.
        const refusal = request.type === "pick-asset" ? ensureOrigin(route, before.revision) : null;
        if (request.type === "pick-asset" && refusal !== null) {
          packet(route, { type: "pick-result", requestId: request.requestId, outcome: { chosen: false } }, from);
          post({ type: "board-shelf-notice", message: refusal }, from);
          return;
        }
        if (routes.get(route.id) === route) packet(route, reply, from);
      });
    });
    const visibility = view.onDidChangeVisibility(() => {
      if (!view.visible) detachParticipants();
      else publish(true);
    });
    view.onDidDispose(() => {
      listen.dispose();
      visibility.dispose();
      if (shelf !== view) return;
      session = null;
      shelf = null;
      pending.clear();
      detachParticipants();
    });
    view.webview.html = html(view.webview);
  };
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(BOARD_INSPECTOR_VIEW, { resolveWebviewView }),
    vscode.window.tabGroups.onDidChangeTabs(updateFocus),
    vscode.window.tabGroups.onDidChangeTabGroups(updateFocus),
    vscode.window.onDidChangeActiveTextEditor(updateFocus),
  );

  return {
    attach(document: GameDocument<vscode.Uri>, panel: vscode.WebviewPanel): void {
      const route: BoardRoute = { id: ++nextView, document, panel, state: null };
      routes.set(route.id, route);
      const activation = panel.onDidChangeViewState(updateFocus);
      const listen = panel.webview.onDidReceiveMessage((value: BoardCanvasRequest) => {
        if (typeof value !== "object" || value === null) return;
        if (value.type === "board-inspector-state" && isInspectorState(value.state)) {
          route.state = value.state;
          updateFocus();
          if (active === route) publish();
        } else if (value.type === "board-inspector-reveal" && active === route) reveal();
        else if (value.type === "board-inspector-result") {
          const request = pending.get(value.requestId);
          if (request?.route !== route) return;
          pending.delete(value.requestId);
          post({ type: "board-shelf-result", view: route.id, requestId: request.shelfRequest, result: value.result }, request.session);
        }
      });
      panel.onDidDispose(() => {
        routes.delete(route.id);
        participants.get(route)?.();
        participants.delete(route);
        activation.dispose();
        listen.dispose();
        for (const [id, request] of pending) if (request.route === route) {
          pending.delete(id);
          rejectAction(route.id, request.shelfRequest, CLOSED, request.session);
        }
        post({ type: "board-shelf-disposed", view: route.id });
        updateFocus();
      });
      updateFocus();
    },
  };
}
