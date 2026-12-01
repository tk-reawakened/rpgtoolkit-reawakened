import {
  applyArtworkEffect,
  artworkEffectChanges,
  defineCommands,
  type ArtworkEffect,
  type ArtworkEffectRaster,
  type TilesetPixelChange,
} from "@tk-reawakened/editor-model";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { blurArtworkPreview, motionBlurArtworkPreview } from "./artwork-blur-preview.ts";

interface SharedEffectPanelProps {
  readonly id: string;
  readonly tiles: readonly ArtworkEffectRaster[];
  /** Zero-based target slot. */
  readonly tile: number;
  readonly stale: boolean;
  readonly busy: boolean;
  readonly applying: boolean;
  readonly onApply?: (changes: readonly TilesetPixelChange[]) => void;
  readonly onApplyRaster?: (result: Uint8Array) => void;
  readonly onCancel: () => void;
  readonly celNames?: readonly string[];
}
export type TilesetArtEffectsPanelProps = SharedEffectPanelProps & (
  | { readonly onApply: (changes: readonly TilesetPixelChange[]) => void; readonly onApplyRaster?: never }
  | { readonly onApply?: never; readonly onApplyRaster: (result: Uint8Array) => void }
);

type EffectKind = "overlay" | "shade" | "grayscale" | "blur" | "motion-blur" | "shadow" | "texture" | "pattern";
type FieldValues = Record<string, string>;
type Blocker = readonly [number, number];

interface EffectActions {
  readonly canApply: boolean;
  readonly applying: boolean;
  readonly canAddBlocker: boolean;
  readonly canRemoveBlocker: boolean;
  readonly apply: () => void;
  readonly cancel: () => void;
  readonly addBlocker: () => void;
  readonly removeBlocker: () => void;
}

export const TILESET_EFFECT_COMMANDS = defineCommands<EffectActions>([
  { id: "tilesetEffects.apply", label: "Apply Tile Effect", description: "Apply the preview to this tile as one undoable edit.", category: "Edit",
    enabled: (actions) => actions.canApply || "The preview is unchanged, invalid, stale or busy", run: (actions) => actions.apply() },
  { id: "tilesetEffects.cancel", label: "Cancel Tile Effect", description: "Close the effect preview without changing the tile.", category: "Edit", keys: "Escape",
    enabled: (actions) => !actions.applying || "Wait for the tile edit to finish", run: (actions) => actions.cancel() },
  { id: "tilesetEffects.addBlocker", label: "Add Shadow Blocker", description: "Add the entered pixel coordinate to the shadow preview.", category: "Edit",
    enabled: (actions) => actions.canAddBlocker || "Enter an unused in-bounds pixel coordinate", run: (actions) => actions.addBlocker() },
  { id: "tilesetEffects.removeBlocker", label: "Remove Shadow Blocker", description: "Remove the selected pixel coordinate from the shadow preview.", category: "Edit",
    enabled: (actions) => actions.canRemoveBlocker || "Choose a shadow blocker to remove", run: (actions) => actions.removeBlocker() },
]);

const inRange = (value: number, minimum: number, maximum: number): boolean => Number.isInteger(value) && value >= minimum && value <= maximum;
const parse = (values: FieldValues, key: string): number => values[key]?.trim() === "" ? Number.NaN : Number(values[key]);

function numericInput(id: string, label: string, value: string, min: number, max: number, onInput: (value: string) => void) {
  return <label for={id}>{label}
    <input id={id} type="number" min={min} max={max} step="1" required value={value} onInput={(event) => onInput(event.currentTarget.value)} />
  </label>;
}

export function TilesetArtEffectsPanel({ id, tiles, tile, stale, busy, applying, onApply, onApplyRaster, onCancel, celNames }: TilesetArtEffectsPanelProps) {
  const source = tiles[tile];
  const matchingTile = tiles.findIndex((candidate, index) => index !== tile && candidate.width === source?.width && candidate.height === source?.height);
  const [kind, setKind] = useState<EffectKind>("shade");
  const [fields, setFields] = useState<FieldValues>({
    overlayTile: String(matchingTile >= 0 ? matchingTile : tile),
    opacity: "50",
    red: "0",
    green: "0",
    blue: "0",
    radius: "1",
    angle: "0",
    length: "8",
    strength: "50",
    seed: "1",
    amount: "8",
    coverage: "50",
    blockerX: "0",
    blockerY: "0",
  });
  const [blockers, setBlockers] = useState<readonly Blocker[]>([]);
  const [blockerSelected, setBlockerSelected] = useState(0);
  const [previewAvailable, setPreviewAvailable] = useState(false);
  const preview = useRef<HTMLCanvasElement>(null);
  const kindSelector = useRef<HTMLSelectElement>(null);
  const focused = useRef(false);
  useLayoutEffect(() => {
    if (focused.current) return;
    focused.current = true;
    kindSelector.current?.focus();
  }, []);

  const setField = (key: string, value: string): void => setFields((current) => ({ ...current, [key]: value }));
  const setNumeric = (key: string, label: string, min: number, max: number) => numericInput(`${id}-${key}`, label, fields[key] ?? "", min, max,
    (value) => setField(key, value));

  const effect = useMemo<ArtworkEffect | null>(() => {
    if (source === undefined) return null;
    switch (kind) {
      case "overlay": {
        const overlayIndex = parse(fields, "overlayTile");
        const overlay = tiles[overlayIndex];
        const opacity = parse(fields, "opacity");
        if (overlay !== undefined && overlayIndex !== tile && overlay.width === source.width && overlay.height === source.height && inRange(opacity, 0, 100)) {
          return { kind, source: overlay, opacity };
        }
        break;
      }
      case "shade": {
        const red = parse(fields, "red"); const green = parse(fields, "green"); const blue = parse(fields, "blue");
        if (inRange(red, -255, 255) && inRange(green, -255, 255) && inRange(blue, -255, 255)) return { kind, red, green, blue };
        break;
      }
      case "grayscale": return { kind };
      case "blur": {
        const radius = parse(fields, "radius");
        if (inRange(radius, 1, 8)) return { kind, radius };
        break;
      }
      case "motion-blur": {
        const angle = parse(fields, "angle"); const length = parse(fields, "length");
        if (inRange(angle, 0, 359) && inRange(length, 1, 32)) return { kind, angle, length };
        break;
      }
      case "shadow": {
        const angle = parse(fields, "angle"); const length = parse(fields, "length"); const strength = parse(fields, "strength");
        if (inRange(angle, 0, 359) && inRange(length, 1, 32) && inRange(strength, 0, 100)) {
          return { kind, angle, length, strength, blockers };
        }
        break;
      }
      case "texture": {
        const seed = parse(fields, "seed"); const amount = parse(fields, "amount");
        if (inRange(seed, 0, 4_294_967_295) && inRange(amount, 0, 255)) return { kind, seed, amount };
        break;
      }
      case "pattern": {
        const coverage = parse(fields, "coverage");
        if (inRange(coverage, 0, 100)) return { kind, coverage };
        break;
      }
    }
    return null;
  }, [blockers, fields, kind, source, tiles]);

  const deferred = useRef<{ readonly source: ArtworkEffectRaster; readonly effect: ArtworkEffect; readonly pixels: Uint8Array } | null>(null);
  const [, refreshDeferred] = useState(0);
  const deferredEffect = onApplyRaster !== undefined;
  useEffect(() => {
    if (!deferredEffect || source === undefined || effect === null) return undefined;
    let cancelled = false;
    const calculating = effect.kind === "blur"
      ? blurArtworkPreview(source, effect.radius, () => cancelled)
      : effect.kind === "motion-blur"
        ? motionBlurArtworkPreview(source, effect.angle, effect.length, () => cancelled)
        : Promise.resolve().then(() => cancelled ? null : applyArtworkEffect(source, effect));
    void calculating.then((pixels) => {
      if (!cancelled && pixels !== null) { deferred.current = { source, effect, pixels }; refreshDeferred((value) => value + 1); }
    });
    return () => { cancelled = true; };
  }, [deferredEffect, effect, source]);
  if (deferred.current !== null && (deferred.current.source !== source || deferred.current.effect !== effect)) deferred.current = null;
  const immediate = useMemo(() => source === undefined || effect === null || deferredEffect ? null : applyArtworkEffect(source, effect), [deferredEffect, effect, source]);
  const result = deferredEffect ? deferred.current !== null && deferred.current.source === source && deferred.current.effect === effect ? deferred.current.pixels : null : immediate;
  const resultRef = useRef<Uint8Array | null>(null);
  resultRef.current = result;
  const changes = useMemo(() => source === undefined || result === null || onApplyRaster !== undefined ? [] : artworkEffectChanges(source, result), [result, source, onApplyRaster]);
  const changedCount = useMemo(() => {
    if (source === undefined || result === null) return 0;
    if (onApplyRaster === undefined) return changes.length;
    let count = 0;
    for (let i = 0; i < result.length; i += 4) {
      const before = source.pixels[i + 3] ?? 0;
      const after = result[i + 3]!;
      if (before !== after || (before !== 0 && (source.pixels[i] !== result[i] || source.pixels[i + 1] !== result[i + 1] || source.pixels[i + 2] !== result[i + 2]))) count += 1;
    }
    return count;
  }, [source, result, changes, onApplyRaster]);
  const blockerX = parse(fields, "blockerX"), blockerY = parse(fields, "blockerY");
  const canAddBlocker = kind === "shadow" && source !== undefined && inRange(blockerX, 0, source.width - 1)
    && inRange(blockerY, 0, source.height - 1) && !blockers.some(([x, y]) => x === blockerX && y === blockerY);
  const canRemoveBlocker = kind === "shadow" && blockers[blockerSelected] !== undefined;
  const canApply = previewAvailable && !stale && !busy && effect !== null && changedCount > 0;
  const commands = useEditorCommands(TILESET_EFFECT_COMMANDS, {
    canApply, canAddBlocker, canRemoveBlocker, applying,
    apply: () => { const output = resultRef.current; if (canApply && output !== null) { if (onApplyRaster !== undefined) onApplyRaster(output); else onApply?.(changes); } },
    cancel: onCancel,
    addBlocker: () => {
      if (!canAddBlocker) return;
      document.getElementById(`${id}-blockerX`)?.focus();
      setBlockerSelected(blockers.length);
      setBlockers((current) => [...current, [blockerX, blockerY] as const]);
    },
    removeBlocker: () => {
      if (!canRemoveBlocker) return;
      if (blockers.length === 1) document.getElementById(`${id}-blockerX`)?.focus();
      setBlockers((current) => current.filter((_, index) => index !== blockerSelected));
      setBlockerSelected(Math.max(0, Math.min(blockerSelected, blockers.length - 2)));
    },
  });
  useLayoutEffect(() => {
    const canvas = preview.current;
    if (canvas === null || source === undefined) {
      setPreviewAvailable(false);
      return;
    }
    if (canvas.width !== source.width) canvas.width = source.width;
    if (canvas.height !== source.height) canvas.height = source.height;
    const context = canvas.getContext("2d");
    setPreviewAvailable(context !== null);
    if (context === null) return;
    const image = context.createImageData(source.width, source.height);
    image.data.set(result ?? source.pixels);
    context.putImageData(image, 0, 0);
  }, [source, result]);

  const status = applying ? "Applying the effect…"
    : stale ? "The tile or document changed. Cancel and open a fresh preview before applying."
    : busy ? "The tile is busy; wait before applying this preview."
    : !previewAvailable ? "The effect preview is unavailable."
    : effect === null ? "Enter valid values within the stated ranges."
    : deferredEffect && result === null ? "Calculating the effect preview…"
    : changedCount === 0 ? "This effect would not change any pixels."
    : `${changedCount} changed pixel${changedCount === 1 ? "" : "s"}.`;
  return <CommandScope commands={commands} as="section" class={celNames === undefined ? undefined : "tkr-native-cel-preview"} aria-label="Tile effects">
    <h2>Tile effects</h2>
    <label for={`${id}-effect`}>Effect
    <select ref={kindSelector} id={`${id}-effect`} value={kind} onChange={(event) => setKind(event.currentTarget.value as EffectKind)}>
      <option value="overlay">Layer another tile</option>
      <option value="shade">Shade</option>
      <option value="grayscale">Grayscale</option>
      <option value="blur">Blur</option>
      <option value="motion-blur">Motion blur</option>
      <option value="shadow">Cast shadow</option>
      <option value="texture">Texture dither</option>
      <option value="pattern">Patterned transparency</option>
    </select></label>
    {kind === "overlay" && <fieldset><legend>Layer another tile</legend>
      <label for={`${id}-overlayTile`}>{celNames === undefined ? "Source tile" : "Source cel"}
        <select id={`${id}-overlayTile`} value={fields.overlayTile} onChange={(event) => setField("overlayTile", event.currentTarget.value)}>
          {matchingTile < 0 && <option value={String(tile)}>{celNames === undefined ? "No other tile of this size" : "No other cel of this size"}</option>}
          {tiles.map((candidate, index) => index !== tile && candidate.width === source?.width && candidate.height === source.height
            ? <option key={index} value={String(index)}>{celNames?.[index] ?? index + 1}</option> : null)}
        </select>
      </label>
      {setNumeric("opacity", "Opacity (%)", 0, 100)}
    </fieldset>}
    {kind === "shade" && <fieldset><legend>Shade adjustment</legend>
      {setNumeric("red", "Red adjustment", -255, 255)}{setNumeric("green", "Green adjustment", -255, 255)}{setNumeric("blue", "Blue adjustment", -255, 255)}
    </fieldset>}
    {kind === "blur" && <fieldset><legend>Blur settings</legend>{setNumeric("radius", "Radius (pixels)", 1, 8)}</fieldset>}
    {(kind === "motion-blur" || kind === "shadow") && <fieldset><legend>{kind === "shadow" ? "Cast shadow" : "Motion blur"}</legend>
      {setNumeric("angle", "Angle (degrees; 0 right, 90 down)", 0, 359)}{setNumeric("length", "Length (pixels)", 1, 32)}
      {kind === "shadow" && <>
        {setNumeric("strength", "Strength (%)", 0, 100)}
        <fieldset><legend>Blocker coordinates</legend>
          <small>From the top left: x right, y down.</small>
          {setNumeric("blockerX", "Blocker X", 0, Math.max(0, (source?.width ?? 1) - 1))}
          {setNumeric("blockerY", "Blocker Y", 0, Math.max(0, (source?.height ?? 1) - 1))}
          <CommandButton command="tilesetEffects.addBlocker">Add blocker</CommandButton>
          {blockers.length > 0 && <label>Added shadow blockers
            <select value={String(blockerSelected)} onChange={(event) => setBlockerSelected(Number(event.currentTarget.value))}>
              {blockers.map(([x, y], index) => <option key={`${x}-${y}`} value={String(index)}>Pixel {x}, {y}</option>)}
            </select>
          </label>}
          <CommandButton command="tilesetEffects.removeBlocker">Remove blocker</CommandButton>
        </fieldset>
      </>}
    </fieldset>}
    {kind === "texture" && <fieldset><legend>Texture dither</legend>{setNumeric("seed", "Seed", 0, 4_294_967_295)}{setNumeric("amount", "Amount", 0, 255)}</fieldset>}
    {kind === "pattern" && <fieldset><legend>Patterned transparency</legend>{setNumeric("coverage", "Coverage (%)", 0, 100)}</fieldset>}
    <figure>
      <figcaption>Effect preview</figcaption>
      {source !== undefined && <canvas ref={preview} aria-label="Effect preview" role="img" width={source.width} height={source.height}
        {...(celNames === undefined ? {} : { style: { width: `min(100%, calc(min(55vh, 24rem) * ${source.width / source.height}))` } })} />}
    </figure>
    <p role="status">{status}</p>
    <CommandButton command="tilesetEffects.apply" aria-label="Apply Tile Effect">Apply</CommandButton>
    <CommandButton command="tilesetEffects.cancel" aria-label="Cancel Tile Effect">Cancel</CommandButton>
  </CommandScope>;
}
