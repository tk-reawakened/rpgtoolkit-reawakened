import fs from 'node:fs';
import assert from 'node:assert/strict';

const out = process.argv[2];
const size = 32;
const mod = (n, m) => ((n % m) + m) % m;
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => t * t * (3 - 2 * t);
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
function random(x, y, seed = 0) {
  const key = Math.imul(x + 101, 0x1f123bb5) ^ Math.imul(y + 157, 0x05491333) ^ Math.imul(seed + 7, 0x6f5c3c13);
  const a = Math.imul(key ^ (key >>> 16), 0x7feb352d);
  const b = Math.imul(a ^ (a >>> 15), 0x846ca68b);
  return ((b ^ (b >>> 16)) >>> 0) / 4294967296;
}
function noise(x, y, pitch, seed) {
  const count = size / pitch;
  const u = x / pitch;
  const v = y / pitch;
  const i = Math.floor(u);
  const j = Math.floor(v);
  const sample = (a, b) => random(mod(a, count), mod(b, count), seed);
  return lerp(lerp(sample(i,j),sample(i+1,j),ease(u-i)),lerp(sample(i,j+1),sample(i+1,j+1),ease(u-i)),ease(v-j));
}
function swatches(hex) {
  return hex.split(' ').map(value => [0,2,4].map(start => parseInt(value.slice(start,start+2),16)));
}
const palette = {
  grass: swatches('294e26 3b6527 4b7629 58862b 668f30 779f36 91af43'),
  blades: swatches('276137 31763c 47954b 63a74a 8fbc51 b7ca64'),
  soil: swatches('795234 8f613d a47247 b08251 c29562 d1a674'),
  path: swatches('6f5342 876a53 a18065 b6967a c5a787 d6b99b e0c5a4'),
  slab: swatches('897669 a58f7d baaa98 c5b3a1 d4c2ac e1cfb8'),
  brick: swatches('774539 925641 a9644b bd6d50 c87b5a d78d6a e1a07d'),
  water: swatches('143c58 1c5270 216181 276e8f 30799a 3d8ba2 60a8b4'),
  shallows: swatches('265c68 347987 4d9398 68a9a0 88bdac b2d1b0'),
  shore: swatches('574235 73543d 876744 a08250 b4a160'),
  curb: swatches('7d6552 aa8f74 c1a58b d4bc9c e1c6a8'),
  flowers: swatches('f9e1a0 f8f1c2 f4b664 e886ac f9c3d0 b2a0d4 e0c9ef'),
};
function shade(color, delta) {
  return color.map(channel => clamp(Math.round(channel + delta), 0, 255));
}
function color(group, level) {
  return palette[group][clamp(level,0,palette[group].length-1)];
}
function texture(x,y,seed) {
  return 0.57 * noise(x,y,8,seed) + 0.28 * noise(x,y,4,seed+4) + 0.15 * random(mod(x,32),mod(y,32),seed+30);
}
function tanStones(x,y) {
  const px = Math.floor(mod(x,32));
  const py = Math.floor(mod(y,32));
  const horizontalJitter = [0,0,1,1,1,0,0,0,-1,-1,-1,0,0,1,1,1,0,0,0,0,-1,-1,0,0,0,1,1,0,0,0,0,0][px];
  const cy = mod(py + horizontalJitter,32);
  const row = Math.floor(cy/8);
  const ends = [[0,9,21,32], [0,5,16,27,32], [0,12,22,32], [0,6,18,28,32]][row];
  const stoneX = mod(px + (cy % 8 < 3 ? 1 : 0),32);
  const k = ends.findIndex((edge,n) => n > 0 && stoneX < edge) - 1;
  const dx = stoneX - ends[k];
  const dy = cy % 8;
  if(dy === 0 || (dx === 0 && dy > 1 && dy < 7)) return shade(color('path',1),5*texture(x,y,13));
  const across = ends[k+1]-stoneX;
  const top = dy === 1 || dx === 1;
  const bevel = top ? 11 : dy === 7 || across === 1 ? -9 : 0;
  const base = 2 + Math.floor(random(k,row,6)*3.7);
  return shade(color('path',base),bevel + 10*(texture(x,y,13)-0.5));
}
function clayBricks(x,y) {
  const u=(x+y+4)/8;
  const v=(y-x+8)/8;
  const i=Math.floor(u), j=Math.floor(v);
  const quadrant=mod(i-j,4);
  const alongU=quadrant===0 || quadrant===1;
  const bx=alongU && quadrant===1 ? i-1 : i;
  const by=!alongU && quadrant===2 ? j-1 : j;
  const p = u-bx;
  const q = v-by;
  const pu = (alongU?2:1) - p;
  const qv = (alongU?1:2) - q;
  const depth = Math.min(p,q,pu,qv);
  if (depth < 0.07) return shade(color('brick',0),-8);
  const idx=2+Math.floor(random(mod(bx,4),mod(by,4),12)*4);
  const bevel=p<0.16 || q<0.16 ? 14 : pu<0.18 || qv<0.18 ? -13 : 0;
  return shade(color('brick',idx), bevel+11*(texture(x,y,16)-0.5));
}
function material(type,x,y) {
  const px=Math.floor(mod(x,size)), py=Math.floor(mod(y,size));
  switch (type) {
    case 'lawn': {
      const coarse = noise(x,y,4,4);
      const grain = random(px,py,10);
      const blades = random(px,Math.floor(py/2),9);
      const shadeIndex = 2.7 + 1.7*coarse + 0.62*grain + 0.60*blades;
      return color('grass',Math.floor(shadeIndex));
    }
    case 'dirt':
      return color('soil',Math.floor(1+4.5*texture(x,y,11)));
    case 'water': {
      const wave = mod(py + Math.floor(3*noise(x,y,8,94)),8);
      const gleam = noise(x,y,8,31);
      const grade = wave === 0 && gleam>0.62 ? 1 : 0;
      return shade(color('water',3+grade), 19*(texture(x,y,99)-0.5));
    }
    case 'path':
      return tanStones(x,y);
    case 'concrete': {
      const relief = texture(x,y,16);
      if (px===0 || py===0) return shade(color('slab',0),8*relief);
      if (px===1 || py===1) return shade(color('slab',4),5*relief);
      if (px===31 || py===31) return shade(color('slab',1),8*relief);
      return shade(color('slab',3),20*(relief-0.5));
    }
    case 'brick':
      return clayBricks(x,y);
    default:
      throw Error(type);
  }
}
const rows = [
  {a:'lawn', b:'water', edge:'bank'},
  {a:'lawn', b:'concrete', edge:'curb'},
  {a:'lawn', b:'path', edge:'stone'},
  {a:'lawn', b:'dirt', edge:'soft'},
  {a:'concrete', b:'brick', edge:'curb'},
  {a:'concrete', b:'path', edge:'joint'},
  {a:'brick', b:'path', edge:'joint'},
  {a:'lawn', b:'brick', edge:'curb'},
];
function field(mask,x,y,edge) {
  const p=x/size, q=y/size;
  const round = edge==='bank' || edge==='soft';
  const u=round ? ease(p) : lerp(p,ease(p),0.57);
  const v=round ? ease(q) : lerp(q,ease(q),0.57);
  const k=lerp(lerp(mask&1,(mask>>1)&1,u),lerp((mask>>2)&1,(mask>>3)&1,u),v);
  const wobble= round ? 0.095*(noise(x,y,8,35)-0.5)+0.063*(noise(x,y,4,92)-0.5) : 0;
  return k-0.5+wobble;
}
function transition(row,mask,x,y) {
  if (mask===0 || mask===15) return material(mask===0?row.a:row.b,x,y);
  const d=field(mask,x,y,row.edge);
  switch (row.edge) {
    case 'bank': {
      if(d < -0.12) return material(row.a,x,y);
      if(d < -0.07) return shade(material(row.a,x,y),-8);
      if(d < -0.025) return color('shore',3 + (texture(x,y,28)>0.59?1:0));
      if(d < 0.045) return color('shore',Math.floor(3*texture(x,y,67)));
      if(d < 0.105) return color('shallows',3 + (noise(x,y,4,44)>0.57?2:0));
      if(d < 0.17) return color('shallows',2 + (noise(x,y,4,47)>0.58?1:0));
      if(d < 0.25) return color('shallows',1);
      return material(row.b,x,y);
    }
    case 'curb': {
      if(d < -0.144) return material(row.a,x,y);
      if(d < -0.096) return color('curb',1);
      if(d < -0.047) return shade(color('curb',3),8*(texture(x,y,16)-0.5));
      if(d < 0.014) return shade(color('curb',2),10*(texture(x,y,12)-0.5));
      if(d < 0.057) return shade(material(row.b,x,y),-13);
      return material(row.b,x,y);
    }
    case 'stone':
      if(d < -0.045) return material(row.a,x,y);
      if(d < 0.038) return shade(material(row.b,x,y),-19);
      return material(row.b,x,y);
    case 'joint':
      if(Math.abs(d)<0.03) return shade(material(d<0?row.a:row.b,x,y),-14);
      return material(d<0?row.a:row.b,x,y);
    case 'soft':
      if(d < -0.075) return material(row.a,x,y);
      if(d < 0.05 && texture(x,y,86)>0.40) return shade(material(row.a,x,y),-10);
      return material(row.b,x,y);
    default:
      throw Error(row.edge);
  }
}
function canvas(width,height,background=[19,30,30]) {
  const data=Buffer.alloc(width*height*3);
  function pixel(x,y,rgb) {
    if(x<0 || y<0 || x>=width || y>=height) return;
    const index=3*(y*width+x);
    data[index]=rgb[0]; data[index+1]=rgb[1]; data[index+2]=rgb[2];
  }
  function rectangle(x,y,w,h,rgb) {
    for(let py=y;py<y+h;py++) for(let px=x;px<x+w;px++) pixel(px,py,rgb);
  }
  rectangle(0,0,width,height,background);
  return {width,height,data,pixel,rectangle};
}
function blit(dest,src,x,y) {
  for(let py=0;py<src.height;py++) {
    const target=(dest.width*(py+y)+x)*3;
    src.data.copy(dest.data,target,py*src.width*3,(py+1)*src.width*3);
  }
}
function tile(fn) {
  const result=canvas(size,size);
  for(let y=0;y<size;y++) for(let x=0;x<size;x++) result.pixel(x,y,fn(x+0.5,y+0.5));
  return result;
}
function tuft(tile,x,y,variant=0) {
  const marks=[[-2,-2,1],[-1,-1,2],[0,-3,3],[0,-2,2],[0,-1,1],[1,-1,2],[2,-2,3],[0,0,0],[1,0,1]];
  for(const [dx,dy,shade] of marks) tile.pixel(x+dx,y+dy,color('blades',shade+variant));
}
function flower(tile,x,y,kind) {
  tile.pixel(x,y+1,color('blades',2));
  tile.pixel(x,y+2,color('blades',1));
  tile.pixel(x+1,y+1,color('blades',3));
  tile.pixel(x-1,y,color('flowers',kind));
  tile.pixel(x+1,y,color('flowers',kind));
  tile.pixel(x,y-1,color('flowers',kind));
  tile.pixel(x,y,color('flowers',2));
}
function ripple(tile,x,y,length) {
  tile.rectangle(x,y,length,1,color('water',5));
  tile.rectangle(x+2,y+1,length-4,1,color('water',4));
}
function lily(tile,x,y,flowered) {
  tile.rectangle(x-4,y-2,11,6,color('water',1));
  for(let dy=-4;dy<=4;dy++) for(let dx=-5;dx<=5;dx++) {
    if((dx*dx)/33+(dy*dy)/23>1 || (dx>1 && Math.abs(dy)<dx/2)) continue;
    tile.pixel(x+dx,y+dy,color('blades',dy<-1?4:dy<2?3:1));
  }
  if(flowered) flower(tile,x-1,y,4);
}
const details = [
  ['lawn',()=>{}],
  ['lawn',t=>{tuft(t,9,10);tuft(t,23,20);tuft(t,15,25,1);}],
  ['lawn',t=>{flower(t,9,11,1);flower(t,15,13,1);flower(t,18,18,0);tuft(t,23,23);}],
  ['lawn',t=>{flower(t,20,9,6);flower(t,18,14,3);flower(t,15,19,4);tuft(t,11,22);}],
  ['lawn',t=>{t.rectangle(13,19,12,4,color('grass',1));t.rectangle(14,17,8,4,color('path',2));t.rectangle(16,16,4,2,color('path',4));t.pixel(15,18,color('path',5));tuft(t,7,12);}],
  ['dirt',()=>{}],
  ['path',()=>{}],
  ['concrete',()=>{}],
  ['brick',()=>{}],
  ['water',()=>{}],
  ['water',t=>{ripple(t,6,12,10);ripple(t,18,25,8);}],
  ['water',t=>{lily(t,12,12,false);lily(t,22,20,true);}],
  ['water',t=>{lily(t,17,15,false);ripple(t,7,25,11);}],
  ['concrete',t=>{t.rectangle(7,13,7,6,color('slab',1));t.rectangle(8,14,5,4,color('slab',2));for(let x=8;x<13;x+=2)t.rectangle(x,14,1,4,color('slab',0));}],
  ['brick',t=>{t.rectangle(11,11,10,10,color('brick',0));t.rectangle(12,12,8,8,color('curb',1));for(let y=13;y<20;y+=2)t.rectangle(13,y,6,1,color('brick',0));}],
  ['lawn',t=>{tuft(t,11,12,1);tuft(t,16,18);tuft(t,19,13);tuft(t,23,21,1);}],
].map(([name,decorate]) => {
  const t=tile((x,y)=>material(name,x,y));
  decorate(t);
  return t;
});

const transitionTiles=rows.map(row=>Array.from({length:16},(_,mask)=>tile((x,y)=>transition(row,mask,x,y))));

function checkJoins() {
  let checked=0;
  for(const row of rows) {
    for(let left=0;left<16;left++) for(let right=0;right<16;right++) {
      for(let p=0;p<=size;p+=0.5) {
        if ((left&2)===((right&1)<<1) && (left&8)===((right&4)<<1)) {
          assert.deepEqual(transition(row,left,size,p),transition(row,right,0,p));
          checked++;
        }
        if ((left&4)===((right&1)<<2) && (left&8)===((right&2)<<2)) {
          assert.deepEqual(transition(row,left,p,size),transition(row,right,p,0));
          checked++;
        }
      }
    }
  }
  return checked;
}

const atlas=canvas(size*16,size*9);
for(let c=0;c<16;c++) {
  blit(atlas,details[c],size*c,0);
  for(let row=0;row<rows.length;row++) blit(atlas,transitionTiles[row][c],size*c,size*(row+1));
}
const preview=canvas(520,328);
function layout(grid,rowIndex,destX,destY,decorations) {
  const w=grid[0].length-1, h=grid.length-1;
  for(let j=0;j<h;j++) for(let i=0;i<w;i++) {
    const mask=Number(grid[j][i]) + (Number(grid[j][i+1])<<1)
      + (Number(grid[j+1][i])<<2) + (Number(grid[j+1][i+1])<<3);
    const variant=decorations.get(j*w+i);
    if(variant!==undefined) assert(mask===0 || mask===15, 'Only decorate a full tile');
    blit(preview,variant===undefined?transitionTiles[rowIndex][mask]:details[variant],destX+i*size,destY+j*size);
  }
}
function area(w,h,fn) {
  return Array.from({length:h+1},(_,y)=>Array.from({length:w+1},(_,x)=>fn(x,y)?'1':'0').join(''));
}
layout(area(8,6,(x,y)=>y>=2 && y<=5 && x>=2 && x<=6 && !(x===2&&y===2) && !(x===6&&y>=4)),0,0,0,new Map([[2,2],[8,1],[15,15],[27,11],[28,10],[39,4]]));
layout(area(8,6,(x,y)=>(y>=1 && y<=3) || (y<=2 && x>=6)),7,264,0,new Map([[16,14],[40,3],[45,2]]));
layout(area(8,4,(x,y)=>(x>=3 && x<=5) || (x>=4 && y>=2)),2,0,200,new Map([[0,2],[17,1],[24,15],[25,4]]));
layout(area(8,4,(x,y)=>x>=4),4,264,200,new Map([[10,13],[22,14]]));
function write(image,name) {
  const header=Buffer.from(`P6\n${image.width} ${image.height}\n255\n`);
  fs.writeFileSync(`${out}/${name}.ppm`,Buffer.concat([header,image.data]));
}
write(atlas,'generic-terrain');
write(preview,'terrain-join-preview');
console.log('Shared edge color samples verified:',checkJoins());
