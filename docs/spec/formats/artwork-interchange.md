# Artwork interchange and runtime output

> Normative pre-release profile. See [ADR 0046](../../adr/0046-native-artwork-source-and-interchange.md) and the [native artwork source contract](native-artwork-source.md). This is a specification, not a compatibility or implementation claim.

## PNG and JSON Hash

**PNG alone:** a standalone external raster or sheet is an explicitly selected, read-only `{file,rect}` input; this contract does not rewrite the original image or claim to preserve its source bytes inside the managed document. A user-selected import into a new managed source decodes the selected rectangle and stores canonical RGBA PNG payloads; the external original remains untouched. No crop means full image. Rectangles, additional frames and durations are explicit. A grid tool may calculate choices, but PNG conveys no grid, margins, gaps, names or timing. PNG export is a new composite image containing only pixels; it does not update the native source.

**PNG input:** Common exchange accepts static non-interlaced PNG types 0, 2, 3, 4, 6 at 8 bits and grayscale/indexed 1/2/4 bits. Expand grayscale to equal RGB, indexed through palette, honor `tRNS` and alpha, otherwise alpha 255. No key guessing. Accept sRGB tag or untagged; refuse ICC, explicit non-sRGB transfer/chromaticities, APNG, 16-bit, interlaced or unknown pixel encodings. Decode only after per-file and aggregate caps; when explicitly imported as managed artwork, synthesize new canonical type-6 RGBA payload bytes from decoded samples. The external original is untouched and its ancillary metadata/encoding are not carried into managed payloads. Copying as a plain external raster preserves original bytes by not writing them. This does not approve legacy color-key conversion or a same-version raster writer.

**PNG + JSON Hash:** user selects exact image and one UTF-8 JSON object (<=1 MiB). Top-level keys are exactly `frames` (required) and `meta` (optional); reject duplicates before projection. Require nonempty `frames` object. JSON objects are unordered under [RFC 8259 §4](https://www.rfc-editor.org/rfc/rfc8259.html#section-4); parsers may differ in whether member order is visible, so it is not an interchange ordering guarantee. Show the parsed member sequence only as a proposed preview. Require the creator to explicitly accept one total sequence before any managed write; offer earlier/later controls to correct it, and refuse if it is not confirmed. Do not infer the agreed ordering from exporter key names or claim the JSON Hash guarantees sequence. Each frame has exactly `frame,rotated,trimmed,spriteSourceSize,sourceSize,duration`; key is a nonempty exporter name, never native ID. Require `rotated:false`, boolean trimmed, positive integer ms; closed integer rect `{x,y,w,h}` and size `{w,h}`. Check PNG dimensions and all overflow-safe bounds, equal frame/trim dimensions, one sourceSize, and `trimmed:false` only with full-canvas bounds. Reconstruct zero-filled canvas by copying atlas rect at trim offset. Assign new native IDs in the explicitly accepted sequence; infer no named regions. `meta` does not define pixels: reject `meta.scale` except `1`/`"1"`; if `meta.size` exists require match; never follow `meta.image`, use selected paired PNG. Ignore/report other `meta` keys. The approval also requires refusing a “file mismatch” but does not define its predicate. In particular, it does not say whether a `meta.image` value that differs from the selected PNG's basename is itself that mismatch, or how that case is reported or refused. Do not resolve the metadata value as a path or silently invent a filename comparison. The refusal remains normative; classify this case only after owner clarification, and do not enable Hash import while its file-pair condition cannot be applied unambiguously.

Apply the [aggregate bounds](native-artwork-source.md#pixel-coordinates-alpha-bounds-and-payload) to both Hash import and export; enforce them before allocations. Ignore and report named slices, tags, pivots, layers, padding/grid intent, exporter keys and unknown extension data; external named slices are deferred. Reject malformed fields, unsupported encoding, rotation, bounds mismatch, mixed canvas, file mismatch or limit violation before writing, with file/field location. JSON Array and editable third-party project binaries are outside baseline.

Export each native composite in source-frame order within the same aggregate frame/canvas/operation/working-buffer limits. At composition, normalize zero-alpha pixels to zero RGBA, so hidden RGB in source cels is already lost before Hash export; trimming to the minimal bounding rectangle whose alpha is nonzero (blank frame uses `[0,0,1,1]`) causes no further hidden-RGB loss. Pack left-to-right, top-aligned, zero margin/gap; refuse atlas over limits. JSON Hash keys are `frame_000001.png` etc., `rotated:false`, truthful trim fields, original duration and `meta` `{image:<PNG basename>,format:"RGBA8888",size:{w,h},scale:"1"}`. This pair is not atomic: preflight outputs, write PNG then JSON, stop at first failure, report each path as written/failed/pending with retry-remaining/leave-as-is. Partial pair is not successful exchange. Export never modifies the source; import never overwrites a managed source, and its partial writes are reported/recoverable via ADR 0022, not rollback. Hash round-trips the normalized composite RGBA, canvas, order and durations, not original PNG bytes, atlas packing, layers, IDs, recipes, patches, region names, padding/grid intent or ignored metadata. Report each excluded category. No third-party named slices.

## Runtime lowering

**Lowering seam.** Resolve managed `{source,frame,region}` to its exact composite crop; resolve raster `{file,rect}` to decoded pixels; apply the tile's existing transparency and encode to existing output formats. Artwork frame order and `durationMs` do not automatically populate tile playback. A creator must separately author the tile `timeline.frames`, cels and phase; copying/selecting source durations is an explicit creator action, not an implicit wire mapping. Gameplay follows only that tile timeline. For the current legacy target, map only these uniform phase-zero tile-timeline durations:

| Per-cel duration | `.tan` speed | Tick boundary |
|---:|---:|---|
| 50 ms | 20 fps | 3 ticks |
| 100 ms | 10 fps | 6 ticks |
| 200 ms | 5 fps | 12 ticks |
| 250 ms | 4 fps | 15 ticks |
| 500 ms | 2 fps | 30 ticks |
| 1000 ms | 1 fps | 60 ticks |

Keep numbered slots for each explicitly authored tile cel, including blank/unused, in its owner's existing allocation. The artwork source has no connected-group identity, and current terrain-recipe `sync` does not define generic connected tile-animation groups. Do not require lockstep/zero phase universally: if a separately approved target contract declares such a group, its owner must specify the shared sequence/phase rule; until then connected-animation linkage remains unresolved downstream. Output is the existing `.tst` allocation table, `.tan` cel sequence, and `.brd` references. No artwork ID enters the player format and no placement/revisit phase is invented. Reject unsupported or nonuniform schedules without rounding; target implementation and broader compositing proof remain gated.

## Worked examples

Roof: frame `rest` at 64x32 holds `roof-west` rect `[0,0,32,32]` and `roof-east` rect `[32,0,32,32]`; tiles sample both stable IDs. Layer/opacity changes regenerate both; deleting east makes consumer fail and never current. PNG exchange keeps composite only. Water uses two visible layers (`water`, `ripples`) over three ordered frames (`ripple-01`, `blank`, `ripple-02`), each with west/east region rects. The blank frame has no cels but remains explicit; other frames carry the two layer cels. Tile timelines independently allocate slots `1,2,3` west and `4,5,6` east and reference 200 ms cels at phase zero. The [bounded compiler-to-player proof](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/3642) maps first/blank/second/loop at ticks `0-11/12-23/24-35/36` for a 5 fps `.tan`. Source durations 70/130/250 ms remain exchange data and cannot be silently rounded into that legacy target.

This excerpt shows the two-layer source and explicit blank middle frame; digest spellings are illustrative, not supplied payload fixtures.
```yaml
contract: artwork-source
version: 1.0.0-pre.1
canvas: [64, 32]
layers:
  - {id: water, name: Water, visible: true, opacity: 255}
  - {id: ripples, name: Ripples, visible: true, opacity: 128}
regions:
  - {id: west, name: West}
  - {id: east, name: East}
frames:
  - id: ripple-01
    name: Ripple 1
    durationMs: 200
    cels:
      - {layer: water, png: .tkr-artwork-pixels/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png, offset: [0, 0]}
      - {layer: ripples, png: .tkr-artwork-pixels/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.png, offset: [0, 0]}
    regions: [{region: west, rect: [0, 0, 32, 32]}, {region: east, rect: [32, 0, 32, 32]}]
    recipe: null
    overrides: []
  - {id: blank, name: Blank, durationMs: 200, cels: [], regions: [{region: west, rect: [0, 0, 32, 32]}, {region: east, rect: [32, 0, 32, 32]}], recipe: null, overrides: []}
  - id: ripple-02
    name: Ripple 2
    durationMs: 200
    cels:
      - {layer: water, png: .tkr-artwork-pixels/cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc.png, offset: [0, 0]}
      - {layer: ripples, png: .tkr-artwork-pixels/dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd.png, offset: [0, 0]}
    regions: [{region: west, rect: [0, 0, 32, 32]}, {region: east, rect: [32, 0, 32, 32]}]
    recipe: null
    overrides: []
retired: {layers: [], frames: [], regions: []}
```



Kitbash: 64x64 recipe assembles wall raster `[0,0,64,32]` at `[0,32]`, roof west/east managed 32x32 regions at `[0,0]`/`[32,0]`, then 8x8 window patch at `[28,40]`. Roof rebuild preserves patch; dependency cycle blocks composition; flattening loses inputs/offsets/patch.

Terrain recipe: a terrain author may use a frame recipe to assemble one raster from explicit ordered samples and offsets; this is pixel assembly, not a terrain rule, projection, autotiler, or connected-neighbour program. For example, a 32x32 frame may select a 32x32 grass raster at `[0,0]` and a 16x8 soil raster at `[8,24]`; the second input is composited over the first. The terrain/tile owner still authors collision, walk-behind, adjacency and output allocation. Raster export keeps pixels only, not sample identities or terrain intent.

External odd-grid: PNG selection `[39,5,32,32]` from margin 5, cell 32, gap 2; require image at least 71x37. Grid intent isn't stored. Given recorded LibreSprite example, frame 2's atlas rect `[16,5,2,3]` restores at source offset `[2,3]` onto 9x7, not atlas or origin coordinates. Preserve partial alpha. Out-of-bounds crop rejects; repack can change atlas only.



Isometric: optional source regions `top/left/right` may select `[0,0,32,32]`, `[32,0,32,32]`, `[64,0,32,32]` on a 96x32 sheet. These are pixel crops, not projected geometry. Flat diamond may use current flat output; raised build refuses until #1846 establishes projection, draw order, collision, walk-behind in both layouts. Faces/anchors/geometry remain authored; raster exchange loses names/geometry.

The three-face recipe may select those three source crops as ordered raster inputs. With output canvas `[96,32]`, explicit offsets `[0,0]`, `[32,0]`, `[64,0]` retain them side by side; this illustrates crop selection and recipe ordering only. It is not an iso projection, face placement rule, or raised-asset build contract. No approved coordinates for projecting those faces into a raised output are implied.
```yaml
recipe:
  inputs:
    - {sample: {file: art/faces.png, rect: [0, 0, 32, 32]}, offset: [0, 0]}
    - {sample: {file: art/faces.png, rect: [32, 0, 32, 32]}, offset: [32, 0]}
    - {sample: {file: art/faces.png, rect: [64, 0, 32, 32]}, offset: [64, 0]}
```

### External JSON Hash example

These parsed members are a preview only; the creator must confirm a sequence.

```json
{
  "frames": {
    "frame_0.png": {"frame":{"x":5,"y":5,"w":3,"h":3},"rotated":false,"trimmed":true,"spriteSourceSize":{"x":1,"y":1,"w":3,"h":3},"sourceSize":{"w":9,"h":7},"duration":70},
    "frame_1.png": {"frame":{"x":10,"y":5,"w":4,"h":2},"rotated":false,"trimmed":true,"spriteSourceSize":{"x":4,"y":2,"w":4,"h":2},"sourceSize":{"w":9,"h":7},"duration":130},
    "frame_2.png": {"frame":{"x":16,"y":5,"w":2,"h":3},"rotated":false,"trimmed":true,"spriteSourceSize":{"x":2,"y":3,"w":2,"h":3},"sourceSize":{"w":9,"h":7},"duration":250}
  },
  "meta": {"image":"sheet-horizontal.png","format":"RGBA8888","size":{"w":23,"h":13},"scale":"1"}
}
```
