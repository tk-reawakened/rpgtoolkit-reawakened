export interface DesktopDocumentActions {
  saveAll(): void;
  saveAs(): void;
  revert(): void;
  close(): void;
  undo(): void;
  redo(): void;
}

export function bindDesktopDocumentActions(
  actions: DesktopDocumentActions,
  owner: object | null,
  viewKey: string | null,
  currentOwner: () => object | null,
  currentViewKey: () => string | null,
): DesktopDocumentActions {
  const bindViewAction = (action: () => void): (() => void) => () => {
    if (owner === null || viewKey === null || currentOwner() !== owner || currentViewKey() !== viewKey) return;
    action();
  };
  const bindProjectAction = (action: () => void): (() => void) => () => {
    if (owner === null || currentOwner() !== owner) return;
    action();
  };

  return {
    saveAll: bindProjectAction(actions.saveAll),
    saveAs: bindViewAction(actions.saveAs),
    revert: bindViewAction(actions.revert),
    close: bindViewAction(actions.close),
    undo: bindViewAction(actions.undo),
    redo: bindViewAction(actions.redo),
  };
}
