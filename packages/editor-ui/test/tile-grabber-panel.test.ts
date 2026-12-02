import { after, afterEach, before, beforeEach, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createElement, render } from "preact";
import type { TileGrabGrid, TileGrabOptions, TileGrabResult } from "@tk-reawakened/editor-model";
import { TileGrabberPanel } from "../dist/tile-grabber-panel.js";

let act:(callback:()=>unknown)=>Promise<void>|void;
let restoreCanvas:()=>void;
let root:HTMLElement;
before(async()=>{
 GlobalRegistrator.register();
 const preactAct=(await import("preact/test-utils")).act;
 act=(callback)=>preactAct(()=>{
  const result=callback();
  return result instanceof Promise?result.then(()=>undefined):undefined;
 });
 const desc=Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype,"getContext");
 const context={createImageData:(width:number,height:number)=>({data:new Uint8ClampedArray(width*height*4),width,height} as ImageData),putImageData:()=>undefined,fillRect:()=>undefined,strokeRect:()=>undefined,beginPath:()=>undefined,moveTo:()=>undefined,lineTo:()=>undefined,closePath:()=>undefined,fill:()=>undefined,stroke:()=>undefined} as unknown as CanvasRenderingContext2D;
 Object.defineProperty(HTMLCanvasElement.prototype,"getContext",{configurable:true,value:()=>context});
 restoreCanvas=()=>{if(desc)Object.defineProperty(HTMLCanvasElement.prototype,"getContext",desc);else Reflect.deleteProperty(HTMLCanvasElement.prototype,"getContext");};
});
afterEach(async()=>{await act(()=>render(null,root));root.remove();});
beforeEach(()=>{root=document.createElement("div");document.body.append(root);});
after(()=>{restoreCanvas();GlobalRegistrator.unregister();});

test("Tile Grabber reviews selected extracted cells and cancel never applies",async()=>{
 const rgba=new Uint8Array(64*32*4);for(let y=0;y<32;y++)for(let x=0;x<64;x++)rgba.set([x,y,9,255],(y*64+x)*4);
 const reviewed:{result:TileGrabResult;grid:TileGrabGrid;options:TileGrabOptions}[]=[]; let cancelled=0;
 await act(()=>render(createElement(TileGrabberPanel,{id:"grab",image:{w:64,h:32,rgba},onReview:(result,grid,options)=>{reviewed.push({result,grid,options});},onCancel:()=>{cancelled++;}}),root));
 const colorInputs=Array.from(root.querySelectorAll<HTMLInputElement>('input[type="color"]'));equal(colorInputs.length,2);deepEqual(colorInputs.map(input=>input.value),["#00ffff","#ffb400"]);ok(root.querySelector('canvas[role="grid"]')?.getAttribute("aria-label")?.includes("active cell row 1, column 1, selected"));
 const review=Array.from(root.querySelectorAll("button")).find(button=>button.textContent==="Review extraction");ok(review);await act(()=>review!.click());
 equal(reviewed.length,1); const reviewResult=reviewed[0]!.result; equal(reviewResult.cells.length,2);deepEqual([reviewResult.cells[0]!.pixels[0],reviewResult.cells[1]!.pixels[0]],[0,32]);equal(reviewResult.cells[0]!.width,32);equal(reviewResult.cells[0]!.height,32);
 const cancel=Array.from(root.querySelectorAll("button")).find(button=>button.textContent==="Cancel extraction");ok(cancel);await act(()=>cancel!.click());equal(cancelled,1);
});
test("right click reanchors the extraction grid to the source pixel",async()=>{
 const rgba=new Uint8Array(64*32*4);
 await act(()=>render(createElement(TileGrabberPanel,{id:"reanchor",image:{w:64,h:32,rgba},onReview:()=>undefined,onCancel:()=>undefined}),root));
 const canvas=root.querySelector<HTMLCanvasElement>('canvas[role="grid"]');ok(canvas);
 Object.defineProperty(canvas,"getBoundingClientRect",{configurable:true,value:()=>({left:0,top:0,width:64,height:32,right:64,bottom:32,x:0,y:0,toJSON:()=>({})})});
 await act(()=>canvas.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,button:2,clientX:5,clientY:6})));
 const fields=root.querySelectorAll<HTMLInputElement>('input[type="number"]');
 equal(fields[2]?.value,"5");equal(fields[3]?.value,"6");
 const statuses=Array.from(root.querySelectorAll('[role="status"]'));const status=statuses.at(-1)?.textContent??"";
 ok(status.includes("2 tile(s)"),"reanchoring updates the extraction preview");
});
test("the RGB key command samples the clicked source pixel", async () => {
 const rgba = new Uint8Array(64 * 32 * 4);
 for (let y = 0; y < 32; y++) {
  for (let x = 0; x < 64; x++) rgba.set(x < 32 ? [4, 5, 6, 255] : [9, 10, 11, 255], (y * 64 + x) * 4);
 }
 const reviewed: TileGrabResult[] = [];
 await act(() => render(createElement(TileGrabberPanel, { id: "key", image: { w: 64, h: 32, rgba }, onReview: (result) => reviewed.push(result), onCancel: () => undefined }), root));
 const pick = [...root.querySelectorAll("button")].find((button) => button.textContent === "Pick RGB key from image");
 const canvas = root.querySelector<HTMLCanvasElement>('canvas[role="grid"]');
 ok(pick && canvas);
 Object.defineProperty(canvas, "getBoundingClientRect", { configurable: true, value: () => ({ left: 0, top: 0, width: 64, height: 32, right: 64, bottom: 32, x: 0, y: 0, toJSON: () => ({}) }) });
 await act(() => pick.click());
 await act(() => canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 5, clientY: 6 })));
 equal(root.querySelector<HTMLInputElement>('input[type="color"]')?.value, "#040506");
 const review = [...root.querySelectorAll("button")].find((button) => button.textContent === "Review extraction");
 ok(review);
 await act(() => review.click());
 equal(reviewed[0]!.cells[0]!.pixels[3], 0);
});

test("invalid huge origins produce a validation message without drawing unbounded grids", async () => {
 await act(() => render(createElement(TileGrabberPanel, {
  id: "huge",
  image: { w: 64, h: 32, rgba: new Uint8Array(64 * 32 * 4) },
  onReview: () => undefined,
  onCancel: () => undefined,
 }), root));
 const origin = root.querySelectorAll<HTMLInputElement>('input[type="number"]')[2]!;
 await act(() => {
  origin.value = "-100000000000000000000";
  origin.dispatchEvent(new Event("input", { bubbles: true }));
 });
 ok((root.textContent ?? "").includes("Grid dimensions, origin, margins, and gaps must be safe whole pixels."));
});
test("keyboard selection exports only the active row-major tile",async()=>{
 const rgba=new Uint8Array(64*32*4);for(let y=0;y<32;y++)for(let x=0;x<64;x++)rgba.set([x,y,1,255],(y*64+x)*4);
 const reviewed:TileGrabResult[]=[];
 await act(()=>render(createElement(TileGrabberPanel,{id:"keyboard",image:{w:64,h:32,rgba},onReview:(result)=>reviewed.push(result),onCancel:()=>undefined}),root));
 const selectNone=Array.from(root.querySelectorAll("button")).find(button=>button.textContent==="Select none");ok(selectNone);await act(()=>selectNone.click());
 const canvas=root.querySelector<HTMLCanvasElement>('canvas[role="grid"]');ok(canvas);
 await act(()=>canvas.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true})));
 await act(()=>canvas.dispatchEvent(new KeyboardEvent("keydown",{key:" ",bubbles:true,cancelable:true})));
 const review=Array.from(root.querySelectorAll("button")).find(button=>button.textContent==="Review extraction");ok(review);await act(()=>review!.click());
 equal(reviewed.length,1);equal(reviewed[0]!.cells.length,1);equal(reviewed[0]!.cells[0]!.column,1);equal(reviewed[0]!.cells[0]!.pixels[0],32);
});
test("an invalid whole-sheet extraction leaves selection and RGB-key recovery enabled", async () => {
 const rgba = new Uint8Array(64 * 32 * 4);
 for (let y = 0; y < 32; y++) for (let x = 0; x < 64; x++) rgba.set(
  x === 0 && y === 0 ? [4, 5, 6, 128] : x < 32 ? [0, 0, 0, 255] : [10, 11, 12, 255],
  (y * 64 + x) * 4,
 );
 const reviewed: TileGrabResult[] = [];
 await act(() => render(createElement(TileGrabberPanel, {
  id: "recover", image: { w: 64, h: 32, rgba }, onReview: (result) => reviewed.push(result), onCancel: () => undefined,
 }), root));
 const buttons = [...root.querySelectorAll("button")];
 const selectNone = buttons.find((button) => button.textContent === "Select none");
 const pick = buttons.find((button) => button.textContent === "Pick RGB key from image");
 const canvas = root.querySelector<HTMLCanvasElement>('canvas[role="grid"]');
 ok(selectNone && pick && canvas);
 ok((root.textContent ?? "").includes("Partial alpha"));
 equal(selectNone.disabled, false);
 equal(pick.disabled, false);
 await act(() => selectNone.click());
 await act(() => pick.click());
 Object.defineProperty(canvas, "getBoundingClientRect", { configurable: true, value: () => ({ left: 0, top: 0, width: 64, height: 32, right: 64, bottom: 32, x: 0, y: 0, toJSON: () => ({}) }) });
 await act(() => canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 0.5, clientY: 0.5 })));
 equal(root.querySelector<HTMLInputElement>('input[type="color"]')?.value, "#040506");
 await act(() => canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
 await act(() => canvas.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true })));
 const review = [...root.querySelectorAll("button")].find((button) => button.textContent === "Review extraction");
 ok(review && !review.disabled);
 await act(() => review.click());
 equal(reviewed.length, 1);
 equal(reviewed[0]!.cells.length, 1);
 equal(reviewed[0]!.cells[0]!.column, 1);
 equal(reviewed[0]!.cells[0]!.pixels[0], 10);
});

test("large grids remain selectable without materializing the whole batch", async () => {
 const rgba = new Uint8Array(512 * 512 * 4);
 for (let at = 0; at < rgba.length; at += 4) rgba.set([31, 41, 51, 255], at);
 const reviewed: TileGrabResult[] = [];
 await act(() => render(createElement(TileGrabberPanel, {
  id: "large", image: { w: 512, h: 512, rgba }, onReview: (result) => reviewed.push(result), onCancel: () => undefined,
 }), root));
 const fields = [...root.querySelectorAll<HTMLInputElement>('input[type="number"]')];
 await act(() => {
  fields[0]!.value = "1";
  fields[0]!.dispatchEvent(new Event("input", { bubbles: true }));
  fields[1]!.value = "1";
  fields[1]!.dispatchEvent(new Event("input", { bubbles: true }));
  root.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
 });
 const canvas = root.querySelector<HTMLCanvasElement>('canvas[role="grid"]');
 const buttons = [...root.querySelectorAll("button")];
 const selectAll = buttons.find((button) => button.textContent === "Select all");
 const selectNone = buttons.find((button) => button.textContent === "Select none");
 ok(canvas && selectAll && selectNone);
 equal(canvas.getAttribute("aria-colcount"), "512");
 equal(canvas.getAttribute("aria-rowcount"), "512");
 equal(selectAll.disabled, true);
 equal(selectNone.disabled, false);
 await act(() => selectNone.click());
 await act(() => canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
 await act(() => canvas.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true })));
 const review = [...root.querySelectorAll("button")].find((button) => button.textContent === "Review extraction");
 ok(review && !review.disabled);
 await act(() => review.click());
 equal(reviewed.length, 1);
 equal(reviewed[0]!.cells.length, 1);
 equal(reviewed[0]!.cells[0]!.column, 1);
});

test("Escape cancels RGB picking without closing the draft or enabling the key", async () => {
 let escaped = 0;
 await act(() => render(createElement("div", { onKeyDown: (event: KeyboardEvent) => { if (event.key === "Escape") escaped += 1; } },
  createElement(TileGrabberPanel, { id: "escape", image: { w: 32, h: 32, rgba: new Uint8Array(32 * 32 * 4) },
   onReview: () => undefined, onCancel: () => { escaped += 10; } })), root));
 const pick = [...root.querySelectorAll("button")].find((button) => button.textContent === "Pick RGB key from image");
 ok(pick);
 await act(() => pick.click());
 await act(() => {
  pick.focus();
  pick.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
 });
 equal(escaped, 0);
 equal(root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1]?.checked, false);
 ok((root.textContent ?? "").includes("Active source cell row 1, column 1"));
});

test("source pixel picking maps through the canvas content box, excluding its border", async () => {
 const rgba = new Uint8Array(1024 * 32 * 4);
 for (let y = 0; y < 32; y++) for (let x = 0; x < 1024; x++) rgba.set([x % 256, y, 9, 255], (y * 1024 + x) * 4);
 await act(() => render(createElement(TileGrabberPanel, {
  id: "scaled", image: { w: 1024, h: 32, rgba }, onReview: () => undefined, onCancel: () => undefined,
 }), root));
 const canvas = root.querySelector<HTMLCanvasElement>('canvas[role="grid"]');
 const pick = [...root.querySelectorAll("button")].find((button) => button.textContent === "Pick RGB key from image");
 ok(canvas && pick);
 canvas.style.boxSizing = "content-box";
 canvas.style.width = "512px";
 canvas.style.height = "16px";
 canvas.style.border = "1px solid black";
 Object.defineProperties(canvas, {
  getBoundingClientRect: { configurable: true, value: () => ({ left: 20, top: 30, width: 514, height: 18, right: 534, bottom: 48, x: 20, y: 30, toJSON: () => ({}) }) },
  offsetWidth: { configurable: true, value: 514 },
  offsetHeight: { configurable: true, value: 18 },
  clientWidth: { configurable: true, value: 512 },
  clientHeight: { configurable: true, value: 16 },
  clientLeft: { configurable: true, value: 1 },
  clientTop: { configurable: true, value: 1 },
 });
 await act(() => pick.click());
 await act(() => canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 21.25, clientY: 31.25 })));
 equal(root.querySelector<HTMLInputElement>('input[type="color"]')?.value, "#000009");
});
test("fractional canvas bounds map source pixels using fractional CSS content geometry", async () => {
 const rgba = new Uint8Array(1024 * 32 * 4);
 for (let y = 0; y < 32; y++) for (let x = 0; x < 1024; x++) rgba.set([x % 256, y, 9, 255], (y * 1024 + x) * 4);
 await act(() => render(createElement(TileGrabberPanel, {
  id: "fractional", image: { w: 1024, h: 32, rgba }, onReview: () => undefined, onCancel: () => undefined,
 }), root));
 const canvas = root.querySelector<HTMLCanvasElement>('canvas[role="grid"]');
 const pick = [...root.querySelectorAll("button")].find((button) => button.textContent === "Pick RGB key from image");
 ok(canvas && pick);
 canvas.style.boxSizing = "border-box";
 canvas.style.width = "100.5px";
 canvas.style.height = "12.5px";
 canvas.style.border = "1.25px solid black";
 Object.defineProperties(canvas, {
  getBoundingClientRect: { configurable: true, value: () => ({ left: 20.125, top: 30.125, width: 100.5, height: 12.5, right: 120.625, bottom: 42.625, x: 20.125, y: 30.125, toJSON: () => ({}) }) },
  offsetWidth: { configurable: true, value: 101 },
  offsetHeight: { configurable: true, value: 13 },
  clientWidth: { configurable: true, value: 98 },
  clientHeight: { configurable: true, value: 10 },
  clientLeft: { configurable: true, value: 1 },
  clientTop: { configurable: true, value: 1 },
 });
 await act(() => pick.click());
 await act(() => canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 118.855, clientY: 36.375 })));
 equal(root.querySelector<HTMLInputElement>('input[type="color"]')?.value, "#fa1009");
});

test("changing grid mode clears an incompatible nearest-neighbor fit opt-in", async () => {
 const rgba = new Uint8Array(64 * 32 * 4);
 for (let at = 0; at < rgba.length; at += 4) rgba.set([9, 8, 7, 255], at);
 await act(() => render(createElement(TileGrabberPanel, {
  id: "fit-preset", image: { w: 64, h: 32, rgba }, onReview: () => undefined, onCancel: () => undefined,
 }), root));
 const fields = [...root.querySelectorAll<HTMLInputElement>('input[type="number"]')];
 const fit = (): HTMLInputElement | undefined => [...root.querySelectorAll("label")]
  .find((label) => label.textContent?.includes("nearest-neighbor fit"))?.querySelector("input") ?? undefined;
 const fitBefore = fit();
 const mode = root.querySelector<HTMLSelectElement>("select");
 ok(fields[0] && fitBefore && mode);
 await act(() => {
  fields[0]!.value = "16";
  fields[0]!.dispatchEvent(new Event("input", { bubbles: true }));
 });
 await act(() => fitBefore.click());
 equal(fitBefore.checked, true);
 await act(() => {
  mode.value = "isometric";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
 });
 equal(fit()?.checked, false);
 const review = [...root.querySelectorAll("button")].find((button) => button.textContent === "Review extraction");
 ok(review && !review.disabled);
});

test("keyboard navigation clamps from the visible active cell after grid shrink", async () => {
 const rgba = new Uint8Array(256 * 32 * 4);
 for (let at = 0; at < rgba.length; at += 4) rgba.set([17, 23, 29, 255], at);
 const reviewed: TileGrabResult[] = [];
 await act(() => render(createElement(TileGrabberPanel, {
  id: "clamped-navigation", image: { w: 256, h: 32, rgba }, onReview: (result) => reviewed.push(result), onCancel: () => undefined,
 }), root));
 const canvas = root.querySelector<HTMLCanvasElement>('canvas[role="grid"]');
 const rightMargin = root.querySelectorAll<HTMLInputElement>('input[type="number"]')[6];
 ok(canvas && rightMargin);
 for (let step = 0; step < 7; step++) {
  await act(() => canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
 }
 equal(canvas.getAttribute("aria-colcount"), "8");
 await act(() => {
  rightMargin.value = "192";
  rightMargin.dispatchEvent(new Event("input", { bubbles: true }));
 });
 equal(canvas.getAttribute("aria-colcount"), "2");
 await act(() => canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
 ok(canvas.getAttribute("aria-label")?.includes("column 1"));
 await act(() => canvas.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true })));
 const review = [...root.querySelectorAll("button")].find((button) => button.textContent === "Review extraction");
 ok(review && !review.disabled);
 await act(() => review.click());
 equal(reviewed.length, 1);
 equal(reviewed[0]!.cells.length, 1);
 equal(reviewed[0]!.cells[0]!.column, 1);
});
test("selected cells outside a shrunken grid stay selected only where still visible", async () => {
 const rgba = new Uint8Array(96 * 32 * 4);
 for (let offset = 0; offset < rgba.length; offset += 4) rgba.set([19, 29, 39, 255], offset);
 const reviewed: TileGrabResult[] = [];
 await act(() => render(createElement(TileGrabberPanel, {
  id: "selection-grid-shrink", image: { w: 96, h: 32, rgba }, onReview: (result) => reviewed.push(result), onCancel: () => undefined,
 }), root));
 const canvas = root.querySelector<HTMLCanvasElement>('canvas[role="grid"]');
 const rightMargin = root.querySelectorAll<HTMLInputElement>('input[type="number"]')[6];
 ok(canvas && rightMargin);
 Object.defineProperties(canvas, {
  getBoundingClientRect: { configurable: true, value: () => ({ left: 0, top: 0, width: 96, height: 32, right: 96, bottom: 32, x: 0, y: 0, toJSON: () => ({}) }) },
  setPointerCapture: { configurable: true, value: () => undefined },
  hasPointerCapture: { configurable: true, value: () => false },
 });
 await act(() => canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 1, clientY: 1 })));
 await act(() => canvas.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 65, clientY: 1 })));
 await act(() => canvas.dispatchEvent(new MouseEvent("pointerup", { bubbles: true })));
 equal(canvas.getAttribute("aria-colcount"), "3");
 await act(() => {
  rightMargin.value = "32";
  rightMargin.dispatchEvent(new Event("input", { bubbles: true }));
 });
 equal(canvas.getAttribute("aria-colcount"), "2");
 const review = [...root.querySelectorAll("button")].find((button) => button.textContent === "Review extraction");
 ok(review && !review.disabled, "remaining selected cells can still be reviewed");
 await act(() => review.click());
 equal(reviewed.length, 1);
 equal(reviewed[0]!.cells.length, 2);
 equal(reviewed[0]!.cells[0]!.column, 0);
 equal(reviewed[0]!.cells[1]!.column, 1);
});
