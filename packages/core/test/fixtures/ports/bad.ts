// Port-contract fixtures that must remain invalid: functions, `undefined`
// and `Map` are outside `PlainData`/`PortData`, and each port-contract field
// is required and never `undefined` (AD-1, AD-7, AD-5, AD-14).
// `contracts.types.ts` includes this file in the test typecheck; each
// `@ts-expect-error` must match a real rejection by the corresponding contract.
import type {
  AssertPlainData,
  AssertPortData,
  AssetKey,
  AssetReply,
  AudioCue,
  BlobLoaded,
  KeyInput,
  TexRef,
} from "../../../src/index.ts";

// @ts-expect-error a function field is not port data
export type FunctionFieldIsNotPortData = AssertPortData<{ readonly fn: () => void }>;
// @ts-expect-error an undefined field is not port data
export type UndefinedFieldIsNotPortData = AssertPortData<{ readonly value: string | undefined }>;
// @ts-expect-error Map is not port data
export type MapIsNotPortData = AssertPortData<Map<string, number>>;
// @ts-expect-error a function is not plain data
export type FunctionIsNotPlainData = AssertPlainData<() => number>;
// @ts-expect-error undefined is not plain data
export type UndefinedIsNotPlainData = AssertPlainData<undefined>;
// @ts-expect-error KeyInput requires char to be present
export const badKeyInputMissingChar: KeyInput = { kind: "key", name: "A", code: "KeyA", down: true };
// @ts-expect-error KeyInput.char cannot be undefined
export const badKeyInputUndefinedChar: KeyInput = { kind: "key", name: "A", code: "KeyA", char: undefined, down: true };
// @ts-expect-error AudioCue.asset cannot be undefined
export const badAudioCueUndefinedAsset: AudioCue = { cueId: 1, tick: 0, kind: "media.play", track: "music", voice: 0, asset: undefined, loop: null, flags: null, positionTicks: 0, volume: 100, targetVolume: null, durationTicks: null };
// @ts-expect-error AudioCue.volume is required
export const badAudioCueMissingVolume: AudioCue = { cueId: 1, tick: 0, kind: "media.play", track: "music", voice: 0, asset: "a.wav" as AssetKey, loop: null, flags: null, positionTicks: 0, targetVolume: null, durationTicks: null };
// @ts-expect-error TexRef.tile cannot be undefined
export const badTexRefUndefinedTile: TexRef = { asset: "hero.png" as AssetKey, tile: undefined };
// @ts-expect-error TexRef.tile is required
export const badTexRefMissingTile: TexRef = { asset: "hero.png" as AssetKey };
// @ts-expect-error AssetReply does not accept a `missing` field
export const badAssetReply: AssetReply = { kind: "asset", reqId: 1, bytes: new Uint8Array(), missing: true };
// @ts-expect-error BlobLoaded does not accept a `missing` field
export const badBlobLoaded: BlobLoaded = { kind: "blob.loaded", reqId: 1, bytes: new Uint8Array(), missing: true };
