"""Extract the two south-facing cels for the Epic 33 chibi proportion study."""
from argparse import ArgumentParser
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

import image_ops


def write_json(path, content):
    path.write_text(json.dumps(content,indent=2)+"\n")


def cel(source, height):
    alpha=source.getchannel("A").point(lambda value:255 if value>=128 else 0)
    source.putalpha(alpha)
    silhouette=alpha.getbbox()
    assert silhouette
    art=source.crop(silhouette)
    width=min(30,round(art.width*height/art.height))
    native=art.resize((width,height),Image.Resampling.BOX)
    native.putalpha(native.getchannel("A").point(lambda value:255 if value>=128 else 0))
    native=image_ops.apply(native,{"op":"reduce-colors","colors":32},Path("."))
    result=Image.new("RGBA",(32,64))
    result.alpha_composite(native,((32-width)//2,63-height))
    return result


def preview(cels, out):
    sheet=Image.new("RGBA",(580,302),"#172431")
    pen=ImageDraw.Draw(sheet)
    title=ImageFont.load_default(size=20)
    caption=ImageFont.load_default(size=15)
    pen.text((16,12),"Hero and Mum chibi scale study",font=title,fill="#eef1e4")
    panels=[
        (15,1,"Native 1x","#496736"),
        (205,2,"2x on grass","#496736"),
        (394,2,"2x on paving","#ae9a81"),
    ]
    for x,zoom,label_color,ground in panels:
        pen.text((x+4,57),label_color,font=caption,fill="#eef1e4")
        panel=Image.new("RGBA",(171,173),ground)
        for i,sprite in enumerate(cels):
            shown=sprite.resize((32*zoom,64*zoom),Image.Resampling.NEAREST)
            center=45+i*79
            panel.alpha_composite(shown,(center-shown.width//2,153-shown.height))
        sheet.alpha_composite(panel,(x,80))
        pen.text((x+45,267),"Hero",font=caption,fill="#e5ebe3",anchor="mt")
        pen.text((x+124,267),"Mum",font=caption,fill="#e5ebe3",anchor="mt")
    sheet.convert("RGB").save(out)


def build(reference, out):
    hero_crop=[13,16,164,306]
    hero=image_ops.apply(image_ops.load(reference/"hero-chibi-reference.png"),
                         {"op":"crop","rect":hero_crop},reference)
    hero=image_ops.remove_background(hero,"#2a3440",14,True)
    mum=image_ops.load(reference/"mum-chibi-study.png")
    subjects=[("hero-south-study",hero,48),("mum-south-study",mum,48)]
    atlas=Image.new("RGBA",(64,64))
    metadata={"format":"pixel-art-studio-packed-v1","image":"atlas.png","tile_size":32,
              "size":[64,64],"frames":{}}
    cels=[]
    for i,(name,source,height) in enumerate(subjects):
        sprite=cel(source,height)
        assert sprite.getchannel("A").getextrema()==(0,255)
        assert sprite.getchannel("A").getbbox()[3]==63
        atlas.paste(sprite,(32*i,0))
        cels.append(sprite)
        metadata["frames"][name]={"rect":[32*i,0,32,64],"pivot":[16,64],"facing":"south"}
    out.mkdir(parents=True,exist_ok=True)
    atlas.save(out/"atlas.png")
    write_json(out/"atlas.json",metadata)
    write_json(out/"sampling.json",{
        "hero":{"source":"../../reference/hero-chibi-reference.png","source_rect":hero_crop,
                "background":{"color":"#2a3440","tolerance":14}},
        "mum":{"source":"../../reference/mum-chibi-study.png"},
        "sampling":"box",
        "cutout_alpha_threshold":128,
        "colors_per_cel":32,
        "art_height":48,
        "canvas":[32,64],
        "baseline":63,
        "production_status":"proportion study",
    })
    preview(cels,out/"preview.png")


if __name__=="__main__":
    parser=ArgumentParser(description=__doc__)
    parser.add_argument("reference",type=Path)
    parser.add_argument("out",type=Path)
    args=parser.parse_args()
    build(args.reference,args.out)
