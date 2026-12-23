// Every Help page of the shared editors has a VS Code command that opens it (#5301).
import { deepEqual, ok } from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { HELP_PAGES } from "../src/help-pages.ts";

const root = new URL("../../../", import.meta.url);

const FAKE_VSCODE = `
export const opened = [];
const registered = new Map();
export const commands = { registerCommand(id, run) { registered.set(id, run); return { dispose() {} }; }, executeCommand(id) { return registered.get(id)(); } };
export const env = { openExternal(uri) { opened.push(uri.text); return Promise.resolve(true); } };
export const Uri = { parse(text) { const url = new URL(text); return { text, scheme: url.protocol.slice(0, -1), authority: url.host, path: url.pathname }; } };
`;

test("each VS Code help command opens its page of the project documentation", async () => {
  const fakeUrl = `data:text/javascript,${encodeURIComponent(FAKE_VSCODE)}`;
  const hooks = registerHooks({
    resolve: (specifier, context, next) => specifier === "vscode" ? { url: fakeUrl, shortCircuit: true } : next(specifier, context),
  });
  try {
    const vscode = await import(fakeUrl) as { readonly opened: string[]; readonly commands: { executeCommand(id: string): Promise<void> } };
    const { registerProgramCommands } = await import("../src/program-commands.ts");
    registerProgramCommands({ subscriptions: [] } as unknown as Parameters<typeof registerProgramCommands>[0], () => 0);
    for (const { command } of HELP_PAGES) await vscode.commands.executeCommand(command);
    deepEqual(vscode.opened, HELP_PAGES.map(({ path }) => `https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/${path}`));
  } finally { hooks.deregister(); }
});

test("each page in docs/help has one contributed VS Code command", () => {
  deepEqual(HELP_PAGES.map(({ path }) => path).sort(), readdirSync(new URL("docs/help/", root)).map((name) => `docs/help/${name}`).sort());
  const manifest = JSON.parse(readFileSync(new URL("extensions/editor/package.json", root), "utf8")) as {
    readonly activationEvents: readonly string[];
    readonly contributes: { readonly commands: readonly { readonly command: string; readonly title: string }[] };
  };
  const palette = readFileSync(new URL("packages/editor-ui/src/command-palette.tsx", root), "utf8");
  for (const { command } of HELP_PAGES) {
    ok(manifest.activationEvents.includes(`onCommand:${command}`), command);
    ok(manifest.contributes.commands.some((entry) => entry.command === command && entry.title.startsWith("RPG Toolkit: Help: ")), command);
    ok(palette.includes(`id: "${command.slice("tkr.".length)}"`), `${command} has the browser command's own name`);
  }
});
