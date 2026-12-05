/**
 * Boot a real engine game from the staged runtime family pack (build-family-pack.mjs output) and play a stock battle.
 * Proves the staged .tem/.ene/atlas clips load through the game's own asset areas, not just the candidate workbench files.
 */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { TextEncoder } from "node:util";
import {
  addActor, assetKey, BATTLE_BACKGROUND_MAGIC, IR_VERSION, createAssetIndex, createEmptyBoard,
  createEmptyMainFile, createEngine, registerActorObject, PACKAGE_ROOT,
  writeBattleBackground, writeBoard, writeMainFile,
} from "../../../../packages/core/src/index.ts";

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
const seen=new Set(); const diagnostics=[]; const captures=[]; let pending=[]; let battleTicks=0;
for (let i=0;i<400;i+=1) {
  const r=engine.advance(5,pending); pending=[];
  for (const request of r.requests) if (request.kind==="asset") { seen.add(request.key); pending.push({tick:r.tickAfter,event:{kind:"asset",reqId:request.reqId,bytes:files.get(request.key)??null}}); }
  diagnostics.push(...r.diagnostics.map((d)=>`${d.code}: ${d.message}`));
  if (latest?.battle) { battleTicks+=r.ticksRun; if (battleTicks%1===0 && captures.length<8) { let shot=null; for(let rev=0;rev<4096&&shot===null;rev+=1) shot=engine.surfacePixels(0,rev); if (shot!==null && shot.rgba.some((b,index)=>index%4!==3&&b!==0)) { const label=`pack-battle-${String(battleTicks).padStart(3,"0")}`; writeFileSync(`${proof}/${label}.rgba`,shot.rgba); captures.push({label,tick:battleTicks,width:shot.w,height:shot.h}); } } }
  if (r.diagnostics.some((d)=>d.code==="asset.missing")) break;
}
writeFileSync(`${proof}/pack-boot-report.json`, JSON.stringify({ pack, battleActiveTicks:battleTicks, captures, requested:[...seen].filter((k)=>k.includes("townsperson-villager")||k.includes("golem")), diagnostics:[...new Set(diagnostics)] },null,2)+"\n");
if (battleTicks===0) throw new Error("staged pack never reached a battle");
if (diagnostics.length>0) throw new Error(diagnostics.join("; "));
console.log(JSON.stringify({ battleActiveTicks:battleTicks, captures:captures.length, requested:captures.length?[...seen].filter((k)=>k.includes("townsperson-villager")||k.includes("golem")).length:0 },null,2));
