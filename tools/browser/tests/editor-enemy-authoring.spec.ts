import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { BinaryReader, newProjectMainFile, readEnemy, writeEnemy, writeMainFile, type Enemy } from '@tk-reawakened/core';
import { expect, test, type Page } from '@playwright/test';
import { evaluateStoredRead } from "./support/stored-file.ts";

// Story 29.8 (#1734) in the shipped browser host: an enemy document edits its combat behaviour, moves, tactics,
// rewards and battle stances, saves, reopens and undoes through the real workbench.

const ENEMY = 'Enemy/wisp.ene';
const MAIN = 'Main/example.gam';
const ANIMATION = 'Misc/wisp.anm';

const animation = Array.from(readFileSync(new URL('../../../docs/spec/examples/versions/animation/animation_minor3.anm', import.meta.url)));

function enemyBytes(overrides: Partial<Enemy> = {}): number[] {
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
  return Array.from(written.value);
}

interface ProofWindow extends Window { __tkrTestFolder?: FileSystemDirectoryHandle }

async function openWorkbench(page: Page): Promise<string> {
  const main = writeMainFile({ ...newProjectMainFile(), projectPath: '' });
  if (!main.ok) throw new Error('The proof main file must serialize');
  const folder = `TkrEnemy-${randomUUID()}`;
  const files = [
    { path: MAIN, bytes: Array.from(main.value) },
    { path: ENEMY, bytes: enemyBytes() },
    { path: ANIMATION, bytes: animation },
  ];
  await page.addInitScript(async ({ inputs, name }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    for (const input of inputs) {
      let parent = root;
      const parts = input.path.split('/');
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part, { create: true });
      const handle = await parent.getFileHandle(parts.at(-1)!, { create: true });
      const writable = await handle.createWritable();
      await writable.write(new Uint8Array(input.bytes));
      await writable.close();
    }
    Object.defineProperty(window, 'showDirectoryPicker', { configurable: true, value: async () => root });
    (window as ProofWindow).__tkrTestFolder = root;
  }, { inputs: files, name: folder });
  await page.goto('/tools/browser/editor-web/index.html');
  await page.waitForFunction(() => (window as ProofWindow).__tkrTestFolder !== undefined);
  await page.getByRole('button', { name: 'Open project folder' }).click();
  await expect(page.getByLabel('Game title')).toBeVisible();
  return folder;
}

async function openFile(page: Page, path: string): Promise<void> {
  await page.getByRole('button', { name: 'Files', exact: true }).click();
  const parts = path.split('/');
  for (const name of parts.slice(0, -1)) {
    const row = page.getByRole('treeitem', { name: new RegExp(`^${name}, folder`) });
    await expect(row).toBeVisible();
    if (await row.getAttribute('aria-expanded') !== 'true') await row.dblclick();
  }
  await page.getByRole('treeitem', { name: new RegExp(`^${parts.at(-1)!.replaceAll('.', '\\.')},`) }).dblclick();
}

async function readProjectFile(page: Page, path: string): Promise<number[]> {
  return evaluateStoredRead(page, async (file) => {
    let handle = (window as ProofWindow).__tkrTestFolder!;
    const parts = file.split('/');
    for (const part of parts.slice(0, -1)) handle = await handle.getDirectoryHandle(part);
    return Array.from(new Uint8Array(await (await (await handle.getFileHandle(parts.at(-1)!)).getFile()).arrayBuffer()));
  }, path);
}

async function retype(page: Page, label: string, value: string): Promise<void> {
  const field = page.getByLabel(label, { exact: true });
  await field.fill(value);
  await field.blur();
}

function saved(bytes: readonly number[]): Enemy {
  const parsed = readEnemy(new BinaryReader(Uint8Array.from(bytes), ENEMY));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

test.use({ actionTimeout: 15_000, screenshot: 'only-on-failure' });

test('an enemy authors combat, moves, tactics, rewards and battle art, then saves, reopens and undoes', async ({ page }) => {
  test.setTimeout(180_000);
  await openWorkbench(page);
  await openFile(page, ENEMY);

  const editor = page.locator('.tkr-definition-workspace[aria-label="Enemy editor"]:visible');
  await expect(editor).toBeVisible();
  await expect(editor.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(editor.getByLabel('Enemy name', { exact: true })).toHaveValue('Bog Wisp');

  // Overview: identity, combat stats and the two separate critical chances.
  await retype(page, 'Enemy name', 'Fen Wisp');
  await retype(page, 'Health (HP)', '99');
  await retype(page, 'Critical hit received', '5');
  await retype(page, 'Critical hit dealt', '7');

  // Moves: keep the sparse first row, fill the empty second row, add and fill a strengths row.
  await editor.getByRole('tab', { name: 'Moves' }).click();
  await expect(editor.getByLabel('Special move 1', { exact: true })).toHaveValue('fireball.spc');
  await retype(page, 'Special move 2', 'heal.spc');
  await editor.getByLabel('Add strength row', { exact: true }).click();
  await retype(page, 'Strength 2', 'fireball.spc');

  // Tactics: a documented AI level, the custom AI flag and its program; the run-away program.
  await editor.getByRole('tab', { name: 'Tactics' }).click();
  await editor.locator('[data-command="enemy.setAiLevelVeryHigh"]').click();
  await editor.locator('[data-command="enemy.toggleCustomAi"]').click();
  await retype(page, 'AI program', 'Prg/wisp_ai.prg');
  await retype(page, 'Run-away program', 'Prg/wisp_run.prg');

  // Rewards.
  await editor.getByRole('tab', { name: 'Rewards' }).click();
  await retype(page, 'Experience reward', '40');
  await retype(page, 'Gold reward', '12');
  await retype(page, 'Defeat program', 'Prg/wisp_win.prg');

  // Battle art: the first battle stance, in the enemy's stored order, and a custom stance stays visible.
  await editor.getByRole('tab', { name: 'Appearance' }).click();
  // An enemy's stance switch offers only the families it stores: battle and custom, never walk or idle.
  const families = editor.getByRole('group', { name: 'Stance families' });
  await expect(families.getByRole('button', { name: 'Walk', exact: true })).toHaveCount(0);
  await expect(families.getByRole('button', { name: 'Idle', exact: true })).toHaveCount(0);
  await expect(families.getByRole('button', { name: 'Battle', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await retype(page, 'Rest animation file', ANIMATION);
  await expect(editor.getByText(/Unsaved enemy change|Graphics change recorded/).first()).toBeVisible();

  await page.getByRole('button', { name: 'Save active editor', exact: true }).click();
  await expect(page.getByRole('tab', { name: new RegExp(`^${ENEMY.replaceAll('.', '\\.')}$`) })).toBeVisible();
  const onDisk = saved(await readProjectFile(page, ENEMY));
  expect(onDisk.name).toBe('Fen Wisp');
  expect(onDisk.hp).toBe(99);
  expect(onDisk.criticalOn).toBe(5);
  expect(onDisk.criticalBy).toBe(7);
  expect(onDisk.specialMoves).toEqual(['fireball.spc', 'heal.spc']);
  expect(onDisk.strengths).toEqual(['', 'fireball.spc']);
  expect(onDisk.aiLevel).toBe(3);
  expect(onDisk.customAi).toBe(1);
  expect(onDisk.aiProgram).toBe('Prg/wisp_ai.prg');
  expect(onDisk.runAwayProgram).toBe('Prg/wisp_run.prg');
  expect(onDisk.experienceReward).toBe(40);
  expect(onDisk.goldReward).toBe(12);
  expect(onDisk.defeatProgram).toBe('Prg/wisp_win.prg');
  expect(onDisk.stances).toEqual([ANIMATION, 'fight.anm', 'defend.anm', 'special.anm', 'die.anm', '']);

  // Close and reopen: the real bytes come back through a fresh document.
  await page.getByRole('button', { name: `Close ${ENEMY}`, exact: true }).click();
  await openFile(page, ENEMY);
  const reopened = page.locator('.tkr-definition-workspace[aria-label="Enemy editor"]:visible');
  await expect(reopened.getByLabel('Enemy name', { exact: true })).toHaveValue('Fen Wisp');
  await expect(reopened.getByLabel('Health (HP)', { exact: true })).toHaveValue('99');

  // Undo takes back the last accepted edit in the reopened document.
  await retype(page, 'Enemy name', 'Temporary');
  await reopened.getByRole('tab', { name: 'Overview' }).click();
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+z');
  await expect(reopened.getByLabel('Enemy name', { exact: true })).toHaveValue('Fen Wisp');

  // Add to game opens the real main file, whose encounter pool owns the enemy list.
  await reopened.locator('[data-command="enemy.addToGame"]').click();
  await expect(page.locator('[data-tkr-editor="Game settings"]')).toBeVisible();
  await expect(page.getByRole('tab', { name: MAIN, exact: true })).toBeVisible();
});
