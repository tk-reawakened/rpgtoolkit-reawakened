import { type BoardViewDocument, type BoardInspectorAction, type BoardInspectorResult, type BoardInspectorState, type BoardWorkspacePort, keepTypedTextUndo, showBoardInspector } from "@tk-reawakened/editor-ui";
import { isBoardBookmark, type BoardCanvasMessage, type BoardCanvasRequest, type BoardShelfMessage, type BoardShelfRequest } from "./board-inspector-wire.ts";
import { RemoteDocument, type EditorHostRequest, type VscodeApi } from "./document-bridge.ts";
import type { VisitSnapshot } from "@tk-reawakened/editor-model";

export type EditorPageApi = Omit<VscodeApi, "postMessage"> & {
  postMessage(message: EditorHostRequest | BoardCanvasRequest | BoardShelfRequest | { readonly type: "tileset-curation-close" }): void;
};

export function boardCanvasPort(api: EditorPageApi): BoardWorkspacePort {
  return {
    kind: "separate",
    reveal: () => api.postMessage({ type: "board-inspector-reveal" }),
    publish: (state) => api.postMessage({ type: "board-inspector-state", state }),
    listen: (handler) => {
      const receive = (event: MessageEvent<BoardCanvasMessage>): void => {
        const message = event.data;
        if (message.type !== "board-inspector-action") return;
        void handler(message.action, message.context).then((result) => {
          api.postMessage({ type: "board-inspector-result", requestId: message.requestId, result });
        });
      };
      window.addEventListener("message", receive);
      return () => window.removeEventListener("message", receive);
    },
    loadBookmark: () => {
      const saved = api.getState();
      if (typeof saved !== "object" || saved === null || !("boardCanvas" in saved)) return null;
      return isBoardBookmark(saved.boardCanvas) ? saved.boardCanvas : null;
    },
    storeBookmark: (bookmark) => api.setState({ boardCanvas: bookmark }),
  };
}

/** Native chrome owns the view and its placement; the form is the same shelf used in the browser. */
export function startBoardShelf(root: HTMLElement, api: EditorPageApi): void {
  const session = crypto.randomUUID();
  const notices = document.createElement("p");
  notices.className = "tkr-board-inspector-hint";
  notices.setAttribute("role", "status");
  notices.hidden = true;
  const content = document.createElement("div");
  const idle = document.createElement("div");
  content.append(idle);
  root.append(notices, content);
  const documents = new Map<number, { readonly remote: RemoteDocument; readonly element: HTMLElement }>();
  const requested = new Set<number>();
  const visitListeners = new Set<() => void>();
  let visitSnapshot: VisitSnapshot = { stack: [], canReturn: false };
  const visits = {
    getSnapshot: () => visitSnapshot,
    subscribe(listener: () => void) {
      visitListeners.add(listener);
      return () => void visitListeners.delete(listener);
    },
  };
  const updateVisits = (next: VisitSnapshot): void => {
    const current = visitSnapshot;
    if (current.canReturn === next.canReturn && current.stack.length === next.stack.length
      && current.stack.every((entry, index) => {
        const candidate = next.stack[index];
        return candidate !== undefined && candidate.originPath === entry.originPath && candidate.targetPath === entry.targetPath
          && candidate.originViewKey === entry.originViewKey;
      })) return;
    visitSnapshot = next;
    for (const listener of [...visitListeners]) listener();
  };
  const actions = new Map<number, { readonly view: number; readonly resolve: (result: BoardInspectorResult) => void }>();
  let active: number | null = null;
  let state: BoardInspectorState | null = null;
  let nextAction = 0;
  const request = (view: number, packet: EditorHostRequest): void => api.postMessage({ type: "board-shelf-document", view, packet, session });
  const notice = (text: string): void => { notices.textContent = text; notices.hidden = text === ""; };
  const run = (view: number, action: BoardInspectorAction, context: BoardInspectorState): Promise<BoardInspectorResult> => {
    const requestId = ++nextAction;
    return new Promise((resolve) => {
      actions.set(requestId, { view, resolve });
      api.postMessage({ type: "board-shelf-action", view, requestId, action, context, session });
    });
  };
  const render = (): void => {
    const source = active;
    const entry = source === null ? undefined : documents.get(source);
    for (const record of documents.values()) {
      if (record !== entry && !record.element.hidden) {
        for (const dialog of record.element.querySelectorAll<HTMLDialogElement>("dialog[open]")) dialog.close();
      }
      record.element.hidden = record !== entry;
    }
    idle.hidden = source !== null && entry !== undefined && state !== null;
    if (source === null || entry === undefined || state === null) return;
    const { remote, element } = entry;
    const selectAsset = async (kind: "program" | "sprite" | "image"): Promise<string | null> => {
      const options = kind === "program" ? { kind: "programs" as const, extensions: [".prg"], field: "program source" }
        : kind === "sprite" ? { kind: "items" as const, extensions: [".itm"], field: "item sprite definition" }
        : { kind: "bitmaps" as const, extensions: [".png", ".bmp", ".jpg", ".jpeg", ".gif", ".tbm"], field: "board image" };
      const outcome = await remote.pickAsset(options);
      return outcome.chosen ? outcome.reference : null;
    };
    const open = async (path: string): Promise<string | null> => {
      const outcome = await remote.visit(path, true);
      return outcome.ok ? null : outcome.message;
    };
    showBoardInspector(element, {
      doc: remote as unknown as BoardViewDocument,
      state,
      pendingEdits: remote.pendingEdits,
      onEdited: () => undefined,
      isLive: () => documents.get(source) === entry,
      run: (action, context) => run(source, action, context),
      navigation: { open, returnFromVisit: async () => (await remote.returnFromVisit()).message, visits,
        setInitialBoard: async (path) => (await remote.setInitialBoard(path)).message,
        get initialBoardPath() { return remote.initialBoardPath ?? ""; } },
      objectNavigation: { open, pickAsset: selectAsset },
    }, String(source));
  };
  window.addEventListener("message", (event: MessageEvent<BoardShelfMessage>) => {
    const message = event.data;
    if (message.session !== session) return;
    if (message.type === "board-shelf-context") {
      updateVisits(message.visits);
      const next = message.view;
      const changed = next !== active;
      if (changed && active !== null) requested.delete(active); // A request overtaken by focus may never initialize.
      active = next;
      state = message.state;
      if (changed) notice("");
      render();
      if (next !== null && (changed || message.refresh === true || !documents.has(next)) && !requested.has(next)) {
        requested.add(next);
        request(next, { type: "ready" });
      }
    } else if (message.type === "board-shelf-document") {
      const packet = message.packet;
      if (packet.type === "initialize") {
        requested.delete(message.view);
        const prior = documents.get(message.view);
        if (prior === undefined) {
          const remote = new RemoteDocument("board", packet.snapshot, packet.browserState, {
            postMessage: (value) => request(message.view, value), getState: () => undefined, setState: () => undefined,
          }, packet.boardPreferences, packet.initialBoardPath, true, packet.saveLocks);
          const element = document.createElement("div");
          element.hidden = message.view !== active;
          content.append(element);
          documents.set(message.view, { remote, element });
        } else prior.remote.receive({ type: "snapshot", snapshot: packet.snapshot });
        if (active === message.view) render();
      } else {
        const remote = documents.get(message.view)?.remote;
        if (remote !== undefined) remote.receive(packet);
        else if (packet.type === "settle") request(message.view, { type: "settled", requestId: packet.requestId });
      }
    } else if (message.type === "board-shelf-disposed") {
      const disposed = documents.get(message.view);
      if (disposed !== undefined) {
        showBoardInspector(disposed.element, null, "closed");
        disposed.element.remove();
      }
      requested.delete(message.view);
      documents.delete(message.view);
    } else if (message.type === "board-shelf-result") {
      const action = actions.get(message.requestId);
      if (action?.view === message.view) {
        actions.delete(message.requestId);
        action.resolve(message.result);
        if (!message.result.ok && active !== message.view) notice(message.result.message);
      }
    } else if (message.type === "board-shelf-notice") notice(message.message);
  });
  keepTypedTextUndo(document);
  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== "s") return;
    const remote = active === null ? undefined : documents.get(active)?.remote;
    if (remote === undefined) return;
    event.preventDefault();
    void remote.pendingEdits.settle("explicit").then(async (settled) => {
      if (!settled.ok) { notice(settled.message); return; }
      const result = await remote.save();
      if (!result.ok) notice(result.failure.message);
    });
  });
  showBoardInspector(idle, null, "idle");
  render();
  api.postMessage({ type: "board-shelf-ready", session });
}
