import { deepEqual, equal, match } from "node:assert/strict";
import { test } from "node:test";
import { extractTileGrab, type TileGrabGrid, type TileGrabOptions } from "../src/tile-grabber.ts";
import type { DecodedTexture } from "@tk-reawakened/core";

const grid = (values: Partial<TileGrabGrid> = {}): TileGrabGrid => ({ width:32,height:32,originX:0,originY:0,marginLeft:0,marginTop:0,marginRight:0,marginBottom:0,gapX:0,gapY:0,halfOffset:false,...values });
const options = (values: Partial<TileGrabOptions> = {}): TileGrabOptions => ({ mode:"standard",fit:false,partial:"pad",skipBlank:false,transparency:{kind:"alpha"},...values });
function image(w:number,h:number,pixel:(x:number,y:number)=>readonly [number,number,number,number]):DecodedTexture { const rgba=new Uint8Array(w*h*4); for(let y=0;y<h;y++)for(let x=0;x<w;x++)rgba.set(pixel(x,y),(y*w+x)*4); return {w,h,rgba}; }

test("odd-spacing grid uses origin, margins, gaps and row-major selection exactly",()=>{
 const src=image(70,32,(x)=>[x,0,0,255]); const out=extractTileGrab(src,grid({width:32,marginLeft:3,marginRight:3,gapX:3,originX:1}),options());
 if(!out.ok)throw new Error(out.error.message); equal(out.value.cells.length,2); equal(out.value.cells[0]!.pixels[0],4); equal(out.value.cells[1]!.pixels[0],39);
 const selected=extractTileGrab(src,grid({width:32,marginLeft:3,marginRight:3,gapX:3,originX:1}),options(),new Set(["1,0","0,0"])); if(!selected.ok)throw new Error(selected.error.message); equal(selected.value.cells.length,2); equal(selected.value.cells[0]!.column,0); equal(selected.value.cells[1]!.column,1);
});

test("partial cells pad or skip; mismatched dimensions require explicit nearest-neighbor fit",()=>{
 const src=image(17,32,()=>[9,8,7,255]); const padded=extractTileGrab(src,grid(),options()); if(!padded.ok)throw new Error(padded.error.message); equal(padded.value.cells.length,1); equal(padded.value.skippedPartial,0); deepEqual(padded.value.cells[0]!.pixels.slice(17*4,18*4),new Uint8Array(4));
 const skipped=extractTileGrab(src,grid(),options({partial:"skip"})); if(!skipped.ok)throw new Error(skipped.error.message); equal(skipped.value.cells.length,0); equal(skipped.value.skippedPartial,1);
 const mismatch=extractTileGrab(image(16,32,()=>[1,2,3,255]),grid({width:16}),options()); if(mismatch.ok)throw new Error("expected fit opt-in"); match(mismatch.error.message,/explicit nearest-neighbor fit/);
 const fit=extractTileGrab(image(16,32,(x)=>[x,0,0,255]),grid({width:16}),options({fit:true})); if(!fit.ok)throw new Error(fit.error.message); equal(fit.value.cells[0]!.pixels[31*4],15);
 const downscale=extractTileGrab(image(64,32,(x)=>[x,0,0,255]),grid({width:64}),options({fit:true})); if(!downscale.ok)throw new Error(downscale.error.message); equal(downscale.value.cells[0]!.pixels[4],2); equal(downscale.value.cells[0]!.pixels[31*4],62);
 const shifted=extractTileGrab(image(32,32,(x)=>[x,0,0,255]),grid({originX:-2}),options()); if(!shifted.ok)throw new Error(shifted.error.message); equal(shifted.value.cells[0]!.pixels[3],0); equal(shifted.value.cells[0]!.pixels[2*4+3],255);
 const invalid=extractTileGrab(image(32,32,()=>[0,0,0,255]),grid({originX:-33}),options()); if(invalid.ok)throw new Error("expected unsafe origin refusal");
});
test("partial cells use source bounds before nearest-neighbor sampling", () => {
 const fitted = extractTileGrab(image(63, 32, () => [9, 8, 7, 255]), grid({ width: 64 }), options({ fit: true, partial: "skip" }));
 if (!fitted.ok) throw new Error(fitted.error.message);
 equal(fitted.value.cells.length, 0);
 equal(fitted.value.skippedPartial, 1);

 const alpha = extractTileGrab(image(17, 32, (x) => x === 0 ? [9, 8, 7, 128] : [9, 8, 7, 255]), grid(), options({ partial: "skip" }));
 if (!alpha.ok) throw new Error(alpha.error.message);
 equal(alpha.value.cells.length, 0);
 equal(alpha.value.skippedPartial, 1);
});
test("an origin reanchored with a large left margin remains valid", () => {
 const result = extractTileGrab(image(37, 32, (x) => [x, 0, 0, 255]), grid({ originX: -59, marginLeft: 64 }), options());
 if (!result.ok) throw new Error(result.error.message);
 equal(result.value.cells.length, 1);
 equal(result.value.cells[0]!.pixels[0], 5);
});
test("an explicitly keyed partial-alpha pixel is represented as transparent", () => {
 const result = extractTileGrab(
  image(32, 32, (x) => x === 0 ? [4, 5, 6, 128] : [7, 8, 9, 255]),
  grid(),
  options({ transparency: { kind: "key", r: 4, g: 5, b: 6 } }),
 );
 if (!result.ok) throw new Error(result.error.message);
 equal(result.value.cells[0]!.pixels[3], 0);
});

test("ISO extraction applies half-height offset and stores only the exact diamond",()=>{
 const src=image(64,64,(x,y)=>[x,y,5,255]); const result=extractTileGrab(src,grid({width:64,height:32,halfOffset:true}),options({mode:"isometric"})); if(!result.ok)throw new Error(result.error.message);
 const pixels=result.value.cells[0]!.pixels; equal(pixels[(0*64+0)*4+3],0); equal(pixels[(0*64+31)*4+3],255); equal(pixels[(15*64+1)*4+3],255); equal(pixels[(0*64+31)*4+1],16);
});
test("alpha import refuses opaque pixels equal to the destination transparency key",()=>{
 const result=extractTileGrab(image(32,32,(x)=>x===4?[0,1,2,255]:[4,5,6,255]),grid(),options());
 if(result.ok)throw new Error("expected key collision refusal"); match(result.error.message,/Opaque RGB \(0, 1, 2\)/);
 const alternate=extractTileGrab(image(32,32,(x)=>x===4?[0,1,2,255]:[4,5,6,255]),grid(),options({transparency:{kind:"key",r:255,g:0,b:255}}));
 if(alternate.ok)throw new Error("expected fixed-key collision refusal");
});

test("exact RGB key converts only matching pixels; partial alpha refuses",()=>{
 const src=image(32,32,(x)=>x===0?[4,5,6,255]:[7,8,9,128]); const result=extractTileGrab(src,grid(),options({transparency:{kind:"key",r:4,g:5,b:6}})); if(result.ok)throw new Error("expected partial-alpha refusal"); match(result.error.message,/Partial alpha/);
 const keyed=extractTileGrab(image(32,32,(x)=>x===0?[4,5,6,255]:[7,8,9,255]),grid(),options({transparency:{kind:"key",r:4,g:5,b:6}})); if(!keyed.ok)throw new Error(keyed.error.message); equal(keyed.value.cells[0]!.pixels[3],0); equal(keyed.value.cells[0]!.pixels[7],255);
});

test("blank tiles are retained unless skip-blank is explicitly enabled",()=>{
 const src=image(32,32,()=>[0,0,0,0]); const kept=extractTileGrab(src,grid(),options()); if(!kept.ok)throw new Error(kept.error.message); equal(kept.value.cells.length,1); equal(kept.value.skippedBlank,0);
 const skipped=extractTileGrab(src,grid(),options({skipBlank:true})); if(!skipped.ok)throw new Error(skipped.error.message); equal(skipped.value.cells.length,0); equal(skipped.value.skippedBlank,1);
});
test("oversized grids refuse batch materialization but allow a bounded selection", () => {
 const src = image(512, 512, () => [9, 8, 7, 255]);
 const gridOptions = grid({ width: 1, height: 1 });
 const tooMany = extractTileGrab(src, gridOptions, options({ fit: true }));
 if (tooMany.ok) throw new Error("expected oversized batch refusal");
 match(tooMany.error.message, /32,767 source cells/);
 let selectionLookups = 0;
 class LookupCountingSelection extends Set<string> {
  override has(value: string): boolean { selectionLookups++; return super.has(value); }
 }
 const selected = extractTileGrab(src, gridOptions, options({ fit: true }), new LookupCountingSelection(["511,511"]));
 if (!selected.ok) throw new Error(selected.error.message);
 equal(selectionLookups, 0);
 equal(selected.value.cells.length, 1);
 equal(selected.value.cells[0]!.column, 511);
 equal(selected.value.cells[0]!.row, 511);
 const afterGridShrink = extractTileGrab(src, grid({ width: 1, height: 1, marginRight: 510 }), options({ fit: true }), new Set(["2,0", "1,0"]));
 if (!afterGridShrink.ok) throw new Error(afterGridShrink.error.message);
 equal(afterGridShrink.value.cells.length, 1);
 equal(afterGridShrink.value.cells[0]!.column, 1);
 equal(afterGridShrink.value.cells[0]!.row, 0);
});
