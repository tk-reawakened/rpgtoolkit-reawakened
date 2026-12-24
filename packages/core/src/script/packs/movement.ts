/** Movement and input built-ins (E-22, E-32, E-60; ticket 5.7). */
import type { Value } from "../../ports/value.ts";
import type { PlainData } from "../../ports/plain-data.ts";
import type { Wait } from "../../ports/wait.ts";
import type { InputButtonSlot, InputSection, RegisteredAction } from "../../save/sections/input.ts";
import { configureInput, createInputSection, effectiveActionControls, isValidControlId, rebindActionControls, resetPlayerBindings, unbindActionControl, upsertGameAction } from "../../input/input.ts";
import type { GameState } from "../../save/state.ts";
import type { SpriteActor, SpritePoint, Facing, MovementProvenance, SpritesSection } from "../../sprites/model.ts";
import { isDirectionMove, moveDestination } from "../../sprites/model.ts";
import { enqueueDirectionMove, enqueueScriptDirectionMove } from "../../sprites/movement.ts";
import { enqueueMove, enqueuePointPathMove, setWaypoint, itemKey } from "../../sprites/runtime.ts";
import type { Character } from "../../formats/actor/index.ts";
import { actorFromSource } from "../../sprites/model.ts";
import { createInitialPlayer } from "../../sprites/runtime.ts";
import { findPath } from "../../sprites/pathfinding.ts";
import { playStance } from "../../sprites/animation.ts";
import type { WorldBoard, WorldVector } from "../../world/model.ts";
import type { Arg, BuiltinDoc, BuiltinSpec } from "../builtins.ts";
import type { CommandEffect, CommandResult, CommandView } from "../plugin.ts";
import { ScriptError } from "../errors.ts";
import { readCharacter } from "../../formats/actor/character.ts";
import { BinaryReader } from "../../formats/binary/reader.ts";
import { actorInputFromCharacter } from "../../actors/hydrate.ts";
import { findObject, isDictionary } from "../objects.ts";
import { toNumberValue, toStringValue } from "../values.ts";

const PAUSE = 1;
const PATHFIND = 4;
const WAYPOINT = 8;
const WAYPOINT_LINK = 16;
const DIRECTIONS: readonly Facing[] = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
/** Where the actor's queue ends: the active step's target, then relative directions in order (R-65). */
function queueEnd(actorValue: SpriteActor): SpritePoint {
  let point: SpritePoint = actorValue.movement.active?.target ?? { x: actorValue.x, y: actorValue.y };
  for (const move of actorValue.queue.moves) point = moveDestination(move, point);
  return point;
}
/**
 * Every destination the actor still has, in the order R-69 reports them: the active step's target, each FIFO
 * entry's computed target (a direction is relative intent from the previous point, R-65), then a **copied**
 * waypoint's remaining points for its current cycle. A linked waypoint is not a queue and contributes nothing.
 */
function queuedTargets(actorValue: SpriteActor): SpritePoint[] {
  const active = actorValue.movement.active;
  const targets: SpritePoint[] = [];
  let point: SpritePoint = active?.target ?? { x: actorValue.x, y: actorValue.y };
  // R-69 item 5: a linked waypoint is not a queue, so even its in-progress step is not a counted entry. A
  // copied waypoint's step (source "waypoint-path") is a queued entry and is counted like any point route.
  if (active !== null && active.source !== "waypoint-link") targets.push({ x: point.x, y: point.y });
  for (const move of actorValue.queue.moves) {
    point = moveDestination(move, point);
    targets.push(point);
  }
  const waypoint = actorValue.queue.waypoint;
  if (waypoint !== null && !waypoint.live && waypoint.points.length > 0) {
    // Mirrors waypointMove's advance: the cursor is one past the last expanded point, so at the end of a
    // cycle the next one starts again at its first point, and `cycles` (0 = forever) bounds the count.
    let cycle = waypoint.cycle;
    let cursor = waypoint.cursor;
    if (cursor >= waypoint.points.length) {
      cycle += 1;
      cursor = 0;
    }
    if (waypoint.cycles === 0 || cycle < waypoint.cycles) targets.push(...waypoint.points.slice(cursor));
  }
  return targets;
}
/** Compared like battle.ts's actor resolver: case-insensitive, slashes unified. */
function foldedPathHandle(value: string): string {
  return value.replaceAll("\\", "/").trim().toLowerCase();
}
/**
 * The calling thread's `source`/`target` value (E-94/E-95), or `undefined` when `arg` is not one of those
 * handles; `null` when the slot is empty. The raw value stays inside the resolver.
 */
function contextSlotValue(state: GameState | undefined, threadId: number | undefined, arg: Value | undefined): string | null | undefined {
  if (typeof arg !== "string") return undefined;
  const token = arg.toLowerCase();
  if (token !== "source" && token !== "target") return undefined;
  const thread = state?.vm.threads.find((candidate) => candidate.id === threadId);
  return (token === "source" ? thread?.source : thread?.target) ?? null;
}
/**
 * The live sprite of `kind` that the calling thread's `source`/`target` handle names (E-94/E-95, THR-2):
 * `undefined` when `arg` is not one of those handles, `null` when the slot names no sprite of that kind.
 *
 * The engine writes an item key for an item's own thread (sprites/runtime.ts), a sprite id for a trigger
 * (triggers/runtime.ts) and `String(actorId)` for item use, equip and remove programs (vm.ts `pushItemHook`).
 * A numeric value is therefore the actor-id form and resolves only the sprite linked to that actor: reading
 * it as a sprite id, item handle or index would step an unrelated sprite whose number happens to equal the
 * actor id (#3328 review 3, #3331). Any other value matches the sprite forms first and then an actor record's
 * name or source. The command and the effect it queues share this resolver, so no raw slot value reaches a
 * second resolver and no numeric actor id can pick a different actor.
 */
function contextSprite(state: GameState | undefined, threadId: number | undefined, arg: Value | undefined, kind: "player" | "item"): SpriteActor | null | undefined {
  const context = contextSlotValue(state, threadId, arg);
  if (context === undefined || context === null) return context;
  const candidates = (kind === "player" ? state?.sprites.players : state?.sprites.items) ?? [];
  const wanted = foldedPathHandle(context);
  if (wanted === "") return null;
  if (/^\d+$/.test(wanted)) {
    return candidates.find((value) => value.actorId !== null && value.actorId !== undefined && String(value.actorId) === wanted) ?? null;
  }
  const sprite = candidates.find((value) =>
    foldedPathHandle(value.id) === wanted ||
    foldedPathHandle(value.source) === wanted ||
    (kind === "item" && foldedPathHandle(itemKey(value)) === wanted));
  if (sprite !== undefined) return sprite;
  const record = state?.actors.actors.find((actor) =>
    foldedPathHandle(actor.name) === wanted || foldedPathHandle(actor.source) === wanted);
  return record === undefined ? null : candidates.find((value) => value.actorId === record.id) ?? null;
}
/**
 * R-69 item 8: a handle that names no live player or item has no queue to report, with 3.1's message text.
 * A context handle resolves through `contextSprite`, so a numeric actor id never resolves an unrelated sprite.
 */
function pathActor(view: CommandView, kind: "player" | "item", arg: Value | undefined): SpriteActor {
  const state = view.state;
  const context = contextSprite(state, view.thread, arg, kind);
  if (context !== undefined) {
    if (context !== null) return context;
    throw new ScriptError("builtin.bad-arg", "player not found");
  }
  const candidates = (kind === "player" ? state?.sprites.players : state?.sprites.items) ?? [];
  if (typeof arg === "number" || typeof arg === "string") {
    const byId = candidates.find((value) => value.id === String(arg) || (kind === "item" && itemKey(value) === String(arg)));
    if (byId !== undefined) return byId;
    const index = typeof arg === "number" ? arg : Number(arg);
    if (Number.isInteger(index) && (typeof arg === "number" || arg.trim() !== "")) {
      const byIndex = kind === "player"
        ? candidates.find((value) => value.index === index) ?? candidates[index]
        : candidates.find((value) => value.handle === index || value.index === index);
      if (byIndex !== undefined) return byIndex;
    }
  }
  throw new ScriptError("builtin.bad-arg", "player not found");
}

function number(args: readonly Arg[], index: number, fallback = 0): number {
  const value = args[index]?.value;
  return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : fallback;
}
function string(args: readonly Arg[], index: number, fallback = ""): string {
  const value = args[index]?.value;
  return typeof value === "string" ? value : fallback;
}
function output(args: readonly Arg[], index: number, value: Value): readonly (readonly [number, Value])[] {
  return args[index]?.ref === null || args[index] === undefined ? [] : [[index, value]];
}
function sprites(view: CommandView) { return view.state?.sprites; }
function actor(view: CommandView, id: string, kind: "player" | "item"): SpriteActor | null {
  const state = view.state?.sprites;
  return kind === "player"
    ? state?.players.find((value) => value.id === id) ?? null
    : state?.items.find((value) => value.id === id) ?? null;
}
function playerIdFor(state: SpritesSection | undefined, arg: number | string | undefined): string {
  const fallback = state?.selectedPlayer ?? state?.players[0]?.id ?? "";
  if (typeof arg !== "number" && typeof arg !== "string") return fallback;
  if (arg === "") return fallback;
  const byId = state?.players.find((value) => value.id === String(arg));
  if (byId !== undefined) return byId.id;
  const index = typeof arg === "number" ? arg : Number(arg);
  if (Number.isInteger(index) && (typeof arg === "number" || arg.trim() !== "")) {
    return state?.players.find((value) => value.index === index)?.id ?? state?.players[index]?.id ?? fallback;
  }
  return fallback;
}
function itemIdFor(state: SpritesSection | undefined, arg: number | string | undefined): string {
  if (typeof arg === "string") {
    const byId = state?.items.find((value) => value.id === arg || itemKey(value) === arg);
    if (byId !== undefined) return byId.id;
    const handle = Number(arg);
    if (arg.trim() !== "" && Number.isInteger(handle)) {
      return state?.items.find((value) => value.handle === handle || value.index === handle)?.id ?? arg;
    }
    return arg;
  }
  const item = state?.items.find((value) => value.handle === arg || value.index === arg);
  return item?.id ?? "";
}

function itemIdForThread(state: GameState | undefined, threadId: number | undefined, arg: number | string | undefined): string {
  const context = contextSprite(state, threadId, arg, "item");
  if (context !== undefined) return context === null ? "" : context.id;
  return itemIdFor(state?.sprites, arg);
}
function playerIdForThread(state: GameState | undefined, threadId: number | undefined, arg: number | string | undefined): string {
  const context = contextSprite(state, threadId, arg, "player");
  if (context !== undefined) return context === null ? "" : context.id;
  return playerIdFor(state?.sprites, arg);
}
function playerId(view: CommandView, arg: number | string): string {
  return playerIdForThread(view.state, view.thread, arg);
}
function movementPlayerId(view: CommandView, arg: Value | undefined): string {
  const context = contextSprite(view.state, view.thread, arg, "player");
  if (context !== undefined) {
    if (context === null) throw new ScriptError("builtin.bad-arg", `unknown player handle "${String(arg)}"`);
    return context.id;
  }
  if (arg === undefined || arg === "") return playerIdFor(view.state?.sprites, undefined);
  if (typeof arg !== "number" && typeof arg !== "string") throw new ScriptError("builtin.bad-arg", "invalid player handle");
  const state = view.state?.sprites;
  const byId = state?.players.find((value) => value.id === String(arg));
  if (byId !== undefined) return byId.id;
  const index = typeof arg === "number" ? arg : Number(arg);
  if (Number.isInteger(index) && (typeof arg === "number" || arg.trim() !== "")) {
    const player = state?.players.find((value) => value.index === index) ?? state?.players[index];
    if (player !== undefined) return player.id;
  }
  throw new ScriptError("builtin.bad-arg", `unknown player handle "${String(arg)}"`);
}
function itemId(view: CommandView, arg: number | string): string {
  return itemIdForThread(view.state, view.thread, arg);
}
function blocking(view: CommandView): boolean {
  const thread = view.state?.vm.threads.find((value) => value.id === view.thread);
  return thread?.kind === "blocking";
}
function waitFor(view: CommandView, flags: number): boolean {
  const thread = view.state?.vm.threads.find((value) => value.id === view.thread);
  return blocking(view) || thread?.collect != null || (flags & PAUSE) !== 0;
}
function movementResult(view: CommandView, id: string, kind: "player" | "item", steps: number, flags: number, args: readonly Arg[], clearWhenEmpty = false): CommandResult {
  const actorValue = actor(view, id, kind);
  if (actorValue !== null && !actorValue.visible) throw new ScriptError("builtin.bad-arg", `cannot move hidden ${kind} "${id}"`);
  const effects: CommandEffect[] = [{ kind: "state-write", section: "sprites", args: args.map((arg) => arg.value as never) }];
  const waypoint = actorValue?.queue.waypoint;
  const pendingWaypoint = waypoint != null && waypoint.points.length > 0 &&
    (waypoint.cycles !== 0 || (waypoint.cycle === 0 && waypoint.cursor < waypoint.points.length));
  const pending = actorValue != null && !(clearWhenEmpty && (flags & 2) !== 0) &&
    (actorValue.movement.active !== null || actorValue.queue.moves.length > 0 || pendingWaypoint);
  if (!waitFor(view, flags) || actorValue === null || (steps === 0 && !pending)) return { value: null, effects };
  return { value: null, effects, wait: { kind: "sprite.movement", global: blocking(view), actor: id } };
}
/** Native spec sections the movement commands appear in (tools/command-docs/check.mjs compares these). */
const MOVEMENT_GROUPS = ["players-party-sprite-movement-31", "mouse-buttons-cursor-maps-11"] as const;
const ITEM_GROUPS = ["items-inventory-shop-gold-28"] as const;
const INPUT_GROUPS = ["message-window-text-fonts-30"] as const;
function docs(summary: string, behaviour: string, waits: BuiltinDoc["waits"] = { kind: "never", summary: "Does not wait." }, groups: readonly string[] = MOVEMENT_GROUPS): BuiltinDoc {
  return { summary, behaviour, groups: [...groups], tags: ["legacy"], waits };
}
function movementParams(): BuiltinSpec["params"] { return [{ name: "args", optional: true, byRef: false, variadic: true }]; }
function direction(value: string): Facing {
  const found = DIRECTIONS.find((candidate) => candidate.toLowerCase() === value.trim().toLowerCase());
  if (found === undefined) throw new ScriptError("builtin.bad-arg", `unknown movement direction "${value}"`);
  return found;
}
function directions(value: string): Facing[] {
  return value.split(",").filter((part) => part.trim() !== "").map(direction);
}
function pointsFromArgs(args: readonly Arg[], start: number): SpritePoint[] {
  const points: SpritePoint[] = [];
  for (let index = start; index + 1 < args.length; index += 2) points.push({ x: number(args, index), y: number(args, index + 1) });
  return points;
}
function vector(view: CommandView, id: string): WorldVector | null {
  return view.state?.world.board?.vectors?.find((value) => value.handle === id || String(value.handle) === id) ?? null;
}
function routePoints(board: WorldBoard, sprites: SpritesSection, actorValue: SpriteActor, goals: readonly SpritePoint[], clear: boolean): SpritePoint[] {
  let start = clear ? actorValue : queueEnd(actorValue);
  const points: SpritePoint[] = [];
  for (const goal of goals) {
    if (goal.x === start.x && goal.y === start.y) continue;
    const path = findPath(board, sprites, { ...actorValue, x: start.x, y: start.y }, goal, 1);
    points.push(...path.points);
    start = path.points.at(-1) ?? start;
  }
  return points;
}
function requestsTravel(actorValue: SpriteActor, points: readonly SpritePoint[], clear = false, queuedTail?: SpritePoint): boolean {
  const origin = clear ? actorValue : queuedTail ?? actorValue.movement.active?.target ?? actorValue;
  return points.some((point) => point.x !== origin.x || point.y !== origin.y);
}

function moveEffect(_name: string, args: readonly Arg[]): CommandEffect { return { kind: "state-write", section: "sprites", args: args.map((arg) => arg.value as never) }; }

function stanceResult(view: CommandView, id: string, kind: "player" | "item", stance: string, args: readonly Arg[]): CommandResult {
  const effects: CommandEffect[] = [moveEffect("stance", args)];
  const target = actor(view, id, kind);
  if (target === null || (kind === "player" && !target.visible)) return { value: null, effects };
  return {
    value: null,
    effects,
    wait: { kind: "sprite.stance", global: blocking(view), actor: id, stance },
  };
}
const PUSH: BuiltinSpec = {
  name: "push", aliases: [], params: movementParams(),
  doc: docs("Push the player with the specified handle, or the default player if no handle is specified, along the given directions. The direction should be a comma delimited, but...", "Queues each comma-separated direction as a 32-pixel step in modes 0 and 1 or an 8-pixel step in mode 2. A blocking program or the pause flag waits until that player's movement queue is idle; other threads continue.", { kind: "until-event", summary: "Waits for the player's queued movement to finish." }),
  call: (view, args) => {
    const id = movementPlayerId(view, args[1]?.value);
    const flags = number(args, 2);
    const dirs = directions(string(args, 0));
    const result = movementResult(view, id, "player", dirs.length, flags, args);
    if (!blocking(view) || dirs.length === 0) return result;
    return { ...result, effects: [{ kind: "state-write", section: "sprites", args: [args[0]?.value ?? "", args[1]?.value ?? "", args[2]?.value ?? 0, 1] as never }] };
  },
};
const PUSH_ITEM: BuiltinSpec = {
  name: "pushitem", aliases: [], params: movementParams(),
  doc: docs("Push an item in a direction. Each direction queues a fixed movement target, and pause or blocking waits for completion.", "Queues each comma-separated direction as a 32-pixel step in modes 0 and 1 or an 8-pixel step in mode 2. A blocking program or the pause flag waits until that item's movement queue is idle.", undefined, ITEM_GROUPS),
  call: (view, args) => {
    const id = itemId(view, args[0]?.value as number | string ?? "");
    const flags = number(args, 2);
    const dirs = directions(string(args, 1));
    return movementResult(view, id, "item", dirs.length, flags, args);
  },
};
const PLAYER_STEP: BuiltinSpec = {
  name: "playerstep", aliases: [], params: [{ name: "handle", optional: false, byRef: false, variadic: false }, { name: "x", optional: false, byRef: false, variadic: false }, { name: "y", optional: false, byRef: false, variadic: false }, { name: "flags", optional: true, byRef: false, variadic: false }],
  doc: docs("Move a player to a board point. The engine queues a deterministic path to `(x,y)`; a blocking thread or `tkMV_PAUSE` waits for movement completion.", "Finds a deterministic route to x,y, queues it, and waits only for a blocking thread or the pause flag."),
  call: (view, args) => { const id = movementPlayerId(view, args[0]?.value); const flags = number(args, 3); const value = actor(view, id, "player"); const state = view.state; const points = value === null || state?.world.board == null ? [] : routePoints(state.world.board, state.sprites, value, [{ x: number(args, 1), y: number(args, 2) }], (flags & 2) !== 0); return movementResult(view, id, "player", points.length, flags, args, true); },
};
const ITEM_STEP: BuiltinSpec = {
  name: "itemstep", aliases: [], params: [{ name: "handle", optional: false, byRef: false, variadic: false }, { name: "x", optional: false, byRef: false, variadic: false }, { name: "y", optional: false, byRef: false, variadic: false }, { name: "flags", optional: true, byRef: false, variadic: false }],
  doc: docs("Move an item to a board point. The engine queues a deterministic path and pause or blocking waits for completion.", "Finds a deterministic route to x,y, queues it, and waits only for a blocking thread or the pause flag.", undefined, ITEM_GROUPS),
  call: (view, args) => { const id = itemId(view, args[0]?.value as number | string ?? ""); const flags = number(args, 3); const value = actor(view, id, "item"); const state = view.state; const points = value === null || state?.world.board == null ? [] : routePoints(state.world.board, state.sprites, value, [{ x: number(args, 1), y: number(args, 2) }], (flags & 2) !== 0); return movementResult(view, id, "item", points.length, flags, args, true); },
};
function pathCommand(name: "playerpath" | "itempath"): BuiltinSpec {
  return { name, aliases: [], params: movementParams(), doc: docs(name === "playerpath" ? "Give a player one or more destinations. Points, path-find mode, and waypoint copy/link mode are queued deterministically; pause or blocking waits through a finite path, or through the first traversal of a forever waypoint." : "Give an item destinations. Points, path-find mode, and waypoint copy/link mode are queued deterministically; pause or blocking waits through a finite path, or through the first traversal of a forever waypoint.", "Queues explicit points, a deterministic path-find route, or a copied/live-linked waypoint vector. The pause flag or a blocking program waits for completion.", undefined, name === "itempath" ? ITEM_GROUPS : undefined), call: (view, args) => {
    const kind = name === "playerpath" ? "player" : "item";
    const flags = number(args, 1); const id = kind === "player" ? movementPlayerId(view, args[0]?.value) : itemId(view, args[0]?.value as number | string ?? ""); const value = actor(view, id, kind); const board = view.state?.world.board; let points = pointsFromArgs(args, 2);
    if ((flags & (WAYPOINT | WAYPOINT_LINK)) !== 0) { const source = vector(view, string(args, 2)); points = source?.points ?? []; }
    else if ((flags & PATHFIND) !== 0 && value !== null && board != null && view.state !== undefined) points = routePoints(board, view.state.sprites, value, points, (flags & 2) !== 0);
    return movementResult(view, id, kind, points.length, flags, args, true);
  } };
}
const PLAYER_LOCATION: BuiltinSpec = {
  name: "playerlocation", aliases: [],
  params: [{ name: "handle", optional: false, byRef: false, variadic: false }, { name: "x", optional: false, byRef: true, variadic: false }, { name: "y", optional: false, byRef: true, variadic: false }, { name: "layer", optional: false, byRef: true, variadic: false }],
  doc: docs("Read where a player is now. Pixel x/y and the one-based layer are written through the references.", "Returns the player's current pixel x,y and one-based layer immediately through by-reference outputs."),
  call: (view, args) => {
    const player = actor(view, playerId(view, args[0]?.value as number | string ?? ""), "player");
    const x = player?.visible ? player.x : 0;
    const y = player?.visible ? player.y : 0;
    const layer = player?.visible === false ? 0 : (player?.layer ?? 0) + 1;
    return { value: x, out: [...output(args, 1, x), ...output(args, 2, y), ...output(args, 3, layer)] };
  },
};
const ITEM_LOCATION: BuiltinSpec = { ...PLAYER_LOCATION, name: "itemlocation", doc: docs("Read where an item is now. Pixel x/y and the one-based layer are written through the references.", "Returns the item's current pixel x,y and one-based layer immediately through by-reference outputs.", undefined, ITEM_GROUPS), call: (view, args) => { const value = actor(view, itemId(view, args[0]?.value as number | string ?? ""), "item"); return { value: value?.x ?? 0, out: [...output(args, 1, value?.x ?? 0), ...output(args, 2, value?.y ?? 0), ...output(args, 3, (value?.layer ?? 0) + 1)] }; } };
const ACTIVE_PLAYER: BuiltinSpec = { name: "activeplayer", aliases: [], params: [{ name: "handle", optional: false, byRef: false, variadic: false }], doc: docs("Choose or read the active player. Selection is stored by stable player handle.", "Resolves the supplied stable player handle and commits the selected actor id through the party owner."), call: (view, args) => {
  const party = view.state?.party;
  const raw = args[0]?.value;
  const member = typeof raw === "number"
    ? party?.members.find((id) => id === raw)
    : typeof raw === "string"
      ? party?.members.find((id) => {
        const actorRecord = view.state?.actors.actors.find((candidate) => candidate.id === id);
        return actorRecord?.name === raw || actorRecord?.source === raw || String(id) === raw;
      })
      : undefined;
  if (member === undefined) return { value: null };
  return { value: null, effects: [{ kind: "state-write", section: "party", args: [{ type: "select", actorId: member }] }] };
} };
function partyMember(view: CommandView, handle: unknown): number | undefined {
  const party = view.state?.party;
  if (typeof handle !== "string" && typeof handle !== "number") return undefined;
  return party?.members.find((id) => {
    const actorRecord = view.state?.actors.actors.find((candidate) => candidate.id === id);
    return actorRecord?.name === String(handle) || actorRecord?.source === String(handle) || String(id) === String(handle);
  });
}
function partyFileActor(view: CommandView, file: unknown): number | undefined {
  if (typeof file !== "string") return undefined;
  return view.state?.actors.actors.find((candidate) => candidate.kind === "party" && (candidate.source === file || candidate.name === file))?.id;
}
function partyFileAction(name: "addplayer" | "restoreplayer", type: "add" | "restore"): BuiltinSpec {
  return { name, aliases: [], params: [{ name: "file", optional: false, byRef: false, variadic: false }], doc: docs(name === "addplayer" ? "Add a player to the party." : "Restore a player who was previously on the team.", "Applies a roster change through the party owner; addplayer requests and parses the character asset when it is not already hydrated."), call: (view, args) => {
    const file = string(args, 0);
    const actorId = partyFileActor(view, file);
    if (actorId !== undefined) return { value: null, effects: [{ kind: "state-write", section: "party", args: [{ type, actorId }] }] };
    if (type === "restore" || file === "") return { value: null };
    return {
      value: null,
      request: { kind: "asset", area: "characters", path: file },
      then: { command: "__party_addplayer_asset", args: [file] },
    };
  } };
}
const ADD_PLAYER = partyFileAction("addplayer", "add");
const RESTORE_PLAYER = partyFileAction("restoreplayer", "restore");
const NEW_PLAYER: BuiltinSpec = { name: "newplyr", aliases: ["newplayer"], params: [{ name: "file", optional: false, byRef: false, variadic: false }], doc: docs("Change the graphics of the main player to that of the file passed in. The file must be a character file (*.tem)", "Requests the character asset and updates graphics on the selected sprite while preserving actor identity, stats and roster position."), call: (_view, args) => ({
  value: null,
  request: { kind: "asset", area: "characters", path: string(args, 0) },
  then: { command: "__party_newplyr_asset", args: [string(args, 0)] },
}) };
function partyAction(name: "removeplayer" | "destroyplayer"): BuiltinSpec {
  return { name, aliases: [], params: [{ name: "handle", optional: false, byRef: false, variadic: false }], doc: docs(name === "removeplayer" ? "Remove a player from the party [to an old player list]." : "Permanently remove a player from the party.", "Resolves the documented player handle to its stable actor id and applies the membership change through the party owner."), call: (view, args) => {
    const actorId = partyMember(view, args[0]?.value);
    if (actorId === undefined) return { value: null };
    return { value: null, effects: [{ kind: "state-write", section: "party", args: [{ type: name === "removeplayer" ? "remove" : "destroy", actorId }] }] };
  } };
}
const REMOVE_PLAYER = partyAction("removeplayer");
const DESTROY_PLAYER = partyAction("destroyplayer");
function partyAssetContinuation(name: "__party_addplayer_asset" | "__party_newplyr_asset"): BuiltinSpec {
  return {
    name,
    aliases: [],
    params: [
      { name: "ok", optional: false, byRef: false, variadic: false },
      { name: "bytes", optional: false, byRef: false, variadic: false },
      { name: "file", optional: false, byRef: false, variadic: false },
    ],
    doc: { ...docs("Resume a character asset request.", "Parses the AssetReply bytes with the documented character reader and applies the resulting owner action."), access: "internal" },
    call: (_view, args) => {
      if (number(args, 0) === 0) return { value: null };
      const hex = string(args, 1);
      if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(hex)) throw new ScriptError("request.bad-reply", "character asset reply must be hexadecimal bytes");
      const bytes = new Uint8Array(hex.length / 2);
      for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
      const parsed = readCharacter(new BinaryReader(bytes));
      if (!parsed.ok) throw new ScriptError("format.character", parsed.error.message);
      const file = string(args, 2);
      if (name === "__party_addplayer_asset") {
        return {
          value: null,
          effects: [
            { kind: "state-write", section: "party", args: [{ type: "add", actor: actorInputFromCharacter(file, "party", parsed.value) } as never] },
            { kind: "state-write", section: "sprites", args: [file, hex] },
          ],
        };
      }
      return { value: null, effects: [{ kind: "state-write", section: "sprites", args: [file, hex] }] };
    },
};
}
const ADD_PLAYER_ASSET = partyAssetContinuation("__party_addplayer_asset");
const NEW_PLAYER_ASSET = partyAssetContinuation("__party_newplyr_asset");
const PLAYER_DIRECTION: BuiltinSpec = { name: "playerdirection", aliases: [], params: movementParams(), doc: docs("Read or set which way a player faces. The facing is one of the eight deterministic directions.", "Returns the current facing index, or emits an effect to set it when a direction is supplied."), call: (view, args) => { const value = actor(view, playerId(view, args[0]?.value as number | string ?? ""), "player"); if (args.length < 2) return { value: value === null ? 0 : DIRECTIONS.indexOf(value.facing) }; return { value: null, effects: [moveEffect("playerdirection", args)] }; } };
const PLAYER_SPEED: BuiltinSpec = { name: "playerspeed", aliases: [], params: movementParams(), doc: docs("Set how quickly a player walks. The speed is stored on the actor and affects its fixed-tick step cadence.", "Emits an effect changing the selected player's deterministic step delay."), call: (_view, args) => ({ value: null, effects: [moveEffect("playerspeed", args)] }) };
const ITEM_DIRECTION: BuiltinSpec = { ...PLAYER_DIRECTION, name: "itemdirection", doc: docs("Read or set which way an item faces. The facing is one of the eight deterministic directions.", "Returns the current facing index, or emits an effect to set it when a direction is supplied.", undefined, ITEM_GROUPS), call: (view, args) => { const value = actor(view, itemId(view, args[0]?.value as number | string ?? ""), "item"); if (args.length < 2) return { value: value === null ? 0 : DIRECTIONS.indexOf(value.facing) }; return { value: null, effects: [moveEffect("itemdirection", args)] }; } };
const ITEM_SPEED: BuiltinSpec = { ...PLAYER_SPEED, name: "itemspeed", doc: docs("Set how quickly an item walks. The speed is stored on the actor and affects fixed-tick cadence.", "Emits an effect changing the item's deterministic step delay.", undefined, ITEM_GROUPS), call: (_view, args) => ({ value: null, effects: [moveEffect("itemspeed", args)] }) };
const SPRITE_TRANSLUCENCY: BuiltinSpec = { name: "spritetranslucency", aliases: [], params: [{ name: "percent", optional: true, byRef: false, variadic: false }], doc: docs("Set how visible sprites remain under covered tiles.", "Sets one global percentage for players and items (default 50; stored as given, drawn clamped to 0 to 100); with no argument it returns the current percentage. The part of a sprite covered by a higher-layer tile is drawn again over that tile at this opacity: 0 hides it, 100 shows it fully. It is a presentation setting saved with the sprites section; it does not wait and takes effect on the next frame (E-31)."), call: (view, args) => args.length === 0 ? { value: view.state?.sprites.translucency ?? 50 } : { value: null, effects: [moveEffect("spritetranslucency", args)] } };
/** R-69: exactly one or exactly four arguments; the count includes the active step and both forms return it. */
function getPathCommand(name: "playergetpath" | "itemgetpath"): BuiltinSpec {
  const kind = name === "playergetpath" ? "player" : "item";
  const summary = `Show where ${kind === "player" ? "a player's" : "an item's"} queued destinations will end, including a step that only says which way to walk. With just a handle it returns how many destinations are waiting, counting the one being walked toward now, so ${kind === "player" ? "a player" : "an item"} standing still returns 0; with an index and two variables it writes that destination's whole-pixel point.`;
  return {
    name,
    aliases: [],
    acceptedCounts: [1, 4],
    params: [
      { name: "handle", optional: false, byRef: false, variadic: false },
      { name: "index", optional: true, byRef: false, variadic: false },
      { name: "x", optional: true, byRef: true, variadic: false },
      { name: "y", optional: true, byRef: true, variadic: false },
    ],
    doc: {
      ...docs(summary, "Accepts exactly one argument or exactly four. One argument returns the number of entries in the queue, counting the step in progress (idle returns 0). Four arguments also write the indexed destination's x and y as floor(value + 0.5) whole pixels, with index 0 the active step's target or the first queued entry when no step is active; a negative or out-of-range index writes nothing and raises nothing. A linked waypoint is not counted and a copied one is counted in full once per cycle. The call does not wait or change movement.", undefined, kind === "item" ? ITEM_GROUPS : undefined),
      throws: [
        { code: "arity.mismatch", when: "the call has an argument count other than one or four." },
        { code: "builtin.bad-arg", when: "the handle names no live player or item." },
      ],
    },
    call: (view, args) => {
      if (args.length !== 1 && args.length !== 4) {
        throw new ScriptError("arity.mismatch", `"${name}" takes 1 or 4 argument(s), got ${args.length}`);
      }
      const targets = queuedTargets(pathActor(view, kind, args[0]?.value));
      const point = args.length === 4 ? targets[Math.trunc(toNumberValue(args[1]?.value ?? 0))] : undefined;
      return point === undefined
        ? { value: targets.length }
        : { value: targets.length, out: [...output(args, 2, Math.floor(point.x + 0.5)), ...output(args, 3, Math.floor(point.y + 0.5))] };
    },
  };
}
const PLAYER_GET_PATH = getPathCommand("playergetpath");
const ITEM_GET_PATH = getPathCommand("itemgetpath");
const WANDER: BuiltinSpec = { name: "wander", aliases: [], params: [{ name: "handle", optional: false, byRef: false, variadic: false }, { name: "restrict", optional: true, byRef: false, variadic: false }], doc: docs("Let an item take a deterministic random step. The injected seed controls the chosen direction and the optional restriction.", "Draws one direction from the injected seedable RNG and emits a one-step item movement effect.", undefined, ITEM_GROUPS), call: (view, args) => { const id = itemId(view, args[0]?.value as number | string ?? ""); const draw = view.rng.nextUint32(); const dir = DIRECTIONS[draw % DIRECTIONS.length] ?? "S"; return { value: null, effects: [moveEffect("wander", [{ value: id, ref: null }, { value: dir, ref: null }, ...args])] }; } };
const WAIT: BuiltinSpec = { name: "wait", aliases: [], params: [{ name: "dest", optional: true, byRef: true, variadic: false }], doc: docs("Wait for a key press. The lowest unclaimed input sequence at or after the park sequence resumes the thread and is optionally written to `ret`.", "Parks the script until the lowest unclaimed key in the input queue is available, then returns it and optionally writes it by reference.", { kind: "until-input", summary: "Waits for a key press." }, INPUT_GROUPS), call: (_view, args) => ({ value: null, wait: { kind: "input.key", global: true, key: null, resumeRefs: args.flatMap((arg) => arg.ref === null ? [] : [arg.ref]) } as Wait }) };
const POINTER_FIELDS = ["x", "y", "buttons", "downs", "ups"] as const;
/** The baseline a `waitinput` call passes back: the five compared pointer fields of a previous result, or the record as it is now. */
function pointerBaseline(view: CommandView, last: Value | undefined): NonNullable<Extract<Wait, { readonly kind: "input.key" }>["pointer"]> {
  // RPGCode's `null` is 0, so an omitted, null or zero `last` all mean "the record as it is now".
  if (last === undefined || last === null || last === 0 || last === "") {
    const now = view.state?.input.pointer;
    return { x: now?.x ?? 0, y: now?.y ?? 0, buttons: now?.buttons ?? 0, downs: now?.downs ?? 0, ups: now?.ups ?? 0 };
  }
  if (typeof last !== "object" || !("kind" in last) || last.kind !== "object") throw new ScriptError("builtin.bad-arg", "waitinput: `last` must be the dictionary an earlier waitinput returned");
  const members = view.objectMembers?.(last.handle);
  if (members === undefined) throw new ScriptError("builtin.bad-arg", "waitinput: `last` must be a live dictionary");
  const found: Record<string, number> = {};
  for (const field of POINTER_FIELDS) {
    const value = members[field];
    if (typeof value !== "number" || !Number.isFinite(value)) throw new ScriptError("builtin.bad-arg", `waitinput: \`last\` has no numeric \`${field}\``);
    found[field] = Math.trunc(value);
  }
  return { x: found.x!, y: found.y!, buttons: found.buttons!, downs: found.downs!, ups: found.ups! };
}
const WAIT_INPUT: BuiltinSpec = {
  name: "waitinput", aliases: [], params: [{ name: "last", optional: true, byRef: false, variadic: false }],
  doc: {
    summary: "Wait for the next key or pointer change.",
    behaviour: "In plain terms: like `wait()`, but it also wakes for the mouse or a finger, so a menu written in RPGCode can answer hovers and taps; pass back the dictionary the previous call returned as `last` (omitted, `null` or 0 means the record as it is now) so nothing that happened while the script was busy is missed. Technically: parks as an input wait exactly like `wait()` (global, the lowest unclaimed key with the same sequence floor) and also resumes when the pointer record's `x`, `y`, `buttons`, `downs` or `ups` differs from the baseline, `last` when given or the record as it was when the command ran. Returns a dictionary `{ kind, key, x, y, buttons, downs, ups, downx, downy, button }`: `kind` is \"key\" or \"pointer\" (a key wins a same-tick tie), `key` is the key name or the empty string, and for a key the first five pointer fields repeat the baseline so the next call still sees a pointer change that arrived with it. `wait()` and `get()` never wake for the pointer.",
    groups: ["mouse-buttons-cursor-maps-11", "reawakened-additions-not-part-of-the-282-legacy-catalogue"],
    waits: { kind: "until-input", summary: "Waits for a key press or a pointer change." },
    throws: [{ code: "builtin.bad-arg", when: "`last` is not a dictionary carrying numeric x, y, buttons, downs and ups" }],
  },
  call: (view, args) => ({ value: null, wait: { kind: "input.key", global: true, key: null, pointer: pointerBaseline(view, args[0]?.value) } as Wait }),
};
const GET: BuiltinSpec = { name: "get", aliases: [], params: [{ name: "dest", optional: true, byRef: true, variadic: false }], doc: docs("Read the next buffered key. It claims that key's monotonic input sequence and optionally writes the name to `ret`.", "Returns and claims the lowest unclaimed key immediately, or returns an empty string when the buffer has no eligible key.", undefined, INPUT_GROUPS) , call: (view, args) => { const key = view.state?.input.keys.find((candidate) => !(view.state?.engine.claims ?? []).includes(candidate.seq)); if (key === undefined) return { value: "", out: output(args, 0, "") }; return { value: key.name, out: output(args, 0, key.name), effects: [{ kind: "state-write", section: "input", args: [key.seq] }] }; } };
const CLEAR_BUFFER: BuiltinSpec = { name: "clearbuffer", aliases: [], params: [], doc: docs("Empty the keyboard buffer. It claims every currently buffered sequence and lets the input owner prune them at the phase boundary.", "Claims every currently buffered key through the engine sequence protocol and removes only those claimed records immediately.", undefined, INPUT_GROUPS), call: (_view) => ({ value: null, effects: [{ kind: "state-write", section: "input", args: [] }] }) };
const SET_BUTTON: BuiltinSpec = { name: "setbutton", aliases: [], params: [{ name: "file", optional: false, byRef: false, variadic: false }, { name: "slot", optional: false, byRef: false, variadic: false }, { name: "x", optional: false, byRef: false, variadic: false }, { name: "y", optional: false, byRef: false, variadic: false }, { name: "width", optional: false, byRef: false, variadic: false }, { name: "height", optional: false, byRef: false, variadic: false }], doc: docs("Draw a button image and create its clickable slot. Replaces the same slot.", "Creates or replaces a button image and its independently clickable slot at pixel x,y with the supplied dimensions until clearButtons removes them."), call: (_view, args) => ({ value: null, effects: [{ kind: "state-write", section: "input", args: args.map((arg) => arg.value as never) }] }) };
const CHECK_BUTTON: BuiltinSpec = { name: "checkbutton", aliases: [], params: [{ name: "x", optional: false, byRef: false, variadic: false }, { name: "y", optional: false, byRef: false, variadic: false }, { name: "slot", optional: true, byRef: true, variadic: false }], doc: docs("Check whether an enabled button slot covers a pixel. Returns 1 on a hit and 0 otherwise.", "Returns 1 when the pixel is inside an enabled button slot, otherwise 0; it does not wait. Optionally writes the numeric slot number on a hit or 0 on a miss."), call: (view, args) => { const input = view.state?.input; const x = number(args, 0); const y = number(args, 1); const hit = input?.buttons.find((button): button is InputButtonSlot => "id" in button && button.enabled && x >= button.x && x < button.x + button.w && y >= button.y && y < button.y + button.h); const slot = hit === undefined ? 0 : Number(hit.id); return { value: hit === undefined ? 0 : 1, out: output(args, 2, Number.isFinite(slot) ? slot : 0) }; } };
const CLEAR_BUTTONS: BuiltinSpec = { name: "clearbuttons", aliases: [], params: [{ name: "slots", optional: true, byRef: false, variadic: true }], doc: docs("Remove selected button slots, or all slots when no slot is supplied.", "Removes every button image and slot, or only the numeric slots supplied, immediately and without waiting."), call: (_view, args) => ({ value: null, effects: [{ kind: "state-write", section: "input", args: args.map((arg) => arg.value as never) }] }) };
const MOUSE_MOVE: BuiltinSpec = { name: "mousemove", aliases: [], params: [{ name: "x", optional: false, byRef: true, variadic: false }, { name: "y", optional: false, byRef: true, variadic: false }], doc: docs("Read the pointer position. The current window-relative pixel x/y are written by reference without waiting.", "Returns the current window-relative pointer x and y through by-reference outputs without waiting."), call: (view, args) => ({ value: null, out: [...output(args, 0, view.state?.input.pointer.x ?? 0), ...output(args, 1, view.state?.input.pointer.y ?? 0)] }) };
const MOUSE_CLICK: BuiltinSpec = {
  name: "mouseclick", aliases: [],
  params: [
    { name: "x", optional: false, byRef: true, variadic: false },
    { name: "y", optional: false, byRef: true, variadic: false },
    { name: "noWait", optional: true, byRef: false, variadic: false },
  ],
  doc: docs("Wait for a click or read the current pointer position. Blocking mode resumes from the input event; noWait writes pixel x/y immediately.", "Writes the current pointer position immediately when noWait is true; otherwise parks until a click is available.", { kind: "until-event", summary: "Waits for a pointer click." }),
  call: (view, args) => {
    const pointer = view.state?.input.pointer;
    if (number(args, 2) !== 0) return { value: null, out: [...output(args, 0, pointer?.x ?? 0), ...output(args, 1, pointer?.y ?? 0)] };
    return { value: null, wait: {
      kind: "input.mouse", global: true, id: "mouseclick", payload: [pointer?.downs ?? 0],
      resumeRefs: args.slice(0, 2).flatMap((arg) => arg.ref === null ? [] : [arg.ref]),
    } };
  },
};
const PLAYER_STANCE: BuiltinSpec = { name: "playerstance", aliases: [], params: [{ name: "handle", optional: false, byRef: false, variadic: false }, { name: "stance", optional: false, byRef: false, variadic: false }, { name: "flags", optional: true, byRef: false, variadic: false }], doc: docs("Play a player's stance animation. The command waits for the animation owner to report completion.", "Starts the named stance through the sprite animation owner, then waits for that owner to report completion."), call: (view, args) => stanceResult(view, playerId(view, args[0]?.value as number | string ?? ""), "player", string(args, 1), args) };
const ITEM_STANCE: BuiltinSpec = { ...PLAYER_STANCE, name: "itemstance", doc: docs("Play an item's stance animation. The command waits for the animation owner to report completion.", "Starts the named item stance through the sprite animation owner, then waits for that owner to report completion.", undefined, ITEM_GROUPS), call: (view, args) => stanceResult(view, itemId(view, args[0]?.value as number | string ?? ""), "item", string(args, 1), args) };

const ERASE_ITEM: BuiltinSpec = {
  name: "eraseitem", aliases: [],
  params: [{ name: "handle", optional: false, byRef: false, variadic: false }],
  doc: docs("Hide a board item while keeping it in memory.",
    "Hides the item identified by the handle or the program's source immediately. Its multitask thread stops, or finishes battle cleanup first when it owns the current fight.", undefined, ITEM_GROUPS),
  call: (view, args) => {
    const handle = args[0]?.value;
    const id = typeof handle === "string" || typeof handle === "number" ? itemId(view, handle) : "";
    return { value: null, effects: [{ kind: "state-write", section: "sprites", args: [id] }] };
  },
};

const ACTION_GROUPS = ["actions-and-bindings-reawakened-only"] as const;
const REGISTERED_ACTION_RESERVED = new Set(["label", "icon", "group", "controls", "locked", "hidden"]);
function actionDoc(summary: string, behaviour: string, waits: BuiltinDoc["waits"] = { kind: "never", summary: "Does not wait." }): BuiltinDoc {
  return { summary, behaviour, groups: [...ACTION_GROUPS], waits, see: ["docs/spec/engine/rpgcode-functions.md#actions-and-bindings"] };
}
function parseActionFlag(value: Value | undefined, field: string): boolean {
  if (value === undefined) return false;
  if (typeof value === "boolean") return value;
  if (value === 0 || value === 1) return value === 1;
  throw new ScriptError("builtin.bad-arg", `registerAction: "${field}" must be a boolean`);
}
function parseNullableActionString(value: Value | undefined, field: string): string | null {
  if (value === undefined || value === null || value === 0) return null;
  if (typeof value === "string") return value;
  throw new ScriptError("builtin.bad-arg", `registerAction: "${field}" must be a string or null`);
}
function parseActionControlsValue(view: CommandView, value: Value | undefined): string[] {
  if (value === undefined || value === null || value === 0 || value === "") return [];
  if (typeof value === "string") {
    const controls = value.split(",").map((part) => part.trim());
    if (controls.some((control) => !isValidControlId(control))) {
      throw new ScriptError("builtin.bad-arg", "registerAction: controls must contain valid ControlId strings");
    }
    return controls;
  }
  if (typeof value === "object" && "handle" in value && view.state !== undefined) {
    const record = findObject(view.state.vm, value.handle);
    if (record !== undefined && isDictionary(record)) {
      const lengthValue = record.members.length;
      const rawItems = typeof lengthValue === "number" && Number.isInteger(lengthValue) && lengthValue >= 0
        ? Array.from({ length: lengthValue }, (_, index) => record.members[String(index)])
        : record.keys.map((key) => record.members[key]);
      return rawItems.map((entry) => {
        if (typeof entry !== "string" || !isValidControlId(entry)) {
          throw new ScriptError("builtin.bad-arg", "registerAction: controls must contain valid ControlId strings");
        }
        return entry;
      });
    }
  }
  throw new ScriptError("builtin.bad-arg", "registerAction: controls must be a string or list of ControlIds");
}
function parseRegisteredAction(view: CommandView, args: readonly Arg[]): RegisteredAction {
  const name = toStringValue(args[0]?.value ?? "");
  const defValue = args[1]?.value;
  if (typeof defValue !== "object" || defValue === null || !("handle" in defValue) || view.state === undefined) {
    throw new ScriptError("builtin.bad-arg", "registerAction: definition must be an object");
  }
  const record = findObject(view.state.vm, defValue.handle);
  if (record === undefined || !isDictionary(record)) {
    throw new ScriptError("builtin.bad-arg", "registerAction: definition must be a dictionary");
  }
  const members = record.members;
  if (typeof members.label !== "string" || members.label.trim().length === 0) {
    throw new ScriptError("builtin.bad-arg", "registerAction: definition.label must be a non-empty string");
  }
  const base: RegisteredAction = {
    name,
    label: members.label,
    icon: parseNullableActionString(members.icon, "icon"),
    group: parseNullableActionString(members.group, "group"),
    controls: parseActionControlsValue(view, members.controls),
    locked: parseActionFlag(members.locked, "locked"),
    hidden: parseActionFlag(members.hidden, "hidden"),
  };
  const extras: Record<string, PlainData> = {};
  for (const key of record.keys) {
    if (REGISTERED_ACTION_RESERVED.has(key)) continue;
    const val = members[key];
    if (val === undefined || (typeof val === "object" && val !== null)) continue;
    extras[key] = val as PlainData;
  }
  return { ...extras, ...base };
}
function cloneInputSection(input: InputSection): InputSection {
  return {
    ...input,
    actionRegistry: { ...input.actionRegistry },
    actionOrder: { ...input.actionOrder },
    registeredActions: input.registeredActions.map((entry) => ({ ...entry, controls: [...entry.controls] })),
    controlActions: { ...input.controlActions },
    actionPadMasks: { ...input.actionPadMasks },
    ...(input.gameBindings === undefined ? {} : { gameBindings: { ...input.gameBindings } }),
    ...(input.playerOverrides === undefined ? {} : { playerOverrides: { ...input.playerOverrides } }),
  };
}
function parseRebindControls(raw: string): string[] | null {
  if (raw.trim() === "") return null;
  const parts = raw.split(",").map((part) => part.trim());
  return parts.length > 0 && parts.every(isValidControlId) ? parts : null;
}
function isRegisteredActionName(input: InputSection | undefined, action: string): input is InputSection {
  return action !== "" && input !== undefined && Object.hasOwn(input.actionRegistry, action);
}
const REGISTER_ACTION: BuiltinSpec = {
  name: "registeraction", aliases: [],
  params: [{ name: "name", optional: false, byRef: false, variadic: false }, { name: "definition", optional: false, byRef: false, variadic: false }],
  doc: actionDoc("Define a game action: its label, icon, group, default controls, and whether it is locked or hidden.",
    "Registers a `game.*` action definition cleanly (label, icon, group, controls, locked, hidden) into the input binding owner without running game logic; repeated calls update metadata without changing `locked` (refused with `builtin.bad-arg` otherwise)."),
  call: (view, args) => {
    const definition = parseRegisteredAction(view, args);
    const probe = cloneInputSection(view.state?.input ?? createInputSection());
    const result = upsertGameAction(probe, definition);
    if (!result.ok) throw new ScriptError("builtin.bad-arg", result.reason);
    return { value: null, effects: [{ kind: "state-write", section: "input", args: [definition as unknown as PlainData] }] };
  },
};
const ACTION_DOWN: BuiltinSpec = {
  name: "actiondown", aliases: [],
  params: [{ name: "name", optional: false, byRef: false, variadic: false }],
  doc: actionDoc("Is the action held right now?", "Returns 1 when `name` is currently held and 0 otherwise, without waiting or claiming input; unknown actions return 0 and report `input.unknown-action` once."),
  call: (view, args) => {
    const name = toStringValue(args[0]?.value ?? "");
    const input = view.state?.input;
    if (!isRegisteredActionName(input, name)) {
      return { value: 0, ...(name === "" ? {} : { effects: [{ kind: "state-write", section: "input", args: [name] }] }) };
    }
    return { value: input.actions[name] === true ? 1 : 0 };
  },
};
const ACTION_PRESSED: BuiltinSpec = {
  name: "actionpressed", aliases: [],
  params: [{ name: "name", optional: false, byRef: false, variadic: false }],
  doc: actionDoc("Has the action been pressed since this call last claimed it?", "Claims the lowest unclaimed key-queue entry matching `name` through the shared sequence protocol and returns 1, or returns 0 when none is available; unknown actions report `input.unknown-action` once."),
  call: (view, args) => {
    const name = toStringValue(args[0]?.value ?? "");
    const input = view.state?.input;
    if (!isRegisteredActionName(input, name)) {
      return { value: 0, ...(name === "" ? {} : { effects: [{ kind: "state-write", section: "input", args: [name] }] }) };
    }
    const claimed = view.state?.engine.claims ?? [];
    const hit = input.keys.find((candidate) => !claimed.includes(candidate.seq) && candidate.resolvedActions?.includes(name) === true);
    if (hit === undefined) return { value: 0 };
    return { value: 1, effects: [{ kind: "state-write", section: "input", args: [name, hit.seq] }] };
  },
};
const ACTION_WAIT: BuiltinSpec = {
  name: "actionwait", aliases: [],
  params: [{ name: "name", optional: false, byRef: false, variadic: false }],
  doc: actionDoc("Wait for the action to be pressed, then return its name.", "Parks on `input.action` until an unclaimed press matching `name` arrives at or after park time and returns `name`; unknown actions report `input.unknown-action` once and return `\"\"` without waiting.", { kind: "until-input", summary: "Waits for a named action press." }),
  call: (view, args) => {
    const name = toStringValue(args[0]?.value ?? "");
    if (!isRegisteredActionName(view.state?.input, name)) {
      return { value: "", ...(name === "" ? {} : { effects: [{ kind: "state-write", section: "input", args: [name] }] }) };
    }
    return { value: null, wait: { kind: "input.action", global: true, action: name } as Wait };
  },
};
const ACTION_CONTROLS: BuiltinSpec = {
  name: "actioncontrols", aliases: [],
  params: [{ name: "name", optional: false, byRef: false, variadic: false }],
  doc: actionDoc("The action's bound control ids.", "Returns the action's effective controls joined by `,` in binding order (`(game controls − removed) + added`), or `\"\"` when unbound or unknown."),
  call: (view, args) => {
    const name = toStringValue(args[0]?.value ?? "");
    const input = view.state?.input;
    if (!isRegisteredActionName(input, name)) {
      return { value: "", ...(name === "" ? {} : { effects: [{ kind: "state-write", section: "input", args: [name] }] }) };
    }
    return { value: effectiveActionControls(input, name).join(",") };
  },
};
const REBIND_ACTION: BuiltinSpec = {
  name: "rebindaction", aliases: [],
  params: [{ name: "name", optional: false, byRef: false, variadic: false }, { name: "controls", optional: false, byRef: false, variadic: false }],
  doc: actionDoc("Add controls to an action as player overrides.", "Adds comma-separated `ControlId` strings to `name`'s player override layer without removing game defaults; returns 1 on success, or 0 for unknown/locked actions, invalid controls, or duplicates within the engine set."),
  call: (view, args) => {
    const name = toStringValue(args[0]?.value ?? "");
    const raw = toStringValue(args[1]?.value ?? "");
    const input = view.state?.input;
    if (!isRegisteredActionName(input, name)) {
      return { value: 0, ...(name === "" ? {} : { effects: [{ kind: "state-write", section: "input", args: [name] }] }) };
    }
    const controls = parseRebindControls(raw);
    if (controls === null || !rebindActionControls(input, name, controls, false).ok) return { value: 0 };
    return { value: 1, effects: [{ kind: "state-write", section: "input", args: [name, ...controls] }] };
  },
};
const UNBIND_ACTION: BuiltinSpec = {
  name: "unbindaction", aliases: [],
  params: [{ name: "name", optional: false, byRef: false, variadic: false }, { name: "control", optional: false, byRef: false, variadic: false }],
  doc: actionDoc("Remove one control from an action.", "Removes `control` from `name` (deleting an added override or recording a game default in `removed`) so it stops producing `name`; returns 1 on success or 0 when unknown, locked, or not bound."),
  call: (view, args) => {
    const name = toStringValue(args[0]?.value ?? "");
    const control = toStringValue(args[1]?.value ?? "").trim();
    const input = view.state?.input;
    if (!isRegisteredActionName(input, name)) {
      return { value: 0, ...(name === "" ? {} : { effects: [{ kind: "state-write", section: "input", args: [name] }] }) };
    }
    if (!unbindActionControl(input, name, control, false).ok) return { value: 0 };
    return { value: 1, effects: [{ kind: "state-write", section: "input", args: [name, control] }] };
  },
};
const RESET_BINDINGS: BuiltinSpec = {
  name: "resetbindings", aliases: [],
  params: [],
  doc: actionDoc("Discard every player override and return to the game's defaults.", "Clears the saved player override layer across all actions without affecting locked actions or game defaults."),
  call: () => ({ value: null, effects: [{ kind: "state-write", section: "input", args: [] }] }),
};

export const MOVEMENT_COMMANDS: readonly BuiltinSpec[] = [PUSH, PUSH_ITEM, PLAYER_STEP, ITEM_STEP, pathCommand("playerpath"), pathCommand("itempath"), PLAYER_LOCATION, ITEM_LOCATION, ACTIVE_PLAYER, ADD_PLAYER, REMOVE_PLAYER, RESTORE_PLAYER, DESTROY_PLAYER, NEW_PLAYER, ADD_PLAYER_ASSET, NEW_PLAYER_ASSET, PLAYER_DIRECTION, ITEM_DIRECTION, PLAYER_SPEED, ITEM_SPEED, SPRITE_TRANSLUCENCY, PLAYER_GET_PATH, ITEM_GET_PATH, WANDER, WAIT, WAIT_INPUT, GET, CLEAR_BUFFER, SET_BUTTON, CHECK_BUTTON, CLEAR_BUTTONS, MOUSE_MOVE, MOUSE_CLICK, PLAYER_STANCE, ITEM_STANCE, ERASE_ITEM, REGISTER_ACTION, ACTION_DOWN, ACTION_PRESSED, ACTION_WAIT, ACTION_CONTROLS, REBIND_ACTION, UNBIND_ACTION, RESET_BINDINGS];

export function applyInputEffect(state: GameState, name: string, args: readonly Value[], onUnknownAction?: (action: string) => void): void {
  const lower = name.toLowerCase();
  state.engine.claims ??= [];
  if (lower === "get") {
    const seq = numberValue(args[0]);
    if (!state.engine.claims.includes(seq)) state.engine.claims.push(seq);
    return;
  }
  if (lower === "clearbuffer") {
    for (const key of state.input.keys) if (!state.engine.claims.includes(key.seq)) state.engine.claims.push(key.seq);
    return;
  }
  if (lower === "registeraction") {
    const raw = args[0];
    if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
      upsertGameAction(state.input, raw as unknown as RegisteredAction);
    }
    return;
  }
  if (lower === "actiondown" || lower === "actionwait" || lower === "actioncontrols") {
    const action = typeof args[0] === "string" ? args[0] : "";
    if (action !== "" && !Object.hasOwn(state.input.actionRegistry, action)) onUnknownAction?.(action);
    return;
  }
  if (lower === "actionpressed") {
    const action = typeof args[0] === "string" ? args[0] : "";
    if (action !== "" && !Object.hasOwn(state.input.actionRegistry, action)) {
      onUnknownAction?.(action);
      return;
    }
    if (args.length >= 2) {
      const seq = numberValue(args[1]);
      if (!state.engine.claims.includes(seq)) state.engine.claims.push(seq);
    }
    return;
  }
  if (lower === "rebindaction") {
    const action = typeof args[0] === "string" ? args[0] : "";
    if (action !== "" && !Object.hasOwn(state.input.actionRegistry, action)) {
      onUnknownAction?.(action);
      return;
    }
    const controls = args.slice(1).filter((entry): entry is string => typeof entry === "string");
    if (controls.length > 0) rebindActionControls(state.input, action, controls, true);
    return;
  }
  if (lower === "unbindaction") {
    const action = typeof args[0] === "string" ? args[0] : "";
    if (action !== "" && !Object.hasOwn(state.input.actionRegistry, action)) {
      onUnknownAction?.(action);
      return;
    }
    const control = typeof args[1] === "string" ? args[1] : "";
    if (control !== "") unbindActionControl(state.input, action, control, true);
    return;
  }
  if (lower === "resetbindings") {
    resetPlayerBindings(state.input);
    return;
  }
  if (lower === "setbutton") {
    const [file, slot, x, y, width, height] = args;
    const numericSlot = numberValue(slot);
    const id = String(numericSlot);
    const buttons = state.input.buttons.filter((button) => !("id" in button && button.id === id) && !("asset" in button && button.slot === numericSlot));
    configureInput(state.input, { buttons });
    configureInput(state.input, { buttons: [...buttons, { id, x: numberValue(x), y: numberValue(y), w: numberValue(width), h: numberValue(height), action: id, enabled: true }] });
    state.input.buttons.push({ slot: numericSlot, asset: typeof file === "string" ? file : "", x: numberValue(x), y: numberValue(y), width: numberValue(width), height: numberValue(height) });
    return;
  }
  if (lower === "clearbuttons") {
    const numericSlots = args.map((value) => numberValue(value));
    const slots = numericSlots.map(String);
    if (slots.length === 0) {
      configureInput(state.input, { buttons: [] });
      return;
    }
    configureInput(state.input, { buttons: state.input.buttons.filter((button) => !("id" in button && slots.includes(button.id)) && !("asset" in button && numericSlots.includes(button.slot))) });
  }
}
function numberValue(value: Value | undefined): number { return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : 0; }
function movementProvenance(state: GameState, threadId: number): MovementProvenance {
  return state.triggers.active?.thread === threadId
    ? { kind: "trigger", thread: threadId }
    : { kind: "script", thread: threadId };
}
function takeOverPlayerMovement(state: GameState, threadId: number, playerId: string): void {
  const thread = state.vm.threads.find((value) => value.id === threadId);
  if (thread === undefined || thread.takeover.includes(playerId)) return;
  const player = state.sprites.players.find((value) => value.id === playerId);
  if (player === undefined) return;
  replaceActor(state, playerId, { queue: { ...player.queue, moves: [], waypoint: null } });
  thread.takeover = [...thread.takeover, playerId];
}
function afterTakeover(actor: SpriteActor, state: GameState, threadId: number): SpriteActor {
  const thread = state.vm.threads.find((value) => value.id === threadId);
  return thread !== undefined && !thread.takeover.includes(actor.id)
    ? { ...actor, queue: { ...actor.queue, moves: [], waypoint: null } }
    : actor;
}
export function applySpriteEffect(state: GameState, name: string, args: readonly Value[], threadId = 0): boolean {
  if (name === "spritetranslucency") {
    // E-31: the percentage of a sprite shown through the higher board content that covers it. 0 hides it, 100 is opaque.
    state.sprites.translucency = numberValue(args[0]);
    return true;
  }
  const idArg = name === "push" ? args[1] : args[0];
  const selected = state.sprites.selectedPlayer ?? state.sprites.players[0]?.id ?? "";
  const playerCommand = name === "push" || name === "playerstep" || name === "playerpath" || name === "playerdirection" || name === "playerspeed" || name === "playerstance";
  const itemCommand = name === "pushitem" || name === "itemstep" || name === "itempath" || name === "itemdirection" || name === "itemspeed" || name === "itemstance" || name === "wander";
  const numericOrStringId = typeof idArg === "number" || typeof idArg === "string" ? idArg : undefined;
  const playerId = playerCommand ? playerIdForThread(state, threadId, numericOrStringId) : selected;
  const id = itemCommand ? itemIdForThread(state, threadId, numericOrStringId) : playerCommand ? playerId : String(idArg ?? "");

  if (name === "__party_addplayer_asset") {
    const file = String(args[0] ?? "");
    const character = args[1] as unknown as Character;
    const member = state.actors.actors.find((value) => value.kind === "party" && value.source === file);
    if (member === undefined || state.sprites.players.some((value) => value.actorId === member.id)) return member !== undefined;
    const board = state.world.board ?? null;
    const selected = state.party.selected === member.id;
    createInitialPlayer(state.sprites, board, {
      id: `player:${member.id}`,
      actorId: member.id,
      kind: "player",
      source: file,
      x: board?.start?.x ?? 64,
      y: board?.start?.y ?? 64,
      layer: board?.start?.layer ?? 1,
      controlled: selected,
      visible: selected,
      character,
    });
    return true;
  }
  if (name === "__party_newplyr_asset") {
    const file = String(args[0] ?? "");
    const character = args[1] as unknown as Character;
    const player = state.sprites.players.find((value) => value.id === state.sprites.selectedPlayer);
    const board = state.world.board;
    if (player === undefined || board === null || board === undefined) return true;
    const graphic = actorFromSource({
      id: player.id, actorId: player.actorId ?? null, kind: "player", source: file,
      x: player.x, y: player.y, layer: player.layer, character,
    }, board, player.index, null);
    state.sprites.players = state.sprites.players.map((value) => value.id === player.id
      ? { ...value, source: file, visual: graphic.visual }
      : value);
    return true;
  }
  if (name === "newplyr" || name === "newplayer") {
    const player = state.sprites.players.find((value) => value.id === state.sprites.selectedPlayer);
    const graphic = state.sprites.players.find((value) => value.source === String(args[0] ?? ""));
    if (player === undefined || graphic === undefined) return true;
    state.sprites.players = state.sprites.players.map((value) => value.id === player.id ? { ...value, source: graphic.source, visual: graphic.visual } : value);
    return true;
  }
  const actor = playerCommand
    ? state.sprites.players.find((value) => value.id === id && (value.visible || name === "playerdirection" || name === "playerspeed"))
    : itemCommand
      ? state.sprites.items.find((value) => value.id === id)
      : [...state.sprites.players, ...state.sprites.items].find((value) => value.id === id || String(value.handle) === id);
  if (actor === undefined && name !== "activeplayer") return playerCommand || itemCommand;
  if (name === "activeplayer") { const target = String(args[0] ?? ""); state.sprites.selectedPlayer = state.sprites.players.find((value) => value.id === target || String(value.index) === target)?.id ?? state.sprites.selectedPlayer; return true; }
  const provenance = movementProvenance(state, threadId);
  if (name === "push" || name === "pushitem") {
    const dirs = directions(String(args[name === "push" ? 0 : 1] ?? ""));
    if (dirs.length === 0) return true;
    if (name === "push" && actor!.kind === "player") takeOverPlayerMovement(state, threadId, actor!.id);
    if (name === "push" && args[3] === 1) {
      actor!.queue.moves = actor!.queue.moves.filter((move) => move.pointer !== true);
      const active = actor!.movement.active;
      if (active?.pointer === true) {
        const { pointer: _pointer, ...continuation } = active;
        replaceActor(state, actor!.id, { movement: { ...actor!.movement, active: continuation } });
      }
    }
    const distance = state.world.movement.pushing === 1 ? 8 : 32;
    for (const [index, facing] of dirs.entries()) enqueueScriptDirectionMove(state.sprites, actor!.id, facing, distance, index === 0 && (numberValue(args[2]) & 2) !== 0, provenance);
    return true;
  }
  if (name === "playerstep" || name === "itemstep") {
    const board = state.world.board;
    if (board == null) return false;
    const clear = (numberValue(args[3]) & 2) !== 0;
    const movementActor = name === "playerstep" && !clear ? afterTakeover(actor!, state, threadId) : actor!;
    const points = routePoints(board, state.sprites, movementActor, [{ x: numberValue(args[1]), y: numberValue(args[2]) }], clear);
    if (clear) replaceActor(state, actor!.id, {
      queue: { moves: [], waypoint: null },
      movement: { ...actor!.movement, active: null, waitTicks: 0 },
      prev: null,
    });
    if (points.length === 0) return false;
    if (name === "playerstep" && actor!.kind === "player") takeOverPlayerMovement(state, threadId, actor!.id);
    for (const point of points) enqueueMove(state.sprites, actor!.id, { source: "path", target: point, facing: null, pathMode: 1, provenance });
    return true;
  }
  if (name === "playerpath" || name === "itempath") {
    const flags = numberValue(args[1]);
    const clear = (flags & 2) !== 0;
    const waypoint = (flags & (WAYPOINT | WAYPOINT_LINK)) !== 0;
    const points = waypoint
      ? state.world.board?.vectors?.find((value) => String(value.handle) === String(args[2]))?.points ?? []
      : pointsFromValues(args.slice(2));
    if (waypoint) {
      const thread = state.vm.threads.find((value) => value.id === threadId);
      const queuedTail = thread?.takeover.includes(actor!.id) ? queueEnd(actor!) : undefined;
      const travels = requestsTravel(actor!, points, clear, queuedTail);
      if (travels && name === "playerpath" && actor!.kind === "player") takeOverPlayerMovement(state, threadId, actor!.id);
      if (clear) replaceActor(state, actor!.id, {
        queue: { moves: [], waypoint: null },
        movement: { ...actor!.movement, active: null, waitTicks: 0 },
        prev: null,
      });
      if (!travels && name === "playerpath" && points.length > 0) return true;
      return setWaypoint(state.sprites, actor!.id, points, numberValue(args[3]), (flags & WAYPOINT_LINK) !== 0, provenance);
    }
    if ((flags & PATHFIND) !== 0) {
      const board = state.world.board;
      if (board == null) {
        if (clear) replaceActor(state, actor!.id, {
          queue: { moves: [], waypoint: null },
          movement: { ...actor!.movement, active: null, waitTicks: 0 },
          prev: null,
        });
        return false;
      }
      const movementActor = name === "playerpath" && !clear ? afterTakeover(actor!, state, threadId) : actor!;
      const route = routePoints(board, state.sprites, movementActor, points, clear);
      if (clear) replaceActor(state, actor!.id, {
        queue: { moves: [], waypoint: null },
        movement: { ...actor!.movement, active: null, waitTicks: 0 },
        prev: null,
      });
      if (route.length === 0) return false;
      if (name === "playerpath" && actor!.kind === "player") takeOverPlayerMovement(state, threadId, actor!.id);
      for (const point of route) enqueueMove(state.sprites, actor!.id, { source: "path", target: point, facing: null, pathMode: 1, provenance });
      return true;
    }
    if (clear) replaceActor(state, actor!.id, {
      queue: { moves: [], waypoint: null },
      movement: { ...actor!.movement, active: null, waitTicks: 0 },
      prev: null,
    });
    if (requestsTravel(actor!, points, clear) && name === "playerpath" && actor!.kind === "player") takeOverPlayerMovement(state, threadId, actor!.id);
    return enqueuePointPathMove(state.sprites, actor!.id, points, false, undefined, provenance);
  }
  if (name === "playerdirection" || name === "itemdirection") { const facing = direction(String(args[1] ?? args[0] ?? "S")); replaceActor(state, actor!.id, { facing }); return true; }
  if (name === "playerspeed" || name === "itemspeed") { replaceActor(state, actor!.id, { speed: numberValue(args[1] ?? args[0]) }); return true; }
  if (name === "wander") { enqueueDirectionMove(state.sprites, actor!.id, direction(String(args[1] ?? "S")), 0, false, false, provenance); return true; }
  if (name === "playerstance" || name === "itemstance") { return playStance(state.sprites, actor!.id, String(args[1] ?? ""), state.time.tick) !== null; }
  return false;
}
function pointsFromValues(values: readonly Value[]): SpritePoint[] {
  const points: SpritePoint[] = [];
  for (let index = 0; index + 1 < values.length; index += 2) {
    points.push({ x: numberValue(values[index]), y: numberValue(values[index + 1]) });
  }
  return points;
}
function replaceActor(state: GameState, id: string, update: Partial<SpriteActor>): void { state.sprites.players = state.sprites.players.map((value) => value.id === id ? { ...value, ...update } : value); state.sprites.items = state.sprites.items.map((value) => value.id === id ? { ...value, ...update } : value); }

export const MOVEMENT_PLUGIN = { id: "movement", version: "1.0.0", doc: { summary: "Movement, input and sprite-control commands.", groups: [] }, commands: MOVEMENT_COMMANDS } as const;
