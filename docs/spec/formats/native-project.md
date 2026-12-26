# The project document (`.tkrproj`)

**Status: decided contract, first slice, `1.0.0-pre.1`.** Not implemented yet. This is a **Reawakened rule** for the editor's own metadata, not a Toolkit 3.1 behaviour. It registers only what [names, descriptions and groups](native-presentation.md) need; the rest of the project document is [still open](#not-decided-here) under [#3234](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3234). It sits on the common rules of [native-contracts.md](native-contracts.md). The schema is [tkr-project.schema.json](../schemas/tkr-project.schema.json).

**How it was decided.** The slice was taken on 2026-12-26 by the coordinating agent session under the owner's delegation, "Use your best recommendations". The owner has not ruled on it explicitly. It can be revisited.

## In plain words

A project can hold one small file, `project.tkrproj`, that remembers the friendly names you give to programs, pictures, sounds and older game files, and how you sorted the Game drawer into groups. It changes nothing in the game. The editor makes it only when you first name or group something that needs it. A project without it opens and runs as before, and your main game file (`.gam`) still holds every game setting.

## What it holds

| Key | Required | Meaning |
|---|---|---|
| `contract`, `version` | yes | The [stamp](native-contracts.md#stamp): `project`, `1.0.0-pre.1`. |
| `tags`, `metadata` | no | As on every native document. |
| `presentation` | no | The project's own [friendly name and description](native-presentation.md#the-presentation-mapping). |
| `organization` | no | [Game-drawer groups](#organization) and their members. |
| `resourcePresentation` | no | [Names and descriptions](#resourcepresentation) of programs, media files and legacy assets. |
| `pluginData` | no | The common [plugin blocks](native-contracts.md#plugin-blocks); see [plugin data](#plugin-data). |

The top level is closed. A key such as `game`, `startup`, `packages` or `build` is an error in this version.

It holds no game setting, no startup entry, no package list and no build setting. The `.gam` stays the **only** authority for those. It also holds no copy of anything a native document owns: a native document's name lives in that document.

```yaml
contract: project
version: 1.0.0-pre.1
presentation: {friendlyName: Brookvale Adventure, description: A small game about a village.}
organization:
  groups:
    - id: village-conversations
      category: programs
      name: Village conversations
  membership:
    - asset: Prg/old-man.prg
      group: village-conversations
resourcePresentation:
  - asset: Prg/old-man.prg
    presentation: {friendlyName: Talk to old man, description: The greeting shared by two villagers.}
```

The smallest document is the stamp alone.

## Where it lives

The project document is the `.tkrproj` file **directly in the game's project folder**, the folder that holds its type folders (`Boards/`, `Prg/` and the rest; [paths inside files](README.md#paths-inside-files)). The extension is compared with A to Z folded.

- A writer names it `project.tkrproj`. A reader accepts any one file with the extension there. A file named only `.tkrproj` has no name before the extension and is not one.
- Two or more such files are an error that names them all. None is used and nothing is written.
- A `.tkrproj` in any other folder is not this game's project document. A workspace with several games has at most one per game folder.

Every `asset` path inside it is relative to that folder.

## Asset paths

An `asset` is the path of a file in the project folder, with `/` between parts and the file's extension when it has one, such as `Prg/old-man.prg`. It has no leading `/`, no `\`, no `:`, no empty, `.` or `..` part and no control character (U+0000 to U+001F, or U+007F). It is compared with only A to Z folded ([identity](native-contracts.md#identity)) and written as the file system spells the file.

## `organization`

A mapping with two optional lists, `groups` and `membership`. No other key.

**A group** has exactly three keys, all required:

| Key | Meaning |
|---|---|
| `id` | A lowercase kebab-case id (`^[a-z0-9]+(-[a-z0-9]+)*$`), unique in the file. The editor makes it from the group's first name (its ASCII letters and digits, lowercased, other runs as `-`; `group` when nothing is left), adds `-2`, `-3` and so on when it is taken, and keeps it when the group is renamed. |
| `category` | One Game-drawer category from the table below. |
| `name` | One line of text, not empty or only spaces. |

**A membership** has exactly two keys, `asset` and `group` (a declared group's `id`). An asset appears once, so it has at most one home.

| `category` | Type folder | `category` | Type folder |
|---|---|---|---|
| `tiles` | `Tiles/` | `backgrounds` | `Bkrounds/` |
| `boards` | `Boards/` | `animations` | `Misc/` |
| `characters` | `Chrs/` | `bitmaps` | `Bitmap/` |
| `items` | `Item/` | `media` | `Media/` |
| `enemies` | `Enemy/` | `programs` | `Prg/` |
| `specialMoves` | `SpcMove/` | `fonts` | `Font/` |
| `statusEffects` | `StatusE/` | `plugins` | `Plugin/` |

A member may be any file under its category's folder, native documents included: membership is not a copy of anything the document owns. How groups behave is [native-presentation.md](native-presentation.md#groups).

## `resourcePresentation`

A list of entries with exactly two keys, `asset` and `presentation`, both required. `presentation` has at least one of `friendlyName` and `description`. An asset appears once.

Here and in the project's own `presentation`, a value that is empty or only spaces is refused, not read as unset.

An entry never names a native document: a path whose extension is in the [native registry](native-contracts.md#the-registry) is an error, because that document owns its own name.

## Unresolved entries

These are **not** errors. The entry is kept as written, reported, and ignored by the drawer. It is never matched to another file.

- No file is at the `asset` path. If the path returns, the entry applies again.
- A member's `asset` is not under its group's category folder.

## What a reader refuses

Each of these makes the whole document unreadable, with a located problem:

| Case | Example |
|---|---|
| A bad or missing [stamp](native-contracts.md#stamp), another contract, or a version this reader does not know | `contract: scene`; `version: 1.0.0` |
| An unknown key at any closed level | `game: {title: x}`; `name: x`; a group with `colour: red` |
| A value of the wrong shape | `groups: {}`; `membership: [Prg/a.prg]` |
| `presentation` that is not the closed mapping of text with something besides spaces | `presentation: Talk`; `presentation: {title: x}`; `friendlyName: " "` |
| A group without `id`, `category` or `name`, with a bad id, an unknown category or an empty name | `id: Village`; `category: scripts`; `name: " "` |
| Two groups with one `id` | |
| A membership naming a group that is not declared | `group: group-9` |
| An `asset` that is not a [valid path](#asset-paths) | `asset: ../x.prg`; `asset: Prg\a.prg`; `asset: /Prg/a.prg`; `asset: C:/a.prg` |
| Two memberships, or two `resourcePresentation` entries, for one asset after folding | `Prg/A.prg` and `prg/a.prg` |
| A `resourcePresentation` entry for a native document | `asset: Boards/town.tkrscn` |
| A `resourcePresentation` entry with no name and no description | `presentation: {}` |
| A plugin block that fails the [envelope](native-contracts.md#the-envelope) | `version: 1` |

## Writing

- **Only a creator's own command writes it**: naming, describing or grouping something whose metadata belongs here. Opening a project, importing and building never create or change it.
- A missing file is created with the stamp and that one change.
- A change is a [splice](native-contracts.md#preservation) into the text. Comments, order, quoting and line endings elsewhere stay as written. A change that would remove a comment, or alter a value shared through an anchor, is refused and the file is left as written.
- A new group is inserted in ASCII order of `id`; a new membership or presentation entry in ASCII order of the folded `asset`. Existing entries are never reordered. Two branches that add the same thing then add it at the same place, where Git reports a conflict.
- Clearing a name and description removes the entry; removing the last entry of a list removes the key, and an `organization` with no list left is removed too. Deleting a group removes it and its memberships. The editor never deletes the file, so undoing the first change leaves the stamp.

## A damaged or newer file

A project document that cannot be read (not UTF-8, not YAML, or refused above) is **reported and never overwritten**, not with defaults and not partly. The project opens, plays and builds as if the file were absent. No project name, group or external name is shown, and every command that would write it is refused with the reason until a person repairs or removes the file. A version this reader does not know is treated the same way.

## Build, run, play and packaging

The project document is editor-only. No build, run or play reads it, and it changes no output. A distribution package excludes every `.tkrproj` ([packaging-and-paths.md](packaging-and-paths.md)).

## Plugin data

`pluginData` is admitted, as on every native document, and preserved byte for byte. This version gives it no runtime use: **how a project's plugin data would reach a game (the carrier) is not decided**, and a distribution package leaves this file out, so nothing may depend on data here reaching a game.

## Not decided here

All of these stay with [#3234](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3234), and this slice settles none of them:

- The row-by-row `.gam` ledger: game settings, startup, packages and their order.
- The build mapping.
- The runtime plugin-data carrier.
- The output directory.
- Migration of a `.gam` into a project document, and import.

Also open: whether a command-line rename rewrites the paths held here. The editor's reviewed rename is the one that must ([lifecycle](native-presentation.md#lifecycle)).
