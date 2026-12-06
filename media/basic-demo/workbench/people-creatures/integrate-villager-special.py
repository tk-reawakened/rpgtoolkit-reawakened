"""Promote the reviewed Villager identity and the approved additional special pose into the archive."""
from pathlib import Path
from PIL import Image, ImageOps
import json

ARCHIVE=Path('media/basic-demo'); CAND=ARCHIVE/'workbench/people-creatures/proof/candidate-villager'
SAMPLE=ARCHIVE/'workbench/people-creatures/proof/reference/battle-sample-villager/special-source-v2.png'
SRC=ARCHIVE/'Bitmap/characters/townsperson-villager'; BST=ARCHIVE/'Bitmap/battle/townsperson-villager'
# world: reviewed candidate, east A/C/B/D and west mirrored
for d in ('south','north'):
    for i,l in enumerate('acbd',1): Image.open(CAND/f'villager-walk-{d}-{l}-32x64.png').convert('RGBA').save(SRC/f'{d}-0{i}.png')
raw_east=[Image.open(CAND/f'villager-walk-east-{l}-32x64.png').convert('RGBA') for l in 'acbd']
def planted(im):
    out=Image.new('RGBA',(32,64)); out.alpha_composite(im,(0,2)); return out
east=[planted(x) for x in raw_east]
west=[ImageOps.mirror(x) for x in east]
for i,im in enumerate(east,1): im.save(SRC/f'east-0{i}.png')
for i,im in enumerate(west,1): im.save(SRC/f'west-0{i}.png')
rows=[[Image.open(SRC/f'{d}-0{i}.png').convert('RGBA') for i in range(1,5)] for d in ('south','west','east','north')]
atlas=Image.new('RGBA',(128,256))
for r,frames in enumerate(rows):
    for c,im in enumerate(frames): atlas.alpha_composite(im,(c*32,r*64))
atlas.save(SRC/'atlas.png')
# battle: reviewed candidate except special, which uses the approved additional pose
for stance in ('rest','fight','defend','die'):
    frame=Image.open(CAND/f'villager-battle-{stance}-64x64.png').convert('RGBA')
    for i in (1,2,3): frame.save(BST/f'{stance}-0{i}.png')
raw=Image.open(SAMPLE).convert('RGBA'); px=raw.load()
for y in range(raw.height):
    for x in range(raw.width):
        r,g,b,a=px[x,y]
        if a and min(r,b)-g>140: px[x,y]=(0,0,0,0)
box=raw.getchannel('A').getbbox(); fig=raw.crop(box); scale=44/fig.height
fig=fig.resize((max(1,round(fig.width*scale)),44),Image.LANCZOS); fig.putalpha(fig.getchannel('A').point(lambda v:255 if v>=128 else 0))
special=Image.new('RGBA',(64,64)); special.alpha_composite(fig,((64-fig.width)//2,63-fig.height))
for i in (1,2,3): special.save(BST/f'special-0{i}.png')
brows=[]
for stance in ('rest','fight','defend','special','die'):
    f=Image.open(BST/f'{stance}-01.png').convert('RGBA'); brows.append([f,f,f])
batlas=Image.new('RGBA',(192,320))
for r,fs in enumerate(brows):
    for c,im in enumerate(fs): batlas.alpha_composite(im,(c*64,r*64))
batlas.save(BST/'atlas.png')
# maps
world={"format":"pixel-art-studio-packed-v1","image":"../../../Bitmap/characters/townsperson-villager/atlas.png","tile_size":32,"size":[128,256],"frames":{}}
for r,d in enumerate(('south','west','east','north')):
    for c in range(4): world['frames'][f'{d}-0{c+1}']={"rect":[c*32,r*64,32,64],"pivot":[16,64],"facing":d,"image":f"characters/townsperson-villager/{d}-0{c+1}.png"}
(ARCHIVE/'workbench/people-creatures/atlases/townsperson-villager-world.json').write_text(json.dumps(world,indent=2)+'\n')
bmap={"format":"pixel-art-studio-packed-v1","image":"../../../Bitmap/battle/townsperson-villager/atlas.png","tile_size":64,"size":[192,320],"frames":{}}
for r,s in enumerate(('rest','fight','defend','special','die')):
    for c in range(3): bmap['frames'][f'{s}-0{c+1}']={"rect":[c*64,r*64,64,64],"pivot":[32,64],"stance":s,"facing":"west","image":f"battle/townsperson-villager/{s}-0{c+1}.png"}
(ARCHIVE/'workbench/people-creatures/atlases/townsperson-villager-battle.json').write_text(json.dumps(bmap,indent=2)+'\n')
print('villager integrated')
