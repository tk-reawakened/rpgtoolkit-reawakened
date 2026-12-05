/**
 * Boot a real engine game from the staged runtime family pack (build-family-pack.mjs output) and play a stock battle.
 * Proves the staged .tem/.ene/atlas clips load through the game's own asset areas, not just the candidate workbench files.
 */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { decodePng } from "../../../../packages/core/src/formats/image/png.ts";
import { join, relative } from "node:path";
import { TextEncoder } from "node:util";
import { deflateSync } from "node:zlib";
import {
  addActor, assetKey, BATTLE_BACKGROUND_MAGIC, IR_VERSION, createAssetIndex, createEmptyBoard,
  createEmptyMainFile, createEngine, registerActorObject, PACKAGE_ROOT,
  writeBattleBackground, writeBoard, writeMainFile,
} from "../../../../packages/core/src/index.ts";


const CRCTABLE = (() => { const table = new Uint32Array(256); for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } return table; })();
const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = CRCTABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const t = new TextEncoder().encode(type); const body = new Uint8Array(t.length + data.length); body.set(t); body.set(data, t.length); const out = new Uint8Array(12 + data.length); const view = new DataView(out.buffer); view.setUint32(0, data.length); out.set(body, 4); view.setUint32(8 + data.length, crc32(body)); return out; };
function png(width, height, rgba) {
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) { raw[y * (1 + width * 4)] = 0; raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (1 + width * 4) + 1); }
  const ihdr = new DataView(new ArrayBuffer(13)); ihdr.setUint32(0, width); ihdr.setUint32(4, height); ihdr.setUint8(8, 8); ihdr.setUint8(9, 6);
  const parts = [new Uint8Array([137,80,78,71,13,10,26,10]), chunk("IHDR", new Uint8Array(ihdr.buffer)), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())];
  const total = parts.reduce((n, p) => n + p.length, 0); const out = new Uint8Array(total); let at = 0; for (const part of parts) { out.set(part, at); at += part.length; } return out;
}

const pack = process.argv[2] ?? "/tmp/tkr-people-creatures-pack";
const proof = "media/basic-demo/workbench/people-creatures/proof/playback/pack";
mkdirSync(proof, { recursive: true });
const files = new Map(); const paths = [];
function walk(dir) { for (const name of readdirSync(dir)) { const p = join(dir, name); if (statSync(p).isDirectory()) walk(p); else { const rel = relative(pack, p).replaceAll("\\", "/"); files.set(assetKey(rel), readFileSync(p)); paths.push(rel); } } }
walk(pack);
const put = (path, bytes) => { files.set(assetKey(path), bytes); paths.push(path); };
const encoder = new TextEncoder();
function unwrap(r) { if (!r.ok) throw new Error(r.error.message); return r.value; }
put("media/fonts/tkr-8x8.fnt", readFileSync("media/fonts/tkr-8x8.fnt"));
put("Bitmap/playback-battle-bg.png", readFileSync("media/basic-demo/workbench/people-creatures/proof/playback/playback-battle-bg.png"));
const empty = createEmptyBoard();
put("Boards/start.brd", unwrap(writeBoard({ ...empty, sizeX: 40, sizeY: 30, sizeL: 1, tileMatrix: Array.from({length:1200},()=>0), tileRuns:[{lutIndex:0,count:1200,marker:true}], layerTitles:["",""], properties:{...empty.properties,backgroundMusic:"",enterPrg:"enter.prg",start:{x:64,y:64,layer:1}} })));
put("Bkrounds/night.bkg", unwrap(writeBattleBackground({ magic: BATTLE_BACKGROUND_MAGIC, major:2, minor:2, image:"playback-battle-bg.png", music:"", menuMoveSound:"", menuChooseSound:"", readySound:"", cantDoSound:"", residue:new Uint8Array() })));
put("main.gam", unwrap(writeMainFile({ ...createEmptyMainFile(), major:2, minor:9, startupPrg:"start.prg", initBoard:"start.brd", initChar:"", packagePlugins:["stock_battle"] })));
put("Prg/start.prg", encoder.encode("end()\n"));
put("Prg/enter.prg", encoder.encode(['sleep(2)', 'FightEnemy("creatures/golem", "night.bkg")', 'end()'].join("\n")));
const catalogue = (() => { const folder="stock/stock_battle"; const m=JSON.parse(readFileSync(`${folder}/manifest.json`,"utf8")); return [{name:m.name,version:m.version,namespace:m.namespace,requests:m.requests,definition:{id:m.name,version:m.version,commands:[]},startup:{kind:"inline",text:readFileSync(`${folder}/${m.program}`,"utf8"),ir:IR_VERSION,dialect:"tk3"}}]; })();
let latest=null;
const engine=createEngine({ seed:23, assetIndex:createAssetIndex(paths), assetRoot:PACKAGE_ROOT, mainFile:"main.gam", gameIdentity:"staged-family-pack", width:320, height:240, maxTicks:1200, packageCatalogue:catalogue,
  startup:{ presence:{hasPlayer:()=>true}, savedGame:{load:()=>({kind:"missing"}),restored:()=>false} },
  bundled:new Map([[assetKey("media/fonts/tkr-8x8.fnt"), readFileSync("media/fonts/tkr-8x8.fnt")]]),
  phaseRegistrations:[{phase:"events",run:(state)=>{ latest=state; if(state.engine.boot?.stage!=="running"||state.actors.actors.length>0)return;
    const hero=addActor(state.actors,{kind:"party",source:"people/townsperson-villager.tem",name:"Villager",stats:{hp:200,maxHp:200,smp:40,maxSmp:40,dp:20,fp:40,level:9}});
    registerActorObject(state.vm,state.events,state.actors,hero.id); state.party.members=[hero.id]; state.party.selected=hero.id; }}]});
const seen=new Set(); const diagnostics=[]; const captures=[]; let pending=[]; let battleTicks=0; let partyFight=null;
for (let i=0;i<400;i+=1) {
  const r=engine.advance(5,pending); pending=[];
  if (latest?.battle && battleTicks>=40) pending.push({tick:r.tickAfter,event:{kind:"key",name:"ENTER",code:"Enter",char:null,down:battleTicks%2===0}});
  for (const request of r.requests) if (request.kind==="asset") { seen.add(request.key); pending.push({tick:r.tickAfter,event:{kind:"asset",reqId:request.reqId,bytes:files.get(request.key)??null}}); }
  diagnostics.push(...r.diagnostics.map((d)=>`${d.code}: ${d.message}`));
  if (latest?.battle) {
    battleTicks+=r.ticksRun;
    if (battleTicks%1===0 && captures.length<4) { let shot=null; for(let rev=0;rev<4096&&shot===null;rev+=1) shot=engine.surfacePixels(0,rev); if (shot!==null && shot.rgba.some((b,index)=>index%4!==3&&b!==0)) { const label=`pack-battle-${String(battleTicks).padStart(3,"0")}`; writeFileSync(`${proof}/${label}.png`,png(shot.w,shot.h,shot.rgba)); captures.push({label,png:`${label}.png`,tick:battleTicks,width:shot.w,height:shot.h}); } }
    const active = (latest.fx?.animations ?? []).find((animation) => /battle\/townsperson-villager\/fight\.anm$/i.test(animation.file) && animation.hidden !== true);
    if (active !== undefined && partyFight === null) {
      let shot=null; for(let rev=0;rev<4096&&shot===null;rev+=1) shot=engine.surfacePixels(0,rev);
      if (shot !== null) {
        const list=engine.drawList(0,{shading:true,images:true,sprites:true});
        const command=list.commands.find((c)=>c.kind==="blit" && "asset" in c.source && /bitmap\/battle\/townsperson-villager\/fight-0/i.test(c.source.asset));
        if (command !== undefined) {
          const bytes=files.get(command.source.asset); if (bytes === undefined) throw new Error(`fight asset not in pack: ${command.source.asset}`);
          const decoded=decodePng(bytes,command.source.asset); if(!decoded.ok) throw new Error(decoded.error.message);
          const {w,rgba}=decoded.value; const dst=command.dst; let opaque=0,mismatched=0;
          for(let y=0;y<dst.h;y+=1) for(let x=0;x<w;x+=1){const at=(y*w+x)*4;if(rgba[at+3]===0)continue;opaque+=1;const screen=((dst.y+y)*shot.w+dst.x+x)*4;if(shot.rgba[screen]!==rgba[at]||shot.rgba[screen+1]!==rgba[at+1]||shot.rgba[screen+2]!==rgba[at+2]||shot.rgba[screen+3]!==255)mismatched+=1;}
          if(opaque===0||mismatched!==0) throw new Error(`party fight: ${mismatched} of ${opaque} installed pixels did not match at ${JSON.stringify(dst)}`);
          writeFileSync(`${proof}/pack-battle-party-fight.png`,png(shot.w,shot.h,shot.rgba));
          partyFight={asset:command.source.asset,dst,tick:battleTicks,opaque,mismatched,input:"ENTER keys driven when the stock player command menu was live"};
        }
      }
    }
  }
  if (r.diagnostics.some((d)=>d.code==="asset.missing")) break;
  if (partyFight !== null) break;
}
if (battleTicks===0) throw new Error("installed pack never reached a battle");
if (partyFight === null) throw new Error("installed pack never reached a player-selected fight stance");
writeFileSync(`${proof}/pack-boot-report.json`, JSON.stringify({ pack, battleActiveTicks:battleTicks, captures, partyFight, requested:[...seen].filter((k)=>k.includes("townsperson-villager")||k.includes("golem")), diagnostics:[...new Set(diagnostics)] },null,2)+"\n");
if (diagnostics.length>0) throw new Error(diagnostics.join("; "));
console.log(JSON.stringify({ battleActiveTicks:battleTicks, captures:captures.length, requested:captures.length?[...seen].filter((k)=>k.includes("townsperson-villager")||k.includes("golem")).length:0 },null,2));
