import {
  CHARACTER_SECTIONS,
  CHARACTER_WORKSPACE_COMMANDS,
  DEFAULT_CHARACTER_SECTION,
  ENEMY_REFERENCE_FOLDERS,
  ENEMY_SECTIONS,
  ENEMY_WORKSPACE_COMMANDS,
  ITEM_REFERENCE_FOLDERS,
  ITEM_SECTIONS,
  ITEM_WORKSPACE_COMMANDS,
  canCreateReference,
  defaultEnemySection,
  defaultItemSection,
  projectLayoutForDocumentPath,
  referencePath,
  type CharacterSection,
  type CharacterWorkspaceCommandContext,
  type EnemyListField,
  type EnemyReferenceTarget,
  type EnemySection,
  type EnemyWorkspaceCommandContext,
  type ItemReferenceField,
  type ItemSection,
  type ItemWorkspaceCommandContext,
  type ReferenceCreation,
} from "@tk-reawakened/editor-model";
import { createPortal } from "preact";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { DocumentHeader, documentFileName } from "./document-header.tsx";
import { CharacterAuthoringView, type CharacterAuthoringViewProps, type CharacterPanels } from "./character-authoring-view.tsx";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { EnemyAuthoringView, type EnemyAuthoringHandlers, type EnemyPanels } from "./enemy-authoring-view.tsx";
import { ItemAuthoringView, type ItemAuthoringHandlers, type ItemPanels } from "./item-authoring-view.tsx";
import { CharacterMapSprite, SpriteView, type SpriteViewDocument, type SpriteViewProps } from "./sprite-view.tsx";
import { useDocumentSnapshot } from "./use-document.ts";

/**
 * The definition authoring workspace (story 29.1, #2962; docs/design/definition-authoring-workspace.md): an identity
 * header, section navigation and one visible section panel for a shared definition. Sections are views of one
 * document; every panel stays mounted while hidden so typed drafts, selected slots and previews survive a change.
 */

export type DefinitionWorkspaceProps = SpriteViewProps & Pick<CharacterAuthoringViewProps, "pickAsset"> & {
  /** Whether this host can open a project path, when the host states it (see BattleDataNavigation). */
  readonly canOpen?: (path: string) => boolean;
  /** The host's route to make a new file for a reference that does not exist yet (issue #4972); absent when it cannot. */
  readonly referenceCreation?: ReferenceCreation;
  /** The owning main game file, for an enemy's Add to game command. */
  readonly mainPath?: string | null;
  /** Open the owning main file in its settings editor; absent when the host has no workbench. */
  readonly openGameSettings?: (path: string) => Promise<string | null>;
};

let workspacesMade = 0;

/** One prefix per mounted workspace, so two open characters never share tab or panel ids (see settings-view.tsx). */
function useWorkspaceIds(): string {
  const [prefix] = useState(() => {
    workspacesMade += 1;
    return `tkr-definition-${workspacesMade}`;
  });
  return prefix;
}

/** The shared document header for a definition: its kind, file and open section above its own name. */
function DefinitionHeader({ doc, kind, section }: { readonly doc: SpriteViewDocument; readonly kind: "character" | "item" | "enemy"; readonly section: string }) {
  const snapshot = useDocumentSnapshot(doc);
  const name = snapshot.character?.name || snapshot.actorName;
  const group = kind === "character" ? "Characters" : kind === "enemy" ? "Enemies" : "Items";
  return <DocumentHeader
    class={`tkr-definition-header tkr-definition-header-${kind}`}
    icon={kind === "character" ? "person" : kind}
    trail={[group, documentFileName(doc.identity.path), section]}
    title={name.trim() === "" ? `Untitled ${kind}` : name}
  />;
}

/** A conflict or failed save must be seen from every section; resolving it stays in Appearance, where it always was. */
function DocumentNotices({ doc, showingAppearance, showCommand }: { readonly doc: SpriteViewDocument; readonly showingAppearance: boolean; readonly showCommand: string }) {
  const snapshot = useDocumentSnapshot(doc);
  if (showingAppearance) return null;
  const notices: ComponentChildren[] = [];
  if (snapshot.conflict !== null) {
    notices.push(<p key="conflict" role="status">This file changed outside the editor. Choose which version to keep in Appearance.</p>);
  }
  if (snapshot.saveError !== null) {
    notices.push(<p key="save" role="alert">{snapshot.saveError.message}</p>);
  }
  if (notices.length === 0) return null;
  return <div class="tkr-definition-notices" role="group" aria-label="Document notices">
    {notices}
    {snapshot.conflict !== null && <CommandButton command={showCommand} />}
  </div>;
}

/** The nearest ancestor that scrolls vertically, or null when the page itself scrolls. */
function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let at = element.parentElement; at !== null; at = at.parentElement) {
    const overflow = getComputedStyle(at).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && at.scrollHeight > at.clientHeight) return at;
  }
  return document.scrollingElement instanceof HTMLElement ? document.scrollingElement : null;
}

/**
 * The inspector shelf for a character or item, after the connected-editor mockup: the file it inspects, then either the
 * map sprite (every section but Appearance) or the selected stance's assignment and bases, which SpriteView portals
 * into the mount below.
 */
function DefinitionInspector({ doc, fs, kind, inAppearance, showAppearance, onAppearanceTarget, target }: {
  readonly doc: SpriteViewDocument;
  readonly fs: DefinitionWorkspaceProps["fs"];
  readonly kind: "Character" | "Item" | "Enemy";
  readonly inAppearance: boolean;
  readonly showAppearance: string;
  readonly onAppearanceTarget: (element: HTMLElement | null) => void;
  readonly target: HTMLElement | undefined;
}) {
  if (target === undefined) return null;
  return createPortal(
    <section class="tkr-character-inspector" aria-label={`${kind} inspector actions`}>
      <p class="tkr-character-inspector-target"><span class="tkr-character-inspector-target-icon" data-icon={kind === "Item" ? "item" : kind === "Enemy" ? "enemy" : "person"} aria-hidden="true" />{documentFileName(doc.identity.path)}</p>
      {!inAppearance && <CharacterMapSprite doc={doc} fs={fs} />}
      {!inAppearance && <CommandButton command={showAppearance} class="tkr-character-inspector-link">Edit appearance</CommandButton>}
      <div class="tkr-character-appearance-inspector-mount" hidden={!inAppearance} ref={onAppearanceTarget} />
    </section>,
    target,
  );
}

/** A character: Overview, Appearance, Moves, Equipment, Progression and Advanced over one `.tem` document. */
export function CharacterWorkspace(props: DefinitionWorkspaceProps) {
  const { doc } = props;
  const prefix = useWorkspaceIds();
  const [section, setSection] = useState<CharacterSection>(DEFAULT_CHARACTER_SECTION);
  const focusSelected = useRef(false);
  const tablist = useRef<HTMLDivElement>(null);
  const panelArea = useRef<HTMLDivElement>(null);
  const shown = useRef(section);
  const commands = useEditorCommands<CharacterWorkspaceCommandContext>(CHARACTER_WORKSPACE_COMMANDS, { section, show: setSection });
  const tabId = (name: CharacterSection): string => `${prefix}-tab-${name}`;
  const panelId = (name: CharacterSection): string => `${prefix}-panel-${name}`;
  const panels: CharacterPanels = { active: section, panelId, tabId, show: setSection };

  // A newly shown section starts at its top: the editor's scroll position belongs to the section that was left.
  useLayoutEffect(() => {
    if (shown.current === section) return;
    shown.current = section;
    const target = panelArea.current;
    const scroller = target === null ? null : scrollParent(target);
    if (target === null || scroller === null) return;
    const offset = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    if (offset < 0) scroller.scrollTop += offset;
  }, [section]);

  useLayoutEffect(() => {
    if (!focusSelected.current) return;
    focusSelected.current = false;
    tablist.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  });

  // Arrow keys, Home and End move between sections through the same commands the buttons and palette run.
  const move = (event: KeyboardEvent): void => {
    // Move from the tab that has focus, which a pointer or script may have put on a tab other than the shown one.
    const focused = (event.target as Element | null)?.closest('[role="tab"]')?.id;
    const from = CHARACTER_SECTIONS.findIndex((entry) => tabId(entry.id) === focused);
    const index = from >= 0 ? from : CHARACTER_SECTIONS.findIndex((entry) => entry.id === section);
    const last = CHARACTER_SECTIONS.length - 1;
    const target = event.key === "ArrowRight" || event.key === "ArrowDown" ? (index === last ? 0 : index + 1)
      : event.key === "ArrowLeft" || event.key === "ArrowUp" ? (index === 0 ? last : index - 1)
        : event.key === "Home" ? 0 : event.key === "End" ? last : null;
    if (target === null) return;
    event.preventDefault();
    const entry = CHARACTER_SECTIONS[target]!;
    focusSelected.current = true;
    if (entry.id !== section) commands.execute(entry.command);
    else tablist.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  };

  const characterProps: CharacterAuthoringViewProps = {
    doc, fs: props.fs, capabilities: props.capabilities, onEdited: props.onEdited, sections: panels,
    ...(props.pickAsset === undefined ? {} : { pickAsset: props.pickAsset }),
    ...(props.open === undefined ? {} : { open: props.open }),
    ...(props.canOpen === undefined ? {} : { canOpen: props.canOpen }),
    ...(props.pendingEdits === undefined ? {} : { pendingEdits: props.pendingEdits }),
  };
  const [appearanceTarget, setAppearanceTarget] = useState<HTMLElement | null>(null);
  const inspector = <DefinitionInspector doc={doc} fs={props.fs} kind="Character" inAppearance={section === "appearance"}
    showAppearance="character.showAppearance" onAppearanceTarget={setAppearanceTarget} target={props.characterInspector} />;

  return <CommandScope commands={commands} as="div" class="tkr-definition-workspace tkr-definition-workspace-document tkr-definition-workspace-character" aria-label="Character editor">
    <DefinitionHeader doc={doc} kind="character" section={CHARACTER_SECTIONS.find((entry) => entry.id === section)?.label ?? ""} />
    <DocumentNotices doc={doc} showingAppearance={section === "appearance"} showCommand="character.showAppearance" />
    {inspector}
    <div class="tkr-definition-body">
      <nav class="tkr-definition-sections" aria-label="Character sections">
        <div ref={tablist} role="tablist" aria-label="Character sections" aria-orientation="vertical" onKeyDown={move}>
          {CHARACTER_SECTIONS.map((entry) => <CommandButton
            key={entry.id}
            command={entry.command}
            role="tab"
            id={tabId(entry.id)}
            aria-selected={entry.id === section}
            aria-controls={panelId(entry.id)}
            tabIndex={entry.id === section ? 0 : -1}
            class="tkr-definition-tab"
          >{entry.label}</CommandButton>)}
        </div>
      </nav>
      <div ref={panelArea} class="tkr-definition-panels">
        <div class="tkr-definition-panel tkr-definition-panel-appearance" role="tabpanel" id={panelId("appearance")} aria-labelledby={tabId("appearance")} hidden={section !== "appearance"}>
          <SpriteView {...props} {...(appearanceTarget === null ? {} : { characterInspector: appearanceTarget })} />
        </div>
        <CharacterAuthoringView {...characterProps} />
      </div>
    </div>
  </CommandScope>;
}

/** An item: Overview, Appearance, Equipment, Board and Uses over one `.itm` document (29.7, #1722). */
export function ItemWorkspace(props: DefinitionWorkspaceProps) {
  const { doc } = props;
  const prefix = useWorkspaceIds();
  const snapshot = useDocumentSnapshot(doc);
  const [section, setSection] = useState<ItemSection>(() => defaultItemSection(snapshot.item));
  const [activeReference, setActiveReference] = useState<ItemReferenceField | null>(null);
  const [appearanceTarget, setAppearanceTarget] = useState<HTMLElement | null>(null);
  const handlers = useRef<ItemAuthoringHandlers | null>(null);
  const focusSelected = useRef(false);
  const tablist = useRef<HTMLDivElement>(null);
  const panelArea = useRef<HTMLDivElement>(null);
  const shown = useRef(section);
  const reference = (field: ItemReferenceField): string =>
    field === "battleAnimation" ? snapshot.battleAnimations[0] ?? "" : snapshot.item?.[field] ?? "";
  const referencePathFor = (field: ItemReferenceField): string =>
    referencePath(projectLayoutForDocumentPath(doc.identity.path), ITEM_REFERENCE_FOLDERS[field], reference(field).trim());
  const canOpen = props.open !== undefined
    && (props.canOpen === undefined || activeReference === null || props.canOpen(referencePathFor(activeReference)));
  const commands = useEditorCommands<ItemWorkspaceCommandContext>(ITEM_WORKSPACE_COMMANDS, {
    section,
    show: setSection,
    item: snapshot.item,
    readOnlyReason: snapshot.readOnly?.message ?? (snapshot.conflict !== null ? "Resolve the external-change conflict before editing this item."
      : snapshot.saving ? "The item is being saved." : null),
    setCapability: (capability, enabled) => handlers.current?.setCapability(capability, enabled),
    setEligibilityListed: (listed) => handlers.current?.setEligibilityListed(listed),
    choose: (field) => handlers.current?.choose(field),
    createReference: (field) => handlers.current?.createReference(field),
    canCreate: (field) => canCreateReference(props.referenceCreation, ITEM_REFERENCE_FOLDERS[field]),
    openReference: (field) => handlers.current?.openReference(field),
    reference,
    activeReference,
    canOpen,
    pickerAvailable: props.pickAsset !== undefined,
  });
  const tabId = (name: ItemSection): string => `${prefix}-tab-${name}`;
  const panelId = (name: ItemSection): string => `${prefix}-panel-${name}`;
  const panels: ItemPanels = { active: section, panelId, tabId };

  useLayoutEffect(() => {
    if (shown.current === section) return;
    shown.current = section;
    const target = panelArea.current;
    const scroller = target === null ? null : scrollParent(target);
    if (target === null || scroller === null) return;
    const offset = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    if (offset < 0) scroller.scrollTop += offset;
  }, [section]);

  useLayoutEffect(() => {
    if (!focusSelected.current) return;
    focusSelected.current = false;
    tablist.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  });

  const move = (event: KeyboardEvent): void => {
    const focused = (event.target as Element | null)?.closest('[role="tab"]')?.id;
    const from = ITEM_SECTIONS.findIndex((entry) => tabId(entry.id) === focused);
    const index = from >= 0 ? from : ITEM_SECTIONS.findIndex((entry) => entry.id === section);
    const last = ITEM_SECTIONS.length - 1;
    const target = event.key === "ArrowRight" || event.key === "ArrowDown" ? (index === last ? 0 : index + 1)
      : event.key === "ArrowLeft" || event.key === "ArrowUp" ? (index === 0 ? last : index - 1)
        : event.key === "Home" ? 0 : event.key === "End" ? last : null;
    if (target === null) return;
    event.preventDefault();
    const entry = ITEM_SECTIONS[target]!;
    focusSelected.current = true;
    if (entry.id !== section) commands.execute(entry.command);
    else tablist.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  };

  return <CommandScope commands={commands} as="div" class="tkr-definition-workspace tkr-definition-workspace-document tkr-definition-workspace-item" aria-label="Item editor">
    <DefinitionHeader doc={doc} kind="item" section={ITEM_SECTIONS.find((entry) => entry.id === section)?.label ?? ""} />
    <DocumentNotices doc={doc} showingAppearance={section === "appearance"} showCommand="item.showAppearance" />
    <DefinitionInspector doc={doc} fs={props.fs} kind="Item" inAppearance={section === "appearance"}
      showAppearance="item.showAppearance" onAppearanceTarget={setAppearanceTarget} target={props.characterInspector} />
    <div class="tkr-definition-body">
      <nav class="tkr-definition-sections" aria-label="Item sections">
        <div ref={tablist} role="tablist" aria-label="Item sections" aria-orientation="vertical" onKeyDown={move}>
          {ITEM_SECTIONS.map((entry) => <CommandButton
            key={entry.id}
            command={entry.command}
            role="tab"
            id={tabId(entry.id)}
            aria-selected={entry.id === section}
            aria-controls={panelId(entry.id)}
            tabIndex={entry.id === section ? 0 : -1}
            class="tkr-definition-tab"
          >{entry.label}</CommandButton>)}
        </div>
      </nav>
      <div ref={panelArea} class="tkr-definition-panels">
        <div class="tkr-definition-panel tkr-definition-panel-appearance" role="tabpanel" id={panelId("appearance")} aria-labelledby={tabId("appearance")} hidden={section !== "appearance"}>
          <SpriteView {...props} {...(appearanceTarget === null ? {} : { characterInspector: appearanceTarget })} />
        </div>
        <ItemAuthoringView
          doc={doc}
          fs={props.fs}
          capabilities={props.capabilities}
          onEdited={props.onEdited}
          sections={panels}
          handlers={handlers}
          onReferenceFocus={setActiveReference}
          {...(props.pickAsset === undefined ? {} : { pickAsset: props.pickAsset })}
          {...(props.referenceCreation === undefined ? {} : { referenceCreation: props.referenceCreation })}
          {...(props.open === undefined ? {} : { open: props.open })}
          {...(props.pendingEdits === undefined ? {} : { pendingEdits: props.pendingEdits })}
        />
      </div>
    </div>
  </CommandScope>;
}

/** An enemy: Overview, Appearance, Moves, Tactics and Rewards over one `.ene` document (29.8, #1734). */
export function EnemyWorkspace(props: DefinitionWorkspaceProps) {
  const { doc } = props;
  const prefix = useWorkspaceIds();
  const snapshot = useDocumentSnapshot(doc);
  const [section, setSection] = useState<EnemySection>(() => defaultEnemySection(snapshot.enemy));
  const [activeReference, setActiveReference] = useState<EnemyReferenceTarget | null>(null);
  const [appearanceTarget, setAppearanceTarget] = useState<HTMLElement | null>(null);
  const [gameProblem, setGameProblem] = useState<string | null>(null);
  const handlers = useRef<EnemyAuthoringHandlers | null>(null);
  const focusSelected = useRef(false);
  const tablist = useRef<HTMLDivElement>(null);
  const panelArea = useRef<HTMLDivElement>(null);
  const shown = useRef(section);
  const reference = (target: EnemyReferenceTarget): string => {
    if (snapshot.enemy === null) return "";
    if (target.field === "specialMoves" || target.field === "weaknesses" || target.field === "strengths") {
      return snapshot.enemy[target.field][target.index ?? 0] ?? "";
    }
    return snapshot.enemy[target.field];
  };
  const referencePathFor = (target: EnemyReferenceTarget): string =>
    referencePath(projectLayoutForDocumentPath(doc.identity.path), ENEMY_REFERENCE_FOLDERS[target.field], reference(target).trim());
  const canOpen = props.open !== undefined
    && (props.canOpen === undefined || activeReference === null || props.canOpen(referencePathFor(activeReference)));
  const canAddToGame = props.openGameSettings !== undefined && props.mainPath !== undefined && props.mainPath !== null;
  const commands = useEditorCommands<EnemyWorkspaceCommandContext>(ENEMY_WORKSPACE_COMMANDS, {
    section,
    show: setSection,
    enemy: snapshot.enemy,
    readOnlyReason: snapshot.readOnly?.message ?? (snapshot.conflict !== null ? "Resolve the external-change conflict before editing this enemy."
      : snapshot.saving ? "The enemy is being saved." : null),
    activeReference,
    choose: (target) => handlers.current?.choose(target),
    openReference: (target) => handlers.current?.openReference(target),
    addEntry: (list) => handlers.current?.addEntry(list),
    removeEntry: (list) => handlers.current?.removeEntry(list),
    setAiLevel: (level) => handlers.current?.setAiLevel(level),
    toggleCustomAi: () => handlers.current?.toggleCustomAi(),
    toggleCanRun: () => handlers.current?.toggleCanRun(),
    addToGame: () => {
      if (props.openGameSettings === undefined || props.mainPath === undefined || props.mainPath === null) return;
      setGameProblem(null);
      void props.openGameSettings(props.mainPath).then(setGameProblem, (error: unknown) => setGameProblem(error instanceof Error ? error.message : String(error)));
    },
    canAddToGame,
    canOpen,
    pickerAvailable: props.pickAsset !== undefined,
  });
  const tabId = (name: EnemySection): string => `${prefix}-tab-${name}`;
  const panelId = (name: EnemySection): string => `${prefix}-panel-${name}`;
  const panels: EnemyPanels = { active: section, panelId, tabId };

  useLayoutEffect(() => {
    if (shown.current === section) return;
    shown.current = section;
    const target = panelArea.current;
    const scroller = target === null ? null : scrollParent(target);
    if (target === null || scroller === null) return;
    const offset = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    if (offset < 0) scroller.scrollTop += offset;
  }, [section]);

  useLayoutEffect(() => {
    if (!focusSelected.current) return;
    focusSelected.current = false;
    tablist.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  });

  const move = (event: KeyboardEvent): void => {
    const focused = (event.target as Element | null)?.closest('[role="tab"]')?.id;
    const from = ENEMY_SECTIONS.findIndex((entry) => tabId(entry.id) === focused);
    const index = from >= 0 ? from : ENEMY_SECTIONS.findIndex((entry) => entry.id === section);
    const last = ENEMY_SECTIONS.length - 1;
    const target = event.key === "ArrowRight" || event.key === "ArrowDown" ? (index === last ? 0 : index + 1)
      : event.key === "ArrowLeft" || event.key === "ArrowUp" ? (index === 0 ? last : index - 1)
        : event.key === "Home" ? 0 : event.key === "End" ? last : null;
    if (target === null) return;
    event.preventDefault();
    const entry = ENEMY_SECTIONS[target]!;
    focusSelected.current = true;
    if (entry.id !== section) commands.execute(entry.command);
    else tablist.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  };

  return <CommandScope commands={commands} as="div" class="tkr-definition-workspace tkr-definition-workspace-document tkr-definition-workspace-enemy" aria-label="Enemy editor">
    <DefinitionHeader doc={doc} kind="enemy" section={ENEMY_SECTIONS.find((entry) => entry.id === section)?.label ?? ""} />
    <DefinitionInspector doc={doc} fs={props.fs} kind="Enemy" inAppearance={section === "appearance"}
      showAppearance="enemy.showAppearance" onAppearanceTarget={setAppearanceTarget} target={props.characterInspector} />
    <DocumentNotices doc={doc} showingAppearance={section === "appearance"} showCommand="enemy.showAppearance" />
    {gameProblem === null ? null : <div class="tkr-definition-notices"><p role="alert">{`Game not opened · ${gameProblem}`}</p></div>}
    <div class="tkr-definition-body">
      <nav class="tkr-definition-sections" aria-label="Enemy sections">
        <div ref={tablist} role="tablist" aria-label="Enemy sections" aria-orientation="vertical" onKeyDown={move}>
          {ENEMY_SECTIONS.map((entry) => <CommandButton
            key={entry.id}
            command={entry.command}
            role="tab"
            id={tabId(entry.id)}
            aria-selected={entry.id === section}
            aria-controls={panelId(entry.id)}
            tabIndex={entry.id === section ? 0 : -1}
            class="tkr-definition-tab"
          >{entry.label}</CommandButton>)}
        </div>
      </nav>
      <div ref={panelArea} class="tkr-definition-panels">
        <div class="tkr-definition-panel tkr-definition-panel-appearance" role="tabpanel" id={panelId("appearance")} aria-labelledby={tabId("appearance")} hidden={section !== "appearance"}>
          <SpriteView {...props} {...(appearanceTarget === null ? {} : { characterInspector: appearanceTarget })} />
        </div>
        <EnemyAuthoringView
          doc={doc}
          fs={props.fs}
          capabilities={props.capabilities}
          onEdited={props.onEdited}
          sections={panels}
          handlers={handlers}
          onReferenceFocus={setActiveReference}
          {...(props.pickAsset === undefined ? {} : { pickAsset: props.pickAsset })}
          {...(props.open === undefined ? {} : { open: props.open })}
          {...(props.pendingEdits === undefined ? {} : { pendingEdits: props.pendingEdits })}
        />
      </div>
    </div>
  </CommandScope>;
}
