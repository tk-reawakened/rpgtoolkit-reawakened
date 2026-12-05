import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BinaryReader, readAnimation, writeAnimation } from '../../../../packages/core/src/index.ts';
const C='media/basic-demo/workbench/people-creatures/proof/candidate-villager';
const A='media/basic-demo/Bitmap/characters/townsperson-villager';
const M='media/basic-demo/Misc/characters/townsperson-villager';
const idles={south:'villager-front-32x64.png',north:'villager-north-32x64.png',east:'villager-east-32x64.png',west:'villager-west-32x64.png'};
const dirs=['south','north','east','west'];
for(const d of dirs){
  const idle=`idle-${d}-01.png`; copyFileSync(join(C,idles[d]),join(A,idle));
  const walk=readAnimation(new BinaryReader(readFileSync(join(C,`candidate-walk-${d}.anm`)),d)); if(!walk.ok) throw new Error(walk.error.message);
  const walkOut=writeAnimation({...walk.value,frames:walk.value.frames.map(f=>({...f,image:`characters/townsperson-villager/${f.image.replace('villager-walk-','').replace('-32x64.png','.png')}`})),residue:new Uint8Array()});
  // use the reviewed candidate delays and A/C/B/D frame order, with archive paths
  const order=['a','c','b','d']; const delay=walk.value.delay;
  const frames=order.map(l=>({image:`characters/townsperson-villager/${d}-0${order.indexOf(l)+1}.png`,transparent:{r:255,g:0,b:255},sound:''}));
  const w=writeAnimation({...walk.value,frames,delay,residue:new Uint8Array()}); if(!w.ok) throw new Error(w.error.message); writeFileSync(join(M,`walk-${d}.anm`),w.value);
  const i=writeAnimation({...walk.value,frames:[{image:`characters/townsperson-villager/${idle}`,transparent:{r:255,g:0,b:255},sound:''}],delay:0.15,residue:new Uint8Array()}); if(!i.ok) throw new Error(i.error.message); writeFileSync(join(M,`idle-${d}.anm`),i.value);
}
console.log('villager reviewed clips');
