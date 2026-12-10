---
type: feature
title: "Desktop workspace preferences and language services"
status: draft
risk: medium
ticket: 5
---

## Scope

Wire the shared workspace Game/Files, preferences, Monaco program view and language transport to the desktop platform-services adapter.

## Acceptance

Both workspace navigation modes open the same document identity; preference persists and can be changed; syntax and diagnostic feedback originate in the shared language service.

## Verification

Open a project, navigate from both views to the same file, edit a program, check language diagnostics, change a preference and reopen.

## Prerequisites and decisions

Depend on 11.4/11.5/11.7; Monaco is selected for standalone and VS Code retains native text.

## Delivered early (2026-12-09, owner decision)

The shared workbench with its Game/Files navigation, panels, editors, preferences and document actions now runs in
`host-desktop`: it reuses `host-web` (`createStoredFolderProject`, `createWorkbench`, `createDocumentActions`) rather
than moving that code. Still open here: Monaco and the language service, recent projects, and the restart proof for
preferences.
