import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { writeEnemy, type Enemy } from '@tk-reawakened/core';
import { ENEMY_SECTIONS, createDocumentIdentity, openSpriteDocument } from '@tk-reawakened/editor-model';
import { createMemoryPlatformServices } from '@tk-reawakened/platform-services/testing';
import type { DefinitionWorkspaceProps } from '../src/definition-workspace.tsx';

// Story 29.8 (#1734; docs/design/definition-authoring-workspace.md#enemy-sections-story-298-1734): the enemy's
// field sections, its battle-only appearance subset, its commands and its version refusal.

const PATH = 'Enemy/bog_wisp.ene';

let renderWorkspace: (el: HTMLElement, props: DefinitionWorkspaceProps) => () => void;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;
let commandScopeRegistry: (element: Element) => { getCommands(): readonly { id: string; disabled?: boolean; disabledReason?: string }[]; execute(id: string): boolean } | undefined;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import('preact/test-utils'));
  const [{ createElement, render }, workspace, scope] = await Promise.all([
    import('preact'), import('../dist/definition-workspace.js'), import('../dist/command-scope.js'),
  ]);
  commandScopeRegistry = scope.commandScopeRegistry as typeof commandScopeRegistry;
  renderWorkspace = (el, props) => {
    render(createElement(workspace.EnemyWorkspace, props), el);
    return () => render(null, el);
  };
});

after(() => GlobalRegistrator.unregister());

function enemyBytes(overrides: Partial<Enemy> = {}): Uint8Array {
  const model: Enemy = {
    magic: 'RPGTLKIT ENEMY', major: 2, minor: 1, name: 'Bog Wisp',
    hp: 44, smp: 18, fp: 9, dp: 3,
    canRun: 1, criticalOn: 20, criticalBy: 30,
    specialMoves: ['fireball.spc', ''], weaknesses: ['icestorm.spc'], strengths: [''],
    aiLevel: 2, customAi: 0, aiProgram: '',
    experienceReward: 17, goldReward: 6, defeatProgram: '', runAwayProgram: '',
    stances: ['rest.anm', 'fight.anm', 'defend.anm', 'special.anm', 'die.anm', ''],
    customStances: [{ animation: 'cast.anm', handle: 'Cast' }],
    residue: new Uint8Array(0),
    ...overrides,
  };
  const written = writeEnemy(model);
  if (!written.ok) throw new Error(written.error.message);
  return written.value;
}

const TEXT_ENEMY = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'docs', 'spec', 'examples', 'versions', 'enemy', 'enemy_text.ene');

async function open(bytes: Uint8Array, extra: Partial<DefinitionWorkspaceProps> = {}) {
  const host = createMemoryPlatformServices({ files: { [PATH]: bytes } });
  const opened = await openSpriteDocument('enemy', host.fs, createDocumentIdentity('memory-project', PATH));
  if (!opened.ok) throw new Error(`could not open ${PATH}`);
  const el = document.createElement('div');
  document.body.append(el);
  let unmount = (): void => {};
  await act(() => {
    unmount = renderWorkspace(el, { doc: opened.document, fs: host.fs, capabilities: host.capabilities, onEdited: () => {}, ...extra });
  });
  return { host, doc: opened.document, el, close: () => { unmount(); el.remove(); } };
}

async function settle(): Promise<void> {
  await act(async () => { for (let turn = 0; turn < 40; turn += 1) await Promise.resolve(); });
}

const tabs = (el: HTMLElement): HTMLButtonElement[] => [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
const selected = (el: HTMLElement): string | undefined => tabs(el).find((tab) => tab.getAttribute('aria-selected') === 'true')?.textContent ?? undefined;
const button = (el: HTMLElement, command: string): HTMLButtonElement | null => el.querySelector<HTMLButtonElement>(`[data-command="${command}"]`);
const input = (el: HTMLElement, label: string): HTMLInputElement | null => el.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
const status = (el: HTMLElement): string => el.querySelector('.tkr-definition-status')?.textContent ?? '';

async function runCommand(el: HTMLElement, command: string): Promise<void> {
  const registry = commandScopeRegistry(el.querySelector('.tkr-definition-workspace')!);
  ok(registry?.getCommands().some((candidate) => candidate.id === command), `${command} is registered`);
  await act(() => { registry!.execute(command); });
  await settle();
}

async function type(el: HTMLElement, label: string, value: string): Promise<HTMLInputElement> {
  const field = input(el, label);
  if (field === null) throw new Error(`No input named ${label}`);
  await act(() => { field.value = value; field.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(() => { field.dispatchEvent(new Event('change', { bubbles: true })); });
  await settle();
  return field;
}

test('every enemy section and its commands are registered', async () => {
  const { el, close } = await open(enemyBytes());
  const registry = commandScopeRegistry(el.querySelector('.tkr-definition-workspace')!);
  const ids = registry!.getCommands().map((command) => command.id);
  for (const section of ENEMY_SECTIONS) ok(ids.includes(section.command), section.command);
  for (const id of ['enemy.toggleCanRun', 'enemy.toggleCustomAi', 'enemy.openReference', 'enemy.addSpecialMoves', 'enemy.removeSpecialMoves', 'enemy.addToGame']) {
    ok(ids.includes(id), id);
  }
  deepEqual(tabs(el).map((tab) => tab.textContent), ENEMY_SECTIONS.map((section) => section.label));
  equal(selected(el), 'Overview');
  ok(input(el, 'Enemy name'));
  ok(input(el, 'Health (HP)'));
  equal(input(el, 'Critical hit received')?.value, '20');
  equal(input(el, 'Critical hit dealt')?.value, '30');
  for (const label of ['Critical hit received', 'Critical hit dealt']) {
    const id = input(el, label)?.getAttribute('aria-describedby');
    ok(id);
    match(el.querySelector(`[id="${id}"]`)?.textContent ?? '', /Below 0: Never · 0: Always · 1 in \(N\+1\)/);
  }
  close();
});

test('overview edits identity, combat stats and both critical chances', async () => {
  const { doc, el, close } = await open(enemyBytes());
  await type(el, 'Enemy name', 'Fen Wisp');
  await type(el, 'Health (HP)', '99');
  await type(el, 'Special-move power (SMP)', '22');
  await type(el, 'Fighting power (FP)', '14');
  await type(el, 'Defence (DP)', '8');
  await type(el, 'Critical hit received', '5');
  await type(el, 'Critical hit dealt', '7');
  const enemy = doc.getSnapshot().enemy;
  ok(enemy !== null);
  equal(enemy.name, 'Fen Wisp');
  deepEqual([enemy.hp, enemy.smp, enemy.fp, enemy.dp], [99, 22, 14, 8]);
  deepEqual([enemy.criticalOn, enemy.criticalBy], [5, 7]);

  await runCommand(el, 'enemy.toggleCanRun');
  equal(doc.getSnapshot().enemy?.canRun, 0);
  ok(el.textContent?.includes('Player cannot run'));
  close();
});

test('any stored run flag but 0 lets the player run, as in the game (#5301)', async () => {
  const { el, doc, close } = await open(enemyBytes({ canRun: 2 }));
  const toggle = button(el, 'enemy.toggleCanRun');
  equal(toggle?.getAttribute('aria-pressed'), 'true');
  ok(toggle?.closest('fieldset')?.textContent?.includes('Player may run · Escape runs program'));
  await runCommand(el, 'enemy.toggleCanRun');
  equal(doc.getSnapshot().enemy?.canRun, 0);
  equal(button(el, 'enemy.toggleCanRun')?.getAttribute('aria-pressed'), 'false');
  close();
});

test('enemy edits say why they are off while a save runs or a change on disk waits (#5301)', async () => {
  const { host, doc, el, close } = await open(enemyBytes());
  const reasons = (): (string | undefined)[] => commandScopeRegistry(el.querySelector('.tkr-definition-workspace')!)!.getCommands()
    .map((command) => command.disabledReason);
  ok(!reasons().includes('Resolve conflict first'));
  ok(doc.apply({ type: 'set-enemy-flag', field: 'canRun', value: 0 }).ok);
  let saving: Promise<unknown> = Promise.resolve();
  void act(() => { saving = doc.save(); });
  ok(reasons().includes('Saving enemy'), String(reasons()));
  await act(async () => { await saving; });
  await settle();
  ok(!reasons().includes('Saving enemy'));
  ok(doc.undo());
  host.seed(PATH, enemyBytes({ hp: 45 }));
  await act(async () => { equal(await doc.checkExternal(), 'conflict'); });
  await settle();
  ok(reasons().includes('Resolve conflict first'), String(reasons()));
  close();
});

test('an invalid number marks the field and describes it with the error before the hint', async () => {
  const { el, close } = await open(enemyBytes());
  const hint = input(el, 'Critical hit received')!.getAttribute('aria-describedby')!;
  const field = await type(el, 'Critical hit received', 'x');
  equal(field.getAttribute('aria-invalid'), 'true');
  const [errorId, hintId] = field.getAttribute('aria-describedby')!.split(' ');
  equal(hintId, hint);
  equal(el.querySelector(`[id="${errorId}"]`)?.getAttribute('role'), 'alert');
  close();
});

test('moves keep sparse stored rows, add and remove rows, and route choose/open', async () => {
  const picked: string[] = [];
  const opened: string[] = [];
  const { doc, el, close } = await open(enemyBytes(), {
    pickAsset: async (request) => { picked.push(request.kind); return { chosen: true, reference: 'heal.spc' }; },
    open: async (path) => { opened.push(path); return null; },
    canOpen: () => true,
  });
  await act(() => { tabs(el)[2]!.click(); });
  equal(selected(el), 'Moves');
  equal(input(el, 'Special move 1')?.value, 'fireball.spc');
  equal(input(el, 'Special move 2')?.value, '');
  equal(input(el, 'Weakness 1')?.value, 'icestorm.spc');

  const choose = button(el, 'enemy.chooseSpecialMoves');
  ok(choose);
  await act(() => { choose.click(); });
  await settle();
  equal(doc.getSnapshot().enemy?.specialMoves[0], 'heal.spc');
  deepEqual(picked, ['specialMoves']);

  await runCommand(el, 'enemy.addStrengths');
  equal(doc.getSnapshot().enemy?.strengths.length, 2);
  await type(el, 'Strength 2', 'fireball.spc');
  equal(doc.getSnapshot().enemy?.strengths[1], 'fireball.spc');
  await runCommand(el, 'enemy.removeStrengths');
  deepEqual(doc.getSnapshot().enemy?.strengths, ['fireball.spc'], 'removing the first row shifts the second down');

  const strengthField = input(el, 'Strength 1');
  ok(strengthField);
  await act(() => { strengthField.focus(); });
  const openButton = button(el, 'enemy.openReference');
  ok(openButton);
  await act(() => { openButton.click(); });
  await settle();
  equal(opened.length, 1);
  ok(opened[0]?.toLowerCase().includes('fireball.spc'));
  close();
});

test('tactics chooses an AI level, the custom AI program and the run-away program', async () => {
  const { doc, el, close } = await open(enemyBytes());
  await act(() => { tabs(el)[3]!.click(); });
  equal(selected(el), 'Tactics');
  await runCommand(el, 'enemy.setAiLevelVeryHigh');
  equal(doc.getSnapshot().enemy?.aiLevel, 3);
  ok(el.textContent?.includes('Very high'));

  await runCommand(el, 'enemy.toggleCustomAi');
  equal(doc.getSnapshot().enemy?.customAi, 1);
  await type(el, 'AI program', 'Prg/wisp_ai.prg');
  equal(doc.getSnapshot().enemy?.aiProgram, 'Prg/wisp_ai.prg');
  await type(el, 'Run-away program', 'Prg/wisp_run.prg');
  equal(doc.getSnapshot().enemy?.runAwayProgram, 'Prg/wisp_run.prg');
  close();
});

test('rewards edit experience, gold and the defeat program, then save and reopen', async () => {
  const { host, doc, el, close } = await open(enemyBytes());
  await act(() => { tabs(el)[4]!.click(); });
  equal(selected(el), 'Rewards');
  await type(el, 'Experience reward', '40');
  await type(el, 'Gold reward', '12');
  await type(el, 'Defeat program', 'Prg/wisp_win.prg');
  equal(doc.getSnapshot().enemy?.experienceReward, 40);
  equal(doc.getSnapshot().enemy?.goldReward, 12);
  equal(doc.getSnapshot().enemy?.defeatProgram, 'Prg/wisp_win.prg');
  const saved = await doc.save();
  ok(saved.ok, saved.ok ? '' : saved.failure.message);
  const reopened = await openSpriteDocument('enemy', host.fs, createDocumentIdentity('memory-project', PATH));
  ok(reopened.ok);
  const enemy = reopened.document.getSnapshot().enemy;
  ok(enemy !== null);
  deepEqual([enemy.experienceReward, enemy.goldReward], [40, 12]);
  equal(enemy.defeatProgram, 'Prg/wisp_win.prg');
  close();
});

test('appearance shows only battle and custom stances in stored order', async () => {
  const { el, close } = await open(enemyBytes());
  await act(() => { tabs(el)[1]!.click(); });
  equal(selected(el), 'Appearance');
  const headings = [...el.querySelectorAll('h3')].map((node) => node.textContent);
  ok(headings.includes('Battle stances'));
  ok(headings.includes('Custom stances'));
  ok(!headings.includes('Walk'));
  ok(!headings.includes('Idle'));
  ok(el.textContent?.includes('Rest'));
  ok(el.textContent?.includes('Special Move'));
  ok(el.textContent?.includes('Die'));
  ok(el.textContent?.includes('Cast'));
  close();
});

test('add to game opens the owning main file and the command is disabled without one', async () => {
  const opened: string[] = [];
  const withMain = await open(enemyBytes(), { mainPath: 'Main/quest.gam', openGameSettings: async (path) => { opened.push(path); return null; } });
  await runCommand(withMain.el, 'enemy.addToGame');
  deepEqual(opened, ['Main/quest.gam']);
  withMain.close();

  const answers: Array<() => Promise<string | null>> = [async () => 'The file is gone.', async () => { throw new Error('No access.'); }, async () => null];
  const broken = await open(enemyBytes(), { mainPath: 'Main/quest.gam', openGameSettings: async () => await answers.shift()!() });
  const told = () => [...broken.el.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent);
  await runCommand(broken.el, 'enemy.addToGame');
  deepEqual(told(), ['Game not opened · The file is gone.'], 'a game that cannot be opened is not silent (#5206)');
  await runCommand(broken.el, 'enemy.addToGame');
  deepEqual(told(), ['Game not opened · No access.']);
  await runCommand(broken.el, 'enemy.addToGame');
  deepEqual(told(), [], 'the message goes once the game opens');
  broken.close();

  const without = await open(enemyBytes());
  const registry = commandScopeRegistry(without.el.querySelector('.tkr-definition-workspace')!);
  const command = registry!.getCommands().find((candidate) => candidate.id === 'enemy.addToGame');
  equal(command?.disabled, true);
  ok(command?.disabledReason?.includes('No main file'));
  without.close();
});

test('a rejected or cancelled picker keeps the stored reference and reports why', async () => {
  const actions: Array<'cancel' | 'fail'> = ['cancel', 'fail'];
  const { doc, el, close } = await open(enemyBytes(), {
    pickAsset: async () => {
      const action = actions.shift();
      if (action === 'fail') throw new Error('The asset picker could not read the folder.');
      return { chosen: false as const };
    },
    open: async (path) => `${path} is missing.`,
    canOpen: () => true,
  });
  await act(() => { tabs(el)[2]!.click(); });
  const choose = button(el, 'enemy.chooseSpecialMoves');
  ok(choose);
  const edits = doc.getSnapshot().edits.length;
  await act(() => { choose.click(); });
  await settle();
  equal(doc.getSnapshot().enemy?.specialMoves[0], 'fireball.spc', 'a cancelled picker keeps the reference');
  equal(doc.getSnapshot().edits.length, edits);
  await act(() => { choose.click(); });
  await settle();
  equal(doc.getSnapshot().enemy?.specialMoves[0], 'fireball.spc');
  equal(status(el), 'The asset picker could not read the folder.');

  const field = input(el, 'Special move 1');
  ok(field);
  await act(() => { field.focus(); });
  const openButton = button(el, 'enemy.openReference');
  ok(openButton);
  await act(() => { openButton.click(); });
  await settle();
  ok(status(el).includes('fireball.spc is missing.'));
  close();
});

test('a text enemy opens read-only and explains why', async () => {
  const { doc, el, close } = await open(new Uint8Array(readFileSync(TEXT_ENEMY)));
  equal(doc.getSnapshot().enemy?.minor, 0);
  ok(doc.getSnapshot().readOnly !== null);
  ok(el.textContent?.includes('Toolkit 2 text enemy'));
  equal(input(el, 'Enemy name')?.disabled, true);
  close();
});
