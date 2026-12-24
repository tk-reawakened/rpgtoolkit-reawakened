/** Fixed-tick actor movement and collision (E-22..E-30, R-50, R-51, R-54). */
import type { GameState, SectionKey } from "../save/state.ts";
import type { WorldBoard, WorldPoint, WorldVector } from "../world/model.ts";
import { findBlockingThread, hasLiveBlockingThread, type Thread } from "../script/state.ts";
import type { EdgePreflightOutcome, EdgePreflightRequest, EnginePhaseContext, EnginePhaseRegistration } from "../engine/engine.ts";
import type { PostEffect } from "../engine/effects.ts";
import {
  FACING,
  FACING_VECTOR,
  isDirectionMove,
  moveDestination,
  type Facing,
  type QueueSource,
  type SpriteActiveMove,
  type SpriteActor,
  type SpriteMove,
  type SpriteMovement,
  type SpritePoint,
  type SpritesSection,
  type WaypointLink,
  type MovementProvenance,
} from "./model.ts";
import { findPath } from "./pathfinding.ts";

const FP = 256;
const ADVANCE = 4 * FP;
const FREEZE_TICKS = 120;
const WAIT_TICKS = 120;
const SOLID = 1;
const UNDER = 2;
const STAIRS = 8;
/** E-138/R-66: the four board edges a step can leave by. */
type Edge = "N" | "S" | "E" | "W";
/** E-138: the board link slot for each edge direction. */
const EDGE_KEY: Record<Edge, "north" | "south" | "east" | "west"> = { N: "north", S: "south", E: "east", W: "west" };

export type MovementEvent = {
  readonly type: string;
  readonly tick: number;
  readonly actor?: string;
  readonly blocker?: string;
  readonly winner?: string;
  readonly loser?: string;
  readonly from?: number;
  readonly to?: number;
  readonly vector?: string;
  readonly blocked?: boolean;
  readonly distance?: number;
  readonly partyDistance256?: number;
  readonly direction?: Facing;
  /** R-66/E-138: the board edge that stopped or requested a step. */
  readonly edge?: Facing;
  readonly mode?: number;
  readonly goal?: SpritePoint;
  readonly route?: SpritePoint[];
  readonly via?: SpritePoint[];
  readonly expansions?: number;
  readonly capped?: boolean;
  readonly reached?: boolean;
  readonly goalAdjusted?: SpritePoint | null;
  readonly cache?: "hit" | "miss";

};
export type MovementOptions = {
  readonly gameSpeed?: number;
  readonly pixelMovement?: number;
  readonly onEvent?: (event: MovementEvent) => void;
  /** While true, pointer-queued moves still waiting in a queue do not start; a step already under way finishes. */
  readonly freezePointer?: boolean;
  /** Hold board item sprites in place, including any step already under way. */
  readonly pauseItems?: boolean;
  /**
   * Whether end-of-step processing runs for completed and blocked counted steps (R-64, R-68): the party step
   * counter's contribution, step-triggered programs and items, repeat distance and the random-battle test.
   * The engine sets it false exactly while a live blocking thread exists
   * (docs/spec/engine/movement-and-collision.md#r-68).
   */
  readonly endOfStepProcessing?: boolean;
  /**
   * R-66 linked board-edge preflight. Core performs no I/O: the engine supplies the load-for-checking, the
   * R-53 arrival test and the destination's cancelable `beforeEnter`. A direct caller without one still
   * requests the crossing, and the engine's edges phase performs the same preflight before it commits.
   */
  readonly preflightEdge?: (request: EdgePreflightRequest) => EdgePreflightOutcome;
};

function fixed(value: number): number {
  return Math.floor(value * FP + 0.5);
}
function px(value: number): number {
  return value / FP;
}
function pointFixed(point: SpritePoint | WorldPoint): [number, number] {
  return [fixed(point.x), fixed(point.y)];
}
function positionFixed(actor: SpriteActor): [number, number] {
  return [fixed(actor.x), fixed(actor.y)];
}
function cloneMovement(movement: SpriteMovement): SpriteMovement {
  return {
    active: movement.active === null ? null : {
      ...movement.active,
      start: { ...movement.active.start },
      target: { ...movement.active.target },
    },
    waitTicks: movement.waitTicks,
    pendingExit: movement.pendingExit,
    under: [...movement.under],
    lastStepTick: movement.lastStepTick,
    lastStepDistance: movement.lastStepDistance,
    lastStepProvenance: movement.lastStepProvenance,
    lastStepTarget: movement.lastStepTarget === null ? null : { ...movement.lastStepTarget },
    lastStepBlocked: movement.lastStepBlocked,
  };
}
function event(
  tick: number,
  type: string,
  values: Omit<MovementEvent, "tick" | "type"> = {},
  sink?: (event: MovementEvent) => void,
): void {
  sink?.({ type, tick, ...values });
}
function allActors(section: SpritesSection): SpriteActor[] {
  return [...section.players, ...section.items];
}
function drawId(section: SpritesSection, actor: SpriteActor): number {
  return actor.kind === "player" ? actor.index : section.players.length + actor.index;
}
function replaceActor(section: SpritesSection, actor: SpriteActor): void {
  if (actor.kind === "player") section.players = section.players.map((value) => value.id === actor.id ? actor : value);
  else section.items = section.items.map((value) => value.id === actor.id ? actor : value);
}
function updateActor(section: SpritesSection, id: string, update: (actor: SpriteActor) => SpriteActor): SpriteActor | null {
  const actor = allActors(section).find((value) => value.id === id);
  if (actor === undefined) return null;
  const next = update(actor);
  replaceActor(section, next);
  return next;
}
function vectorPoints(vector: WorldVector): [number, number][] {
  return vector.points.map(pointFixed);
}
function translateBase(actor: SpriteActor, x: number, y: number): [number, number][] {
  return actor.collisionBase.points.map((point) => [x + fixed(point.x), y + fixed(point.y)]);
}
function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}
function pointInPolygon(x: number, y: number, polygon: readonly [number, number][]): boolean {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; index += 1) {
    const current = polygon[index];
    const prior = polygon[previous];
    if (current === undefined || prior === undefined) continue;
    const intersects = (current[1] > y) !== (prior[1] > y) && x < (prior[0] - current[0]) * (y - current[1]) / (prior[1] - current[1]) + current[0];
    if (intersects) inside = !inside;
    previous = index;
  }
  return inside;
}
function segmentsIntersect(a: [number, number], b: [number, number], c: [number, number], d: [number, number]): boolean {
  const ab = cross(b[0] - a[0], b[1] - a[1], c[0] - a[0], c[1] - a[1]);
  const ab2 = cross(b[0] - a[0], b[1] - a[1], d[0] - a[0], d[1] - a[1]);
  const cd = cross(d[0] - c[0], d[1] - c[1], a[0] - c[0], a[1] - c[1]);
  const cd2 = cross(d[0] - c[0], d[1] - c[1], b[0] - c[0], b[1] - c[1]);
  return ((ab > 0 && ab2 < 0) || (ab < 0 && ab2 > 0) || ab === 0 && onSegment(a, b, c) || ab2 === 0 && onSegment(a, b, d))
    && ((cd > 0 && cd2 < 0) || (cd < 0 && cd2 > 0) || cd === 0 && onSegment(c, d, a) || cd2 === 0 && onSegment(c, d, b));
}
function onSegment(a: [number, number], b: [number, number], p: [number, number]): boolean {
  return p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0]) && p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1]);
}
function projection(points: readonly [number, number][], ax: number, ay: number): [number, number] {
  const first = points[0];
  if (first === undefined) return [0, 0];
  let min = first[0] * ax + first[1] * ay;
  let max = min;
  for (const point of points) {
    const value = point[0] * ax + point[1] * ay;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return [min, max];
}
function polygonsOverlap(left: readonly [number, number][], right: readonly [number, number][]): boolean {
  if (left.length < 3 || right.length < 3) return false;
  const shapes = [left, right];
  for (const shape of shapes) {
    for (let index = 0; index < shape.length; index += 1) {
      const a = shape[index];
      const b = shape[(index + 1) % shape.length];
      if (a === undefined || b === undefined) continue;
      const ax = -(b[1] - a[1]);
      const ay = b[0] - a[0];
      const one = projection(left, ax, ay);
      const two = projection(right, ax, ay);
      if (one[1] <= two[0] || two[1] <= one[0]) return false;
    }
  }
  return true;
}
function shapeHitsVector(shape: readonly [number, number][], vector: WorldVector): boolean {
  const points = vectorPoints(vector);
  if (points.length < 2) return false;
  if (vector.closed !== 0) return polygonsOverlap(shape, points);
  for (let index = 0; index + 1 < points.length; index += 1) {
    const a = points[index];
    const b = points[index + 1];
    if (a !== undefined && b !== undefined) {
      for (let edge = 0; edge < shape.length; edge += 1) {
        const c = shape[edge];
        const d = shape[(edge + 1) % shape.length];
        if (c !== undefined && d !== undefined && segmentsIntersect(a, b, c, d)) return true;
      }
      if (pointInPolygon(a[0], a[1], shape) || pointInPolygon(b[0], b[1], shape)) return true;
    }
  }
  return false;
}
function hitEdge(shape: readonly [number, number][], vector: WorldVector): [number, number] | null {
  const points = vectorPoints(vector);
  const segments = vector.closed !== 0 ? points.length : points.length - 1;
  const comparePoint = (a: [number, number], b: [number, number]): number => a[0] - b[0] || a[1] - b[1];
  let crossing: [[number, number], [number, number]] | null = null;
  let fallback: [[number, number], [number, number]] | null = null;
  const shapeX = shape.map((point) => point[0]);
  const shapeY = shape.map((point) => point[1]);
  const minX = Math.min(...shapeX);
  const maxX = Math.max(...shapeX);
  const minY = Math.min(...shapeY);
  const maxY = Math.max(...shapeY);
  const earlier = (a: [[number, number], [number, number]], b: [[number, number], [number, number]] | null): boolean =>
    b === null || (comparePoint(a[0], b[0]) || comparePoint(a[1], b[1])) < 0;
  for (let index = 0; index < segments; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    if (a === undefined || b === undefined) continue;
    const edge: [[number, number], [number, number]] = comparePoint(a, b) <= 0 ? [a, b] : [b, a];
    if (Math.max(a[0], b[0]) >= minX && Math.min(a[0], b[0]) <= maxX && Math.max(a[1], b[1]) >= minY && Math.min(a[1], b[1]) <= maxY && earlier(edge, fallback)) fallback = edge;
    for (let i = 0; i < shape.length; i += 1) {
      const c = shape[i];
      const d = shape[(i + 1) % shape.length];
      if (c !== undefined && d !== undefined && segmentsIntersect(a, b, c, d) && earlier(edge, crossing)) crossing = edge;
    }
  }
  const selected = crossing ?? fallback;
  return selected === null ? null : [selected[1][0] - selected[0][0], selected[1][1] - selected[0][1]];
}
function isGlancing(mx: number, my: number, ex: number, ey: number, iso: boolean): boolean {
  const crossAbs = Math.abs(cross(mx, my, ex, ey));
  const dotAbs = Math.abs(mx * ex + my * ey);
  return iso ? crossAbs * 100000 <= dotAbs * 196261 : crossAbs <= dotAbs;
}
function facingIndex(dx: number, dy: number): number {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax === 0 && ay === 0) return -1;
  if (ay * 1000 <= ax * 414) return dx > 0 ? 2 : 6;
  if (ax * 1000 <= ay * 414) return dy > 0 ? 4 : 0;
  if (dx > 0) return dy > 0 ? 3 : 1;
  return dy > 0 ? 5 : 7;
}
function ticksPerAdvance(speed: number, gameSpeed: number): number {
  const speedMs = Math.floor(speed * 1000 + 0.5);
  const clamped = Math.max(-4, Math.min(4, Math.trunc(gameSpeed)));
  const intervalNumerator = Math.max(1000, (speedMs - 100 * clamped) * 60);
  return Math.max(1, Math.floor((intervalNumerator + 500) / 1000));
}
function directionVector(facing: Facing): [number, number] {
  const vector = FACING_VECTOR[facing];
  return [vector[0], vector[1]];
}
function advancePoint(actor: SpriteActor, active: SpriteActiveMove, pixelMovement: number): { x: number; y: number; reached: boolean } {
  const [x, y] = positionFixed(actor);
  const target = pointFixed(active.target);
  const dx = target[0] - x;
  const dy = target[1] - y;
  // E-133/R-62: a pixel direction step covers four pixels on each axis in one advance.
  if (pixelMovement >= 1 && active.source === "direction" && Math.abs(dx) <= ADVANCE && Math.abs(dy) <= ADVANCE) {
    return { x: target[0], y: target[1], reached: true };
  }
  const distance = Math.floor(Math.sqrt(dx * dx + dy * dy));
  if (distance <= ADVANCE) return { x: target[0], y: target[1], reached: true };
  return { x: x + Math.trunc(dx * ADVANCE / distance), y: y + Math.trunc(dy * ADVANCE / distance), reached: false };
}
function boardHit(actor: SpriteActor, board: WorldBoard, x: number, y: number): WorldVector | null {
  const shape = translateBase(actor, x, y);
  return (board.vectors ?? []).find((vector) => vector.layer === actor.layer && vector.type === SOLID && shapeHitsVector(shape, vector)) ?? null;
}

/** Test an actor collision base at a pixel position against destination-board solids. */
export function boardCollisionAt(actor: SpriteActor, board: WorldBoard, x: number, y: number): WorldVector | null {
  return boardHit(actor, board, fixed(x), fixed(y));
}

function spriteHit(section: SpritesSection, actor: SpriteActor, x: number, y: number): SpriteActor | null {
  const shape = translateBase(actor, x, y);
  return allActors(section)
    .filter((other) => other.id !== actor.id && other.visible && other.layer === actor.layer)
    .sort((left, right) => drawId(section, left) - drawId(section, right))
    .find((other) => polygonsOverlap(shape, translateBase(other, fixed(other.x), fixed(other.y)))) ?? null;
}
function offBoard(actor: SpriteActor, board: WorldBoard, x: number, y: number): Edge | null {
  const points = actor.collisionBase.points;
  const left = Math.min(...points.map((point) => point.x));
  const top = Math.min(...points.map((point) => point.y));
  const right = Math.max(...points.map((point) => point.x));
  const bottom = Math.max(...points.map((point) => point.y));
  if (px(x) + left < 0) return "W";
  if (px(x) + right > board.width) return "E";
  if (px(y) + top < 0) return "N";
  if (px(y) + bottom > board.height) return "S";
  return null;
}
function free(section: SpritesSection, actor: SpriteActor, board: WorldBoard, x: number, y: number): boolean {
  return boardHit(actor, board, x, y) === null && spriteHit(section, actor, x, y) === null && offBoard(actor, board, x, y) === null;
}
// Entry runs synchronously. An open polyline can intersect every anchor in a board,
// without a convex run we can skip. Bound both sparse and geometry-heavy searches.
const MAX_ENTRY_ANCHORS = 65_536;
const ENTRY_POINT_BUDGET = 4_194_304;
function entryProbeLimit(section: SpritesSection, player: SpriteActor, board: WorldBoard): number {
  let points = 0;
  for (const vector of board.vectors ?? []) {
    if (vector.layer === player.layer && vector.type === SOLID) points += vector.points.length;
  }
  for (const group of [section.players, section.items]) {
    for (const sprite of group) {
      if (sprite.id !== player.id && sprite.visible && sprite.layer === player.layer) points += sprite.collisionBase.points.length;
    }
  }
  return Math.max(1, Math.min(MAX_ENTRY_ANCHORS, Math.floor(ENTRY_POINT_BUDGET / points)));
}

/**
 * E-19 (#5398): only an item occupying the arrival base justifies moving the player.
 * Return a pixel override, never move the blocker or weaken ordinary step collision.
 */
export function unblockedEntry(
  section: SpritesSection, player: SpriteActor, board: WorldBoard, origin: SpritePoint, layer: number, pixelMovement: number,
): SpritePoint | null {
  if (section.items.length === 0) return null;
  const shape = translateBase(player, fixed(origin.x), fixed(origin.y));
  if (!section.items.some((item) => item.visible && item.layer === layer &&
    polygonsOverlap(shape, translateBase(item, fixed(item.x), fixed(item.y))))) return null;

  const actor = player.layer === layer ? player : { ...player, layer };
  const step = pixelMovement === 0 ? STEP_TILE : STEP_PIXEL;
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const point of actor.collisionBase.points) {
    left = Math.min(left, point.x);
    top = Math.min(top, point.y);
    right = Math.max(right, point.x);
    bottom = Math.max(bottom, point.y);
  }
  const minX = -left;
  const minY = -top;
  const maxX = board.width - right;
  const maxY = board.height - bottom;
  if (minX > maxX || minY > maxY) return null;
  const canWalk = (x: number, y: number, dx: number, dy: number): boolean => {
    const endX = fixed(x + dx * step);
    const endY = fixed(y + dy * step);
    let walker = actor;
    // Tile input preflights the destination on the current layer before every advance (R-63).
    // Only a stair can change that result during this read-only probe.
    if (!free(section, walker, board, endX, endY)) return false;
    for (let distance = ADVANCE / FP; distance < step; distance += ADVANCE / FP) {
      const nextX = fixed(x + dx * distance);
      const nextY = fixed(y + dy * distance);
      if (!free(section, walker, board, nextX, nextY)) return false;
      const stair = stairAt(board, walker.layer, translateBase(walker, nextX, nextY));
      if (stair !== undefined && stair.attributes !== walker.layer) {
        walker = { ...walker, layer: stair.attributes };
        if (!free(section, walker, board, endX, endY)) return false;
      }
    }
    return true;
  };
  const xDistance = origin.x < minX ? minX - origin.x : origin.x > maxX ? origin.x - maxX : 0;
  const yDistance = origin.y < minY ? minY - origin.y : origin.y > maxY ? origin.y - maxY : 0;
  const minRadius = Math.max(1, Math.ceil(xDistance / step) + Math.ceil(yDistance / step));
  const maxXDistance = Math.max(Math.abs(minX - origin.x), Math.abs(maxX - origin.x));
  const maxYDistance = Math.max(Math.abs(minY - origin.y), Math.abs(maxY - origin.y));
  const limit = Math.ceil(maxXDistance / step) + Math.ceil(maxYDistance / step);
  let first: SpritePoint | null = null;
  let remaining = entryProbeLimit(section, actor, board);
  // Walk each diamond clockwise from north, visiting only anchors whose collision bases fit the board.
  for (let radius = minRadius; radius <= limit; radius += 1) {
    for (let side = 0; side < 4; side += 1) {
      const startX = origin.x + (side === 1 ? radius * step : side === 3 ? -radius * step : 0);
      const startY = origin.y + (side === 0 ? -radius * step : side === 2 ? radius * step : 0);
      const dx = side === 0 || side === 3 ? step : -step;
      const dy = side < 2 ? step : -step;
      let low = 0;
      let high = radius - 1;
      const minXIndex = (minX - startX) / dx;
      const maxXIndex = (maxX - startX) / dx;
      const minYIndex = (minY - startY) / dy;
      const maxYIndex = (maxY - startY) / dy;
      low = Math.max(low, Math.ceil(Math.min(minXIndex, maxXIndex)), Math.ceil(Math.min(minYIndex, maxYIndex)));
      high = Math.min(high, Math.floor(Math.max(minXIndex, maxXIndex)), Math.floor(Math.max(minYIndex, maxYIndex)));
      for (let i = low; i <= high; i += 1) {
        if (remaining === 0) return first;
        remaining -= 1;
        const x = startX + dx * i;
        const y = startY + dy * i;
        const solid = boardHit(actor, board, fixed(x), fixed(y));
        if (solid !== null && solid.closed === 0) continue;
        const sprite = solid === null ? spriteHit(section, actor, fixed(x), fixed(y)) : null;
        if (solid !== null || sprite !== null) {
          // For a closed base, each separating-axis test is an interval in the side index.
          // Their intersection is one interval too. Skip its entire blocked prefix, even
          // on a huge solid board. Open polylines above have no such guarantee.
          if (i === high) continue;
          const obstacle = sprite !== null
            ? translateBase(sprite, fixed(sprite.x), fixed(sprite.y)) : vectorPoints(solid!);
          const overlaps = (index: number): boolean => polygonsOverlap(
            translateBase(actor, fixed(startX + dx * index), fixed(startY + dy * index)), obstacle,
          );
          if (overlaps(high)) break;
          let clear = high;
          while (clear - i > 1) {
            const mid = Math.floor((i + clear) / 2);
            if (overlaps(mid)) i = mid;
            else clear = mid;
          }
          continue;
        }
        if (canWalk(x, y, 0, -1) || canWalk(x, y, 1, 0) || canWalk(x, y, 0, 1) || canWalk(x, y, -1, 0)) return { x, y };
        first ??= { x, y };
      }
    }
  }
  return first;
}

/** E-138: only the input-selected player is compared with the board's extent. */
function isSelectedPlayer(actor: SpriteActor): boolean {
  return actor.kind === "player" && actor.controlled === true;
}
function boardLink(board: WorldBoard, edge: Edge): string {
  return board.links?.[EDGE_KEY[edge]] ?? "";
}
/** R-66 item 6: only a board link is preflighted; a `.prg` link keeps E-48 and an empty link is solid. */
function isBoardLink(link: string): boolean {
  return link !== "" && !link.toLowerCase().endsWith(".prg");
}
type StepBlocker = { readonly vector: string | null; readonly sprite: string | null; readonly edge: Facing | null };
/**
 * R-63: test the collision base at the whole destination before the step advances. E-138: the selected
 * player's edge is part of that result and is combined after the vector result, so a link never clears a
 * solid; only an edge with no link is solid.
 */
function destinationBlocker(section: SpritesSection, actor: SpriteActor, board: WorldBoard, target: SpritePoint): StepBlocker | null {
  const vector = boardHit(actor, board, fixed(target.x), fixed(target.y));
  if (vector !== null) return { vector: vector.handle, sprite: null, edge: null };
  if (isSelectedPlayer(actor)) {
    const edge = offBoard(actor, board, fixed(target.x), fixed(target.y));
    if (edge !== null && boardLink(board, edge) === "") return { vector: null, sprite: null, edge };
  }
  const sprite = spriteHit(section, actor, fixed(target.x), fixed(target.y));
  return sprite === null ? null : { vector: null, sprite: sprite.id, edge: null };
}
/** Rebuild a relative direction entry from a stopped active step so a non-player can retry it (R-64 item 3). */
function retryMove(active: SpriteActiveMove): SpriteMove {
  const dx = fixed(active.target.x) - fixed(active.start.x);
  const dy = fixed(active.target.y) - fixed(active.start.y);
  return {
    source: "direction",
    direction: active.facing ?? FACING[facingIndex(dx, dy)] ?? "S",
    distance: Math.max(Math.abs(px(dx)), Math.abs(px(dy))),
    ...(active.provenance === undefined ? {} : { provenance: active.provenance }),
    ...(active.pointer === true ? { pointer: true as const } : {}),
  };
}
function finishActor(actor: SpriteActor, active: SpriteActiveMove, blocked: boolean, tpa: number, tick: number, sink?: (event: MovementEvent) => void, countedBlocked = false, endOfStep = true, refused = false): SpriteActor {
  const waypoint = actor.queue.waypoint;
  const waypointDone = waypoint !== null && waypoint.cycles !== 0 && waypoint.cursor >= waypoint.points.length && waypoint.cycle + 1 >= waypoint.cycles;
  const nextWaypoint = waypointDone ? null : waypoint;
  const queue = actor.queue.moves.length > 0 || nextWaypoint !== null;
  const dx = actor.x - active.start.x;
  const dy = actor.y - active.start.y;
  const distance = blocked ? 0 : Math.sqrt(dx * dx + dy * dy);
  // Distance travelled in 1/256 board pixels (docs/spec/engine/movement-and-collision.md#reawakened-party-steps):
  // integer deltas, Euclidean length, rounded half-up. Both pixel positions are whole 1/256 units, so
  // `fixed` is exact and the sum below is an exact integer.
  const dx256 = fixed(dx);
  const dy256 = fixed(dy);
  // R-64 (docs/spec/engine/movement-and-collision.md#r-64): a blocked player direction-style tile step is
  // consumed and counted as one tile even though the actor did not move. R-68: the party step counter's
  // contribution is part of end-of-step processing, so it is suppressed for completed and blocked steps
  // alike while a live blocking thread exists.
  const partyDistance256 = blocked
    ? (countedBlocked ? STEP_TILE * FP : 0)
    : (endOfStep ? Math.floor(Math.sqrt(dx256 * dx256 + dy256 * dy256) + 0.5) : 0);
  // R-66 item 3: a refused crossing is a blocked step that is not counted, so it must not look like a
  // finished step to the trigger and battle phases either: the previous step's record is left untouched.
  const movement = refused
    ? { ...cloneMovement(actor.movement), active: null, waitTicks: 0, pendingExit: null }
    : {
      ...cloneMovement(actor.movement),
      active: null,
      waitTicks: 0,
      lastStepTick: tick,
      lastStepDistance: distance,
      lastStepProvenance: active.provenance ?? { kind: "unknown" as const },
      lastStepTarget: countedBlocked ? { ...active.target } : null,
      lastStepBlocked: blocked,
    };
  if (!blocked) event(tick, "step-complete", { actor: actor.id, distance, partyDistance256 }, sink);
  const state = queue ? "moving" : "waiting";
  if (!queue) event(tick, "movement-complete", { actor: actor.id, blocked }, sink);
  return { ...actor, state, movement, queue: { ...actor.queue, waypoint: nextWaypoint }, ...(queue ? {} : { frozenUntil: null }), prev: { x: actor.x, y: actor.y } };
}
function collisionLoser(section: SpritesSection, actor: SpriteActor, blocker: SpriteActor, gameSpeed: number): SpriteActor {
  const actorMoving = actor.state === "moving";
  const blockerMoving = blocker.state === "moving";
  if (actorMoving !== blockerMoving) return actorMoving ? blocker : actor;
  if (actor.controlled !== blocker.controlled) return actor.controlled ? blocker : actor;
  const actorTicks = ticksPerAdvance(actor.speed, gameSpeed);
  const blockerTicks = ticksPerAdvance(blocker.speed, gameSpeed);
  if (actorTicks !== blockerTicks) return actorTicks < blockerTicks ? blocker : actor;
  return drawId(section, actor) > drawId(section, blocker) ? actor : blocker;
}
function resolveCollision(section: SpritesSection, actor: SpriteActor, blocker: SpriteActor, active: SpriteActiveMove, tick: number, gameSpeed: number, sink?: (event: MovementEvent) => void): void {
  const loser = collisionLoser(section, actor, blocker, gameSpeed);
  const winner = loser.id === actor.id ? blocker : actor;
  // docs/spec/engine/movement-and-collision.md#reawakened-solid-step-stop: choose priority before ending the step.
  const stopped = finishActor(actor, active, true, ticksPerAdvance(actor.speed, gameSpeed), tick, sink);
  replaceActor(section, stopped);
  if (loser.state === "frozen") return;
  const frozen = loser.id === actor.id ? stopped : loser;
  replaceActor(section, { ...frozen, state: "frozen", frozenUntil: tick + FREEZE_TICKS, movement: { ...cloneMovement(frozen.movement), active: null, waitTicks: 0 } });
  event(tick, "sprite-collision", { actor: actor.id, winner: winner.id, loser: loser.id, blocker: blocker.id }, sink);
}
function stairAt(board: WorldBoard, layer: number, shape: readonly [number, number][]): WorldVector | undefined {
  for (const vector of board.vectors ?? []) {
    if (vector.layer === layer && vector.type === STAIRS && shapeHitsVector(shape, vector)) return vector;
  }
  return undefined;
}
function applyPosition(actor: SpriteActor, x: number, y: number, facing: Facing | null, board: WorldBoard, tick: number, sink?: (event: MovementEvent) => void): SpriteActor {
  const nextX = px(x);
  const nextY = px(y);
  const shape = translateBase(actor, x, y);
  const stair = stairAt(board, actor.layer, shape);
  const nextLayer = stair?.attributes ?? actor.layer;
  if (stair !== undefined && nextLayer !== actor.layer) event(tick, "layer-change", { actor: actor.id, from: actor.layer, to: nextLayer, vector: stair.handle }, sink);
  const under = (board.vectors ?? []).filter((vector) => vector.layer === nextLayer && vector.type === UNDER && shapeHitsVector(shape, vector)).map((vector) => vector.handle);
  for (const id of under) if (!actor.movement.under.includes(id)) event(tick, "under-enter", { actor: actor.id, vector: id }, sink);
  for (const id of actor.movement.under) if (!under.includes(id)) event(tick, "under-leave", { actor: actor.id, vector: id }, sink);
  return { ...actor, x: nextX, y: nextY, layer: nextLayer, facing: facing ?? actor.facing, prev: { x: actor.x, y: actor.y }, advanced: { x: actor.x, y: actor.y, tick }, movement: { ...cloneMovement(actor.movement), under } };
}
function waypointMove(actor: SpriteActor): { readonly move: SpriteMove; readonly waypoint: WaypointLink } | null {
  const waypoint = actor.queue.waypoint;
  if (waypoint === null || waypoint.points.length === 0) return null;
  let cycle = waypoint.cycle;
  let cursor = waypoint.cursor;
  if (cursor >= waypoint.points.length) {
    cycle += 1;
    cursor = 0;
  }
  if (waypoint.cycles !== 0 && cycle >= waypoint.cycles) return null;
  const point = waypoint.points[cursor];
  if (point === undefined) return null;
  const nextWaypoint = { ...waypoint, cycle, cursor: cursor + 1 };
  return {
    move: { source: waypoint.live ? "waypoint-link" : "waypoint-path", target: { ...point }, facing: null, provenance: waypoint.provenance ?? { kind: "unknown" } },
    waypoint: nextWaypoint,
  };
}
/**
 * End a step blocked at its start, consuming only its own entry (R-64 item 1, R-66 item 3). The rest of
 * the queue and the waypoint stream stay as they were, and `prev` is cleared so the next entry starts on
 * the following update.
 */
function finishBlockedAtStart(
  section: SpritesSection,
  actor: SpriteActor,
  active: SpriteActiveMove,
  queue: SpriteActor["queue"],
  tick: number,
  tpa: number,
  sink: ((event: MovementEvent) => void) | undefined,
  detail: StepBlocker,
  counted: boolean,
  endOfStep: boolean,
  refused: boolean,
): void {
  event(tick, "blocked", {
    actor: actor.id,
    ...(detail.vector === null ? {} : { vector: detail.vector }),
    ...(detail.sprite === null ? {} : { blocker: detail.sprite }),
    ...(detail.edge === null ? {} : { edge: detail.edge }),
    blocked: true,
    ...(counted ? { partyDistance256: STEP_TILE * FP } : {}),
  }, sink);
  const moves = actor.queue.moves.length > 0 ? actor.queue.moves.slice(1) : actor.queue.moves;
  const consumed: SpriteActor = { ...actor, facing: active.facing ?? actor.facing, queue: { ...queue, moves } };
  replaceActor(section, { ...finishActor(consumed, active, true, tpa, tick, sink, counted, endOfStep, refused), prev: null });
}

function advanceActor(section: SpritesSection, actor: SpriteActor, board: WorldBoard, tick: number, gameSpeed: number, pixelMovement: number, freezePointer: boolean, endOfStepProcessing: boolean, preflightEdge: MovementOptions["preflightEdge"], sink?: (event: MovementEvent) => void): void {
  if (!actor.visible) return;
  if (actor.state === "frozen") {
    if (actor.frozenUntil !== null && tick >= actor.frozenUntil) {
      replaceActor(section, { ...actor, state: "waiting", frozenUntil: null, movement: { ...cloneMovement(actor.movement), active: null, waitTicks: 0 } });
      event(tick, "thaw", { actor: actor.id }, sink);
    }
    return;
  }
  let movement = cloneMovement(actor.movement);
  if (movement.active === null) {
    let next = actor.queue.moves[0];
    if (freezePointer && next?.pointer === true) {
      // A script owns the key queue: the click's route waits, untouched, and resumes with the block's end.
      if (actor.state === "moving") replaceActor(section, { ...actor, state: "waiting" });
      return;
    }
    let queue = actor.queue;
    if (next === undefined && actor.queue.waypoint !== null) {
      const waypoint = waypointMove(actor);
      if (waypoint !== null) {
        next = waypoint.move;
        queue = { ...actor.queue, waypoint: waypoint.waypoint };
      } else {
        queue = { ...actor.queue, waypoint: null };
      }
    }
    if (next === undefined) {
      if (actor.state === "moving") replaceActor(section, { ...actor, state: "waiting", queue, movement });
      else if (queue !== actor.queue) replaceActor(section, { ...actor, queue });
      return;
    }
    const move = next;
    const target = moveDestination(move, actor);
    const facing = isDirectionMove(move) ? move.direction : move.facing;
    const dx = target.x - actor.x;
    const dy = target.y - actor.y;
    const active: SpriteActiveMove = { source: move.source, start: { x: actor.x, y: actor.y }, target, facing, cadence: actor.prev !== null ? Math.max(0, ticksPerAdvance(actor.speed, gameSpeed) - 1) : 0, ignoreBoard: move.source === "points", tried: false, provenance: move.provenance ?? { kind: "unknown" }, ...(move.pathMode === undefined ? {} : { pathMode: move.pathMode }), ...(move.deferredComplete === true ? { deferredComplete: true } : {}), ...(move.pointer === true ? { pointer: true as const } : {}) };
    // R-66 item 1/E-138: at step start, before any advance or source-side commit, compare the selected
    // player's whole step target with the board extent. A board link is preflighted; an empty link is solid.
    const selected = isSelectedPlayer(actor);
    // E-138: the edge result is combined with the vector result, so the vector at the whole destination
    // is tested first and a link never clears a solid.
    // A point-style step ignores the source board's vectors (E-22), so for it the edge is tested without
    // the vector gate: the preflight, not the ignored vector, decides whether the step may start.
    const stepEdge = selected && (move.source === "points" || boardHit(actor, board, fixed(target.x), fixed(target.y)) === null)
      ? offBoard(actor, board, fixed(target.x), fixed(target.y))
      : null;
    if (stepEdge !== null) {
      const link = boardLink(board, stepEdge);
      if (isBoardLink(link)) {
        const outcome: EdgePreflightOutcome = preflightEdge?.({ actorId: actor.id, direction: stepEdge, link }) ?? "accepted";
        if (outcome === "pending") {
          // The destination is being fetched. Nothing was committed: the queue entry waits untouched.
          return;
        }
        if (outcome === "refused") {
          finishBlockedAtStart(section, actor, active, queue, tick, ticksPerAdvance(actor.speed, gameSpeed), sink, { vector: null, sprite: null, edge: stepEdge }, false, endOfStepProcessing, true);
          return;
        }
        // R-66 item 4: an accepted crossing is a placement, not a completed step. The edges phase switches
        // the board this tick and its placement cancels the active step and the queue.
        replaceActor(section, {
          ...actor,
          facing: stepEdge,
          state: "waiting",
          movement: { ...cloneMovement(movement), active: null, waitTicks: 0, pendingExit: stepEdge },
        });
        event(tick, "edge-exit", { actor: actor.id, direction: stepEdge }, sink);
        return;
      }
      if (link === "") {
        const counted = pixelMovement === 0 && move.source === "direction" && endOfStepProcessing;
        finishBlockedAtStart(section, actor, active, queue, tick, ticksPerAdvance(actor.speed, gameSpeed), sink, { vector: null, sprite: null, edge: stepEdge }, counted, endOfStepProcessing, false);
        return;
      }
      // A `.prg` link keeps E-48: the step runs and the first advance that would leave the board requests
      // the program, after the vector test.
    }
    movement = { ...movement, active };
    const moves = actor.queue.moves.length > 0 ? actor.queue.moves.slice(1) : actor.queue.moves;
    const nextActor: SpriteActor = { ...actor, state: "moving", queue: { ...queue, moves }, movement };
    replaceActor(section, nextActor);
    actor = nextActor;
    if (dx === 0 && dy === 0) {
      replaceActor(section, finishActor(actor, active, false, ticksPerAdvance(actor.speed, gameSpeed), tick, sink, false, endOfStepProcessing));
      return;
    }
  }
  actor = allActors(section).find((value) => value.id === actor.id) ?? actor;
  movement = cloneMovement(actor.movement);
  const active = movement.active;
  if (active === null) return;
  const tpa = ticksPerAdvance(actor.speed, gameSpeed);
  if (active.cadence > 0) {
    replaceActor(section, { ...actor, movement: { ...movement, active: { ...active, cadence: active.cadence - 1 } } });
    return;
  }
  const tileDirection = pixelMovement === 0 && active.source === "direction";
  // R-63/R-65 item 4: test the whole destination before every advance. A restored or migrated active step
  // therefore cannot move toward a destination that is already blocked.
  if (tileDirection) {
    const blocked = destinationBlocker(section, actor, board, active.target);
    if (blocked !== null) {
      const atStart = fixed(actor.x) === fixed(active.start.x) && fixed(actor.y) === fixed(active.start.y);
      const detail = {
        actor: actor.id,
        ...(blocked.vector === null ? {} : { vector: blocked.vector }),
        ...(blocked.sprite === null ? {} : { blocker: blocked.sprite }),
        ...(blocked.edge === null ? {} : { edge: blocked.edge }),
        blocked: true,
      };
      if (isSelectedPlayer(actor)) {
        const counted = atStart && endOfStepProcessing;
        event(tick, "blocked", { ...detail, ...(counted ? { partyDistance256: STEP_TILE * FP } : {}) }, sink);
        const finished = finishActor({ ...actor, facing: active.facing ?? actor.facing }, active, true, tpa, tick, sink, counted);
        // R-64 item 1: the next queued entry starts on the following update, whether or not this step was
        // counted. The previous-step marker is what delays a fresh entry by one advance cadence, so any
        // consumed blocked step clears it — a mid-step block and a script-owned block included.
        replaceActor(section, { ...finished, prev: null });
        return;
      }
      event(tick, "blocked", detail, sink);
      // E-138: a non-selected player is never blocked by a no-link edge, so only vectors and sprites reach
      // this retry path.
      const requeued = { ...actor, facing: active.facing ?? actor.facing, queue: { ...actor.queue, moves: [retryMove(active), ...actor.queue.moves] } };
      replaceActor(section, { ...finishActor(requeued, active, true, tpa, tick, sink), prev: null });
      return;
    }
  }
  const next = advancePoint(actor, active, pixelMovement);
  const direction = active.facing ?? FACING[facingIndex(next.x - fixed(actor.x), next.y - fixed(actor.y))] ?? actor.facing;
  const hit = active.ignoreBoard ? null : boardHit(actor, board, next.x, next.y);
  if (hit !== null) {
    const edge = hitEdge(translateBase(actor, next.x, next.y), hit);
    const movementVector: [number, number] = [next.x - fixed(actor.x), next.y - fixed(actor.y)];
    const iso = (board.coordType & 3) !== 0;
    if (pixelMovement >= 1 && edge !== null && isGlancing(movementVector[0], movementVector[1], edge[0], edge[1], iso)) {
      const facing = FACING.indexOf(direction);
      const candidates = [(facing + 7) % 8, (facing + 1) % 8].sort((left, right) => left - right);
      for (const candidate of candidates) {
        const vector = directionVector(FACING[candidate] ?? actor.facing);
        const amount = vector[0] === 0 || vector[1] === 0 ? ADVANCE : 724;
        const sx = fixed(actor.x) + vector[0] * amount;
        const sy = fixed(actor.y) + vector[1] * amount;
        if (free(section, actor, board, sx, sy)) {
          // R-54 item 3: the slide *turns the step*, so the slid point becomes the step's target and the
          // step ends on arriving there (one slide per step, as the rotated target is now reached).
          const moved = applyPosition(actor, sx, sy, FACING[candidate] ?? actor.facing, board, tick, sink);
          replaceActor(section, finishActor(moved, active, false, tpa, tick, sink, false, endOfStepProcessing));
          return;
        }
      }
    }
    if (tileDirection) {
      event(tick, "blocked", { actor: actor.id, vector: hit.handle, blocked: true }, sink);
      if (actor.kind !== "player" || actor.controlled !== true) {
        const requeued = { ...actor, facing: direction, queue: { ...actor.queue, moves: [retryMove(active), ...actor.queue.moves] } };
        replaceActor(section, { ...finishActor(requeued, active, true, tpa, tick, sink), prev: null });
      } else {
        const stopped = finishActor({ ...actor, facing: direction }, active, true, tpa, tick, sink);
        replaceActor(section, { ...stopped, prev: null });
      }
      return;
    }
    event(tick, "blocked", { actor: actor.id, vector: hit.handle, blocked: true }, sink);
    replaceActor(section, finishActor({ ...actor, facing: direction }, active, true, tpa, tick, sink));
    return;
  }
  // E-138: the edge is combined with the vector result and after it, and only the selected player is
  // tested. A board link was preflighted at step start; this path only covers a step whose start was
  // elsewhere (a restored or migrated active step) and the `.prg` link E-48 keeps.
  const exit = isSelectedPlayer(actor) ? offBoard(actor, board, next.x, next.y) : null;
  if (exit !== null) {
    const link = boardLink(board, exit);
    if (isBoardLink(link)) {
      const outcome: EdgePreflightOutcome = preflightEdge?.({ actorId: actor.id, direction: exit, link }) ?? "accepted";
      if (outcome === "pending") return;
      if (outcome === "refused") {
        event(tick, "blocked", { actor: actor.id, edge: exit, blocked: true }, sink);
        replaceActor(section, { ...finishActor({ ...actor, facing: exit }, active, true, tpa, tick, sink, false, endOfStepProcessing, true), prev: null });
        return;
      }
      // The accepted board-link fallback (a step whose start was elsewhere) is a placement, not a step.
      replaceActor(section, { ...actor, facing: exit, state: "waiting", movement: { ...movement, active: null, waitTicks: 0, pendingExit: exit } });
      event(tick, "edge-exit", { actor: actor.id, direction: exit }, sink);
      return;
    }
    // E-48 keeps the pre-R-66 behaviour exactly: a `.prg` link (and the unreachable empty-link fallback)
    // ends the step through finishActor, so its finished-step record, queue event and step-triggered
    // regions/items under the exiting tile behave as before this change.
    replaceActor(section, finishActor({ ...actor, facing: exit, movement: { ...movement, active: null, pendingExit: exit } }, active, true, tpa, tick, sink, false, endOfStepProcessing));
    event(tick, "edge-exit", { actor: actor.id, direction: exit }, sink);
    return;
  }
  const blocker = spriteHit(section, actor, next.x, next.y);
  if (blocker !== null) {
    // R-64 item 2: a direction-style sprite block is not a freeze for the initiating player.
    if (tileDirection) {
      event(tick, "blocked", { actor: actor.id, blocker: blocker.id, blocked: true }, sink);
      if (actor.kind !== "player" || actor.controlled !== true) {
        const requeued = { ...actor, facing: direction, queue: { ...actor.queue, moves: [retryMove(active), ...actor.queue.moves] } };
        replaceActor(section, { ...finishActor(requeued, active, true, tpa, tick, sink), prev: null });
      } else {
        const stopped = finishActor({ ...actor, facing: direction }, active, true, tpa, tick, sink);
        replaceActor(section, { ...stopped, prev: null });
      }
      return;
    }
    const following = active.source === "points" || active.source === "path" || active.source === "waypoint-path" || active.source === "waypoint-link";
    if (following && movement.waitTicks === 0 && !active.tried) {
      const diversion = findPath(board, section, actor, active.target, active.pathMode ?? 1);
      if (diversion.reached && diversion.points.length > 0) {
        const moves: SpriteMove[] = diversion.points.map((point) => ({ source: "path", target: { ...point }, facing: null, pathMode: active.pathMode ?? 1, deferredComplete: true, provenance: active.provenance ?? { kind: "unknown" }, ...(active.pointer === true ? { pointer: true as const } : {}) }));
        replaceActor(section, {
          ...actor,
          state: "moving",
          queue: { ...actor.queue, moves: [...moves, ...actor.queue.moves] },
          movement: { ...movement, active: null, waitTicks: 0 },
        });
        event(tick, "diversion", { actor: actor.id, blocker: blocker.id, via: diversion.points }, sink);
        return;
      }
      replaceActor(section, { ...actor, movement: { ...movement, active: { ...active, tried: true }, waitTicks: WAIT_TICKS } });
      event(tick, "waiting-for-blocker", { actor: actor.id, blocker: blocker.id }, sink);
      return;
    }
    if (following && movement.waitTicks > 0) {
      if (movement.waitTicks > 1) {
        replaceActor(section, { ...actor, movement: { ...movement, waitTicks: movement.waitTicks - 1 } });
        return;
      }
      replaceActor(section, { ...actor, queue: { ...actor.queue, moves: [] }, movement: { ...movement, active: null, waitTicks: 0 }, state: "frozen", frozenUntil: tick + FREEZE_TICKS });
      event(tick, "path-stopped", { actor: actor.id, blocker: blocker.id }, sink);
      return;
    }
    resolveCollision(section, actor, blocker, active, tick, gameSpeed, sink);
    return;
  }
  let moved = applyPosition(actor, next.x, next.y, direction, board, tick, sink);
  const vx = fixed(active.target.x) - fixed(active.start.x);
  const vy = fixed(active.target.y) - fixed(active.start.y);
  const passed = (fixed(active.target.x) - next.x) * vx + (fixed(active.target.y) - next.y) * vy <= 0;
  const done = next.reached || passed;
  if (done) {
    if (active.deferredComplete === true && moved.queue.moves.length === 0 && moved.queue.waypoint === null) {
      moved = { ...moved, state: "moving", movement: { ...cloneMovement(moved.movement), active: { ...active, cadence: 0, deferredComplete: false } } };
    } else {
      moved = finishActor(moved, active, false, tpa, tick, sink, false, endOfStepProcessing);
    }
  } else {
    moved = { ...moved, state: "moving", movement: { ...cloneMovement(moved.movement), active: { ...active, cadence: tpa - 1 } } };
  }
  replaceActor(section, moved);
}

/** One direction step's length in board pixels (E-23, ruled 2026-11-04): 32 px in tile movement, 4 px in either pixel mode. */
const STEP_TILE = 32;
const STEP_PIXEL = 4;

/** Convert a direction command to one deterministic target and enqueue it. */
export function enqueueDirectionMove(section: SpritesSection, id: string, facing: Facing, pixelMovement = 0, clear = false, preserveCadence = false, provenance: MovementProvenance = { kind: "input" }): boolean {
  const distance = pixelMovement === 0 ? STEP_TILE : STEP_PIXEL;
  return enqueueDirectionDistanceMove(section, id, facing, distance, clear, preserveCadence, provenance);
}
/** Scripted direction strings use whole tiles or quarter tiles, independently of keyboard step size. */
export function enqueueScriptDirectionMove(section: SpritesSection, id: string, facing: Facing, distance: number, clear = false, provenance: MovementProvenance = { kind: "script", thread: 0 }): boolean {
  return enqueueDirectionDistanceMove(section, id, facing, distance, clear, false, provenance);
}
function enqueueDirectionDistanceMove(section: SpritesSection, id: string, facing: Facing, distance: number, clear: boolean, preserveCadence = false, provenance: MovementProvenance = { kind: "input" }): boolean {
  return updateActor(section, id, (value) => ({
    ...value,
    state: value.visible ? "moving" : value.state,
    prev: clear && !preserveCadence ? null : value.prev,
    movement: clear ? { ...cloneMovement(value.movement), active: null, waitTicks: 0 } : value.movement,
    queue: {
      ...value.queue,
      waypoint: clear ? null : value.queue.waypoint,
      moves: [...(clear ? [] : value.queue.moves), { source: "direction", direction: facing, distance, provenance }],
    },
  })) !== null;
}

/** Advance all actors in stable draw order for one movement phase. */
export function runMovementPhase(section: SpritesSection, board: WorldBoard | null, tick: number, options: MovementOptions = {}): MovementEvent[] {
  if (board === null) return [];
  normaliseMovementState(section);
  const events: MovementEvent[] = [];
  const sink = (record: MovementEvent): void => { events.push(record); options.onEvent?.(record); };
  const pixelMovement = options.pixelMovement ?? 0;
  const gameSpeed = options.gameSpeed ?? 0;
  const actors = allActors(section).sort((left, right) => drawId(section, left) - drawId(section, right));
  for (const original of actors) {
    let actor = allActors(section).find((value) => value.id === original.id);
    // Prior coordinates belong to one tick, including ticks that only wait, stay frozen or decrement cadence.
    if (actor !== undefined && actor.prev !== null && (actor.prev.x !== actor.x || actor.prev.y !== actor.y)) {
      actor = { ...actor, prev: { x: actor.x, y: actor.y } };
      replaceActor(section, actor);
    }
    if (actor !== undefined && !(options.pauseItems === true && actor.kind === "item")) {
      advanceActor(section, actor, board, tick, gameSpeed, pixelMovement, options.freezePointer === true, options.endOfStepProcessing !== false, options.preflightEdge, sink);
    }
  }
  return events;
}

/** docs/spec/engine/movement-and-collision.md#reawakened-modal-npc-movement */
function modalPausesItems(state: GameState, blocker: Thread | null): boolean {
  const wait = blocker?.wait?.kind;
  if (wait === "input.key" || wait === "input.action" || wait === "input.mouse" || wait === "render.msgbox" || wait === "menu.screen") return true;
  if (state.menu.screens.length === 0) return false;
  const waitingForMovement = (thread: Thread): boolean =>
    thread.status === "waiting" && (thread.wait?.kind === "sprite.movement" || thread.wait?.kind === "movement");
  // A menu can invoke a script that waits for movement, even when it was opened by a background thread.
  return blocker !== null ? !waitingForMovement(blocker) :
    !state.vm.threads.some((thread) => waitingForMovement(thread) && thread.frames.some((frame) => frame.menuScreen !== undefined));
}

/** AD-26 registration for the movement owner; the engine itself supplies the phase order. */
export function movementPhaseRegistration(options: MovementOptions & { readonly rank?: number } = {}): EnginePhaseRegistration {
  return {
    phase: "movement",
    rank: options.rank ?? 0,
    ...(options.pixelMovement === undefined ? {} : { pixelMovement: options.pixelMovement }),
    run(state: GameState, _postEffect?: (section: SectionKey, effect: PostEffect) => void, context?: EnginePhaseContext): void {
      const blocker = findBlockingThread(state.vm);
      // R-68 (docs/spec/engine/movement-and-collision.md#r-68): one predicate gates end-of-step processing for
      // completed and blocked counted steps alike — a live blocking thread, not the wider script-ownership test
      // (whose "any thread holds a global wait" half would silence a background thread's own movement). When the
      // engine supplies the tick's captured decision, that value is used so every end-of-step part in the tick
      // shares it.
      const endOfStepProcessing = !(context?.endOfStepSuppressed ?? hasLiveBlockingThread(state.vm));
      runMovementPhase(state.sprites, state.world.board ?? null, state.time.tick, {
        ...options,
        pixelMovement: state.world.movement.walking ?? options.pixelMovement ?? 0,
        freezePointer: blocker !== null || !endOfStepProcessing,
        pauseItems: modalPausesItems(state, blocker),
        endOfStepProcessing,
        ...(context?.preflightEdge === undefined ? {} : { preflightEdge: context.preflightEdge }),
        onEvent: (ev) => {
          options.onEvent?.(ev);
          const stepDistance = ev.type === "step-complete" || ev.type === "blocked" ? ev.partyDistance256 : undefined;
          if (ev.actor === state.sprites.selectedPlayer &&
            stepDistance !== undefined && stepDistance > 0) {
            const total = state.party.stepRemainder + stepDistance;
            // Copy on write: an owner read may have frozen the live section (menu/ports.ts `read`), exactly as it
            // does for every other section the owners publish.
            state.party = {
              ...state.party,
              steps: state.party.steps + Math.floor(total / (32 * FP)),
              stepRemainder: total % (32 * FP),
            };
          }
        },
      });
    },
  };
}

/** Alias retained as the concise public registration name used by runners. */
export const spriteMovementRegistration = movementPhaseRegistration;

/** R-50's deterministic cadence conversion, exposed for fixture and runner tests. */
export { ticksPerAdvance };

/** Build a direction entry without mutating a section, useful for input owners. */
export function directionMove(facing: Facing, pixelMovement = 0): SpriteMove {
  const distance = pixelMovement === 0 ? STEP_TILE : STEP_PIXEL;
  return { source: "direction", direction: facing, distance, provenance: { kind: "input" } };
}

/** Return the distance cadence used by the active actor. */
export function movementCadence(actor: SpriteActor, gameSpeed = 0): number {
  return ticksPerAdvance(actor.speed, gameSpeed);
}

/** Type guard for consumers reading old snapshots before movement state existed. */
export function ensureMovementState(actor: SpriteActor): SpriteMovement {
  return {
    active: actor.movement?.active ?? null,
    waitTicks: actor.movement?.waitTicks ?? 0,
    pendingExit: actor.movement?.pendingExit ?? null,
    under: actor.movement?.under ?? [],
    lastStepTick: actor.movement?.lastStepTick ?? null,
    lastStepDistance: actor.movement?.lastStepDistance ?? 0,
    lastStepProvenance: actor.movement?.lastStepProvenance ?? { kind: "unknown" },
    lastStepTarget: actor.movement?.lastStepTarget ?? null,
    lastStepBlocked: actor.movement?.lastStepBlocked ?? false,
  };
}

/** Keep the movement state JSON-safe when a caller restores a pre-5.4 actor. */
export function normaliseMovementState(section: SpritesSection): void {
  section.players = section.players.map((actor) => ({ ...actor, movement: ensureMovementState(actor) }));
  section.items = section.items.map((actor) => ({ ...actor, movement: ensureMovementState(actor) }));
}

/** Keep queue source names explicit at boundary call sites. */
export function isMovementSource(source: string): source is QueueSource {
  return source === "keyboard" || source === "direction" || source === "points" || source === "path" || source === "waypoint-path" || source === "waypoint-link";
}
