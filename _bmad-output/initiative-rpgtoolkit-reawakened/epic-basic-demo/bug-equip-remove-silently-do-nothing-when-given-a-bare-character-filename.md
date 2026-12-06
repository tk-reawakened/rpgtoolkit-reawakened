---
type: bug
title: "equip()/remove() silently do nothing when given a bare character filename"
ticket: bug-equip-remove-silently-do-nothing-when-given-a-bare-character-filename
status: done
---

# equip()/remove() silently do nothing when given a bare character filename

## Symptom, evidence and acceptance

Found while implementing Epic 33 story 33.2 (#4380).

## Symptom
`equip("rowan.tem", 3, "fencing-foil.itm")` in a program completes with no diagnostic and changes nothing (the item stays in inventory, `equipment` stays empty). The same call with `"Rowan"` (the character's name), `"chrs/rowan.tem"` or `"Chrs/rowan.tem"` equips correctly.

## Evidence
- `docs/spec/engine/rpgcode-functions.md` (Items, inventory, shop & gold): "`handle` accepts a player handle or character filename".
- `packages/core/src/script/packs/inventory.ts`, `partyActor()` compares the argument with `candidate.source.toLowerCase()`; an actor's `source` is stored with its folder (`chrs/rowan.tem`), so a bare filename never matches and `equip`/`remove` return `{ value: null }` (a silent no-op).
- Reproduced with a one-line board enter program on a project made from the new-project wizard's Empty first character: inventory after the call is `{"items":[{"source":"item/fencing-foil.itm","quantity":1}],"equipment":[]}`; with `"Rowan"` it is `{"quantity":0}` and `equipment:[{"slot":"right-hand"}]`.

## What proves the fix
Either `partyActor` also matches the character file's name without its type folder (as the spec says), or the spec and the command's own documentation say a project-relative `Chrs/...` path is required, and an unmatched handle raises a catchable diagnostic instead of silently doing nothing. A focused test covers all of: handle, bare filename, folder-qualified filename, and an unknown member.

Workaround in the 33.2 opening: the program uses the character handle `"Rowan"`.

## Acceptance gate

Superseded by main. The bug was fixed on main by PR #4776 (`partyActor` also matches a character file by its bare name), and main's canonical leaf for issue #4546 is `backlog/bug-equip-bare-character-filename.md`, which holds the tracker id. This file stays only as the Epic 33 story 33.2 discovery record, so it no longer carries `tracker_id`/`remote` (the ticket store allows one ticket per tracker id), and it does not create another issue or edit the shared ticket index.
