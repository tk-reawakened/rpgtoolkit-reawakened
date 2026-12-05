"""Convert the five Epic 33 street-art sheets into native source PNGs and packs."""
from argparse import ArgumentParser
from colorsys import rgb_to_hls, hls_to_rgb
from dataclasses import asdict, dataclass
import json
from math import dist
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

# Pixel Art Studio’s local scripts can be added to PYTHONPATH.
import image_ops


SHEETS = {
    "cars": ("cars-and-suv.png", (64, 75, 93)),
    "transport": ("shuttle-moped-bike.png", (64, 75, 93)),
    "street-a": ("street-props-a.png", (63, 74, 92)),
    "street-b": ("street-props-b.png", (62, 73, 90)),
    "lighting": ("town-lighting.png", (57, 70, 86)),
}


@dataclass(frozen=True)
class Piece:
    id: str
    label: str
    group: str
    sheet: str
    bounds: tuple[int, int, int, int]
    cells: tuple[int, int]
    scale: float = 0.32
    mode: str = "opaque-art"
    facing: str | None = None
    palette: str | None = None
    finish: str | None = None


def vehicle(
    name, label, sheet, rows, y_bounds, cells, scale, finish,
    palette, side_order=("west", "east"),
):
    directions = ("south", "north", *side_order)
    return [
        Piece(
            f"{name}-{facing}", f"{label} {facing}", label, sheet,
            (x0, y_bounds[0], x1, y_bounds[1]), cells, scale,
            "open-art" if finish == "bike" else "opaque-art", facing, palette, finish,
        )
        for facing, (x0, x1) in zip(directions, rows, strict=True)
    ]


CAR_BOXES = [(21, 218), (296, 489), (581, 877), (946, 1242)]
BUS_BOXES = [(29, 224), (274, 469), (525, 855), (904, 1237)]
MOPED_BOXES = [(56, 195), (300, 441), (552, 814), (943, 1209)]
BIKE_BOXES = [(53, 201), (293, 447), (522, 854), (902, 1236)]
BASE_VEHICLES = [
    ("mums-hatchback", "Mum’s teal hatchback", "cars", CAR_BOXES, (20, 220), (3, 3), 0.327,
     "hatch", ("west", "east"),
     [("plum-hatchback", "Plum hatchback", "plum"), ("terracotta-hatchback", "Terracotta hatchback", "terracotta")]),
    ("touring-suv", "Teal touring SUV", "cars", CAR_BOXES, (444, 674), (3, 3), 0.327,
     "suv", ("east", "west"),
     [("forest-touring-suv", "Forest touring SUV", "forest"), ("navy-touring-suv", "Navy touring SUV", "navy")]),
    ("school-shuttle", "Yellow school shuttle", "transport", BUS_BOXES, (20, 253), (4, 3), 0.327,
     "bus", ("west", "east"),
     [("blue-town-shuttle", "Blue town shuttle", "blue")]),
    ("red-moped", "Red moped", "transport", MOPED_BOXES, (292, 509), (3, 2), 0.28,
     "moped", ("east", "west"),
     [("mint-moped", "Mint moped", "mint")]),
    ("rune-bicycle", "Green rune bicycle", "transport", BIKE_BOXES, (565, 823), (3, 2), 0.25,
     "bike", ("east", "west"),
     [("plum-rune-bicycle", "Plum rune bicycle", "plum")]),
]
PALETTES = {
    "plum": (301, 0.83, 0.00),
    "terracotta": (16, 1.18, 0.02),
    "forest": (133, 0.88, -0.045),
    "navy": (220, 0.92, -0.065),
    "blue": (207, 0.86, -0.045),
    "mint": (155, 0.68, 0.075),
}


def vehicles():
    result = []
    for name, label, source, boxes, ys, cells, scale, finish, sides, variants in BASE_VEHICLES:
        for key, caption, palette in [(name, label, None), *variants]:
            result.extend(vehicle(key, caption, source, boxes, ys, cells, scale, finish, palette, sides))
    return result


def entries(group, sheet, rows, mode="opaque-art"):
    return [Piece(key, title, group, sheet, bounds, size, 0.32, mode)
            for key, title, bounds, size in rows]


def street_props():
    return [
        *entries("Solar benches", "street-a", [
            ("solar-bench-front", "Solar bench front", (41, 20, 220, 201), (2, 2)),
            ("solar-bench-back", "Solar bench back", (262, 20, 448, 201), (2, 2)),
            ("solar-bench-side-a", "Solar bench side A", (493, 38, 590, 201), (2, 2)),
            ("solar-bench-side-b", "Solar bench side B", (630, 38, 723, 201), (2, 2)),
        ], "open-art"),
        *entries("Mailboxes", "street-a", [
            ("mailbox-flag-side-a", "Mailbox raised flag A", (828, 52, 911, 199), (1, 2)),
            ("mailbox-front", "Mailbox front", (941, 42, 1015, 199), (1, 2)),
            ("mailbox-rear", "Mailbox red handle", (1042, 71, 1129, 199), (1, 2)),
            ("mailbox-flag-side-b", "Mailbox raised flag B", (1145, 52, 1230, 199), (1, 2)),
        ]),
        *entries("Potion vending", "street-a", [
            ("potion-vending-front", "Potion vending front", (57, 214, 205, 434), (2, 3)),
            ("potion-vending-back", "Potion vending back", (281, 214, 429, 434), (2, 3)),
            ("potion-vending-side-a", "Potion vending side A", (483, 214, 594, 434), (2, 3)),
            ("potion-vending-side-b", "Potion vending side B", (607, 214, 711, 434), (2, 3)),
        ]),
        *entries("Recycling bins", "street-a", [
            ("recycle-green-front", "Green bin front", (758, 270, 834, 411), (1, 2)),
            ("recycle-blue-front", "Blue bin front", (833, 270, 907, 411), (1, 2)),
            ("recycle-green-side", "Green bin side", (929, 270, 998, 411), (1, 2)),
            ("recycle-blue-side", "Blue bin side", (1000, 270, 1066, 411), (1, 2)),
            ("recycle-green-back", "Green bin plain", (1086, 270, 1160, 411), (1, 2)),
            ("recycle-blue-back", "Blue bin plain", (1160, 270, 1232, 411), (1, 2)),
        ]),
        *entries("Posts", "street-a", [
            ("post-metal-square-a", "Square metal post A", (39, 466, 100, 818), (1, 4)),
            ("post-metal-round", "Round metal post", (132, 466, 189, 820), (1, 4)),
            ("post-wood-a", "Timber post A", (197, 467, 257, 820), (1, 4)),
            ("post-wood-b", "Timber post B", (276, 467, 338, 820), (1, 4)),
            ("post-metal-square-b", "Square metal post B", (392, 466, 454, 820), (1, 4)),
        ]),
        *entries("Road signs", "street-a", [
            ("sign-creature-crossing", "Creature crossing", (971, 482, 1059, 654), (1, 2)),
            ("sign-stop", "Stop sign", (1067, 485, 1149, 654), (1, 2)),
            ("sign-bus-stop", "Bus stop sign", (1161, 483, 1231, 654), (1, 2)),
        ]),
        *entries("Fire hydrants", "street-a", [
            ("hydrant-brass-front", "Brass hydrant front", (824, 680, 915, 818), (1, 2)),
            ("hydrant-red-back", "Red hydrant back", (931, 679, 1022, 818), (1, 2)),
            ("hydrant-red-side", "Red hydrant side", (1039, 679, 1129, 818), (1, 2)),
            ("hydrant-brass-variant", "Brass hydrant variant", (1146, 680, 1237, 818), (1, 2)),
        ]),
    ]


def lights():
    return [
        *entries("Wall lights and markers", "lighting", [
            ("wall-cyan-crystal", "Cyan crystal sconce", (40, 26, 201, 227), (2, 3)),
            ("wall-amber-crystal", "Amber crystal sconce", (209, 32, 376, 227), (2, 3)),
            ("wall-hanging-lantern", "Hanging wall lantern", (407, 22, 566, 247), (2, 3)),
            ("wall-double-floodlight", "Double floodlight", (598, 62, 828, 207), (3, 2)),
            ("marker-violet", "Violet path marker", (850, 96, 928, 206), (1, 2)),
            ("marker-green", "Green path marker", (937, 84, 1014, 206), (1, 2)),
            ("crystal-address-plaque", "Crystal address plaque", (1047, 61, 1234, 197), (2, 2)),
        ], "lit"),
        *entries("Street lamps and signals", "lighting", [
            ("rune-lamp-single", "Single crystal lamppost", (51, 234, 195, 556), (2, 4)),
            ("rune-lamp-twin", "Twin crystal lamppost", (277, 243, 570, 556), (3, 4)),
            ("hook-crystal-lamp", "Curved crystal lamppost", (612, 244, 852, 556), (3, 4)),
            ("traffic-rune-side", "Rune signal side", (886, 329, 987, 556), (2, 3)),
            ("traffic-rune-front", "Rune signal front", (1097, 236, 1212, 557), (2, 4)),
        ], "lit"),
        *entries("Strings and lanterns", "lighting", [
            ("string-lights-long", "String lights long", (44, 572, 445, 818), (4, 3)),
            ("string-lights-short", "String lights short", (499, 593, 792, 818), (3, 3)),
            ("lantern-post-ornate", "Ornate lantern post", (808, 589, 933, 819), (2, 3)),
            ("orb-pedestal", "Crystal orb pedestal", (932, 635, 1048, 818), (2, 2)),
            ("illuminated-shop-sign", "Illuminated shop sign", (1053, 611, 1236, 787), (3, 2)),
        ], "lit"),
        *entries("Street sheet lamp variants", "street-a", [
            ("compact-rune-lamp", "Compact crystal lamppost", (459, 457, 577, 818), (2, 4)),
            ("utility-single-lamp", "Single arm utility lamp", (577, 466, 685, 818), (2, 4)),
            ("garden-lantern", "Short garden lantern", (704, 480, 789, 655), (1, 2)),
            ("utility-twin-lamp", "Twin arm utility lamp", (788, 468, 956, 656), (2, 2)),
        ], "lit"),
        *entries("Street sheet lamp variants", "street-b", [
            ("compact-twin-rune-lamp", "Compact twin crystal lamp", (575, 442, 783, 818), (3, 4)),
        ], "lit"),
    ]


# Glass plaques use the submitted source sheet’s pixel coordinates.
HATCH_WINDOWS_WEST = [
    [(659, 91), (689, 52), (697, 61), (689, 89), (676, 122), (662, 120)],
    [(691, 127), (723, 95), (800, 94), (815, 107), (827, 133), (698, 133)],
    [(823, 59), (842, 81), (852, 111), (846, 128), (832, 128), (822, 106)],
]
HATCH_WINDOWS = {
    "south": [[(58, 101), (63, 85), (77, 74), (91, 69), (161, 69), (174, 77),
               (181, 87), (184, 107), (181, 127), (170, 133), (67, 134), (58, 121)]],
    "north": [[(339, 120), (342, 108), (351, 93), (366, 87), (423, 87), (435, 93),
               (445, 111), (447, 123), (435, 131), (352, 132)]],
    "west": HATCH_WINDOWS_WEST,
    "east": [[(1823-x,y) for x,y in shape] for shape in HATCH_WINDOWS_WEST],
}


def glass_mask(image, piece):
    mask=Image.new("1",image.size)
    if piece.finish == "hatch":
        left,top=piece.bounds[:2]
        draw=ImageDraw.Draw(mask)
        for shape in HATCH_WINDOWS[piece.facing]:
            draw.polygon([(x-left,y-top) for x,y in shape],fill=1)
    return mask.load()


def recolor_body(image, piece):
    if piece.palette is None:
        return image
    hue, vivid, lift = PALETTES[piece.palette]
    result = image.copy()
    pixels = result.load()
    preserve = glass_mask(image, piece)
    for y in range(result.height):
        for x in range(result.width):
            r, g, b, alpha = pixels[x, y]
            if not alpha or preserve[x,y]:
                continue
            h, light, saturation = rgb_to_hls(r/255, g/255, b/255)
            angle = h * 360
            if piece.finish == "hatch":
                selected = 88 <= angle <= 188 and saturation >= .065 and .10 <= light <= .80
            elif piece.finish == "suv":
                # The luggage rack is outside the body color selection.
                selected = y >= 52 and 154 <= angle <= 192 and saturation >= .34 and g >= r+17
            elif piece.finish == "bus":
                selected = 31 <= angle <= 60 and saturation >= .40 and light >= .14
            elif piece.finish == "moped":
                selected = (angle <= 27 or angle >= 328) and saturation >= .22 and light >= .11
            else:
                selected = 106 <= angle <= 185 and saturation >= .18
            if selected:
                shift = (angle-142)*.16 if piece.finish in ("bike","hatch") else 0
                new_light = max(0, min(1, light + lift*(1-abs(2*light-1))))
                new_sat = min(.91, saturation*vivid)
                color = hls_to_rgb(((hue+shift)%360)/360,new_light,new_sat)
                pixels[x,y] = tuple(round(c*255) for c in color)+(alpha,)
    return result


def matte(image, color, mode):
    hex_color = "#" + "".join(f"{component:02x}" for component in color)
    tolerance = 11 if mode != "lit" else 53
    keyed = image_ops.remove_background(image,hex_color,tolerance,connected=mode!="open-art")
    if mode != "lit":
        return keyed
    # Recover the colored light on transparency using the source matte as the
    # compositing background. Keep dark outlines and solid cores opaque.
    result = Image.new("RGBA",image.size)
    target = result.load()
    for y in range(image.height):
        for x in range(image.width):
            r,g,b,_ = image.getpixel((x,y))
            body = keyed.getpixel((x,y))[3]
            rgb=(r,g,b)
            if body:
                target[x,y]=rgb+(255,)
                continue
            difference=dist(rgb,color)
            if difference <= 12:
                continue
            minimum = max(
                (channel-bg)/(255-bg) if channel >= bg else (bg-channel)/bg
                for channel,bg in zip(rgb,color,strict=True)
            )
            strength = max(minimum,min(1,(difference-12)/53))
            unmatted=tuple(
                max(0,min(255,round(bg+(channel-bg)/strength)))
                for channel,bg in zip(rgb,color,strict=True)
            )
            target[x,y]=unmatted+(round(255*strength),)
    return result


def rasterize(piece, images):
    x0,y0,x1,y1=piece.bounds
    assert 0<=x0<x1<=1264 and 0<=y0<y1<=848
    img=images[piece.sheet].crop(piece.bounds)
    img=matte(img,SHEETS[piece.sheet][1],piece.mode)
    img=recolor_body(img,piece)
    bounds=img.getchannel("A").getbbox()
    assert bounds,piece.id
    # Keep cutouts from touching their atlas bounds and preserve the aspect ratio.
    art=img.crop(bounds)
    w,h=(cell*32 for cell in piece.cells)
    scale=min(piece.scale,(w-2)/art.width,(h-2)/art.height)
    size=tuple(max(1,round(n*scale)) for n in art.size)
    art=art.resize(size,Image.Resampling.BOX)
    if piece.mode!="lit":
        art.putalpha(art.getchannel("A").point(lambda n:255 if n>=122 else 0))
    result=Image.new("RGBA",(w,h))
    result.alpha_composite(art,((w-size[0])//2,h-1-size[1]))
    assert result.getchannel("A").getextrema()==(0,255),piece.id
    return result


def layout(pieces, columns=16):
    used=set()
    placements=[]
    height=0
    for piece in pieces:
        w,h=piece.cells
        for i in range(4096):
            y,x=divmod(i,columns)
            if x+w>columns:
                continue
            cells={(x+dx,y+dy) for dy in range(h) for dx in range(w)}
            if cells.isdisjoint(used):
                used.update(cells)
                height=max(height,y+h)
                placements.append((piece,x*32,y*32))
                break
        else:
            raise ValueError(piece.id)
    return (columns*32,height*32),placements


def write_pack(pieces, frames, key, title, path):
    lines=[
        "contract: asset-pack","version: 1.0.0-pre.1","name: "+title,"projection: 2d",
        "grid: {tileWidth: 32, tileHeight: 32}","sources:",
        f"  - {{id: {key}, file: Bitmap/epic-33-{key}-atlas.png, transparent: {{mode: alpha}}}}",
        "assets:",
    ]
    for piece in pieces:
        frame=frames[piece.id]
        x,y=frame["pivot"]
        lines.extend([
            "  - id: "+piece.id,
            "    name: "+json.dumps(piece.label,ensure_ascii=False),
            "    category: "+json.dumps(piece.group,ensure_ascii=False),
            "    kind: prop",
            f"    anchor: {{x: {x}, y: {y}, snap: bottom-center}}",
            f"    visuals: [{{source: {key}, rect: {frame['rect']}}}]",
        ])
    path.write_text("\n".join(lines)+"\n",encoding="utf-8")


def preview(pieces, sprites, count_columns, path):
    groups={}
    for piece in pieces:
        groups.setdefault(piece.group,[]).append(piece)
    is_vehicle=bool(pieces[0].facing)
    unit_w=152 if is_vehicle else 146
    count_columns=4 if is_vehicle else count_columns
    unit_h=146 if is_vehicle else 156
    height=12+sum(26+unit_h*((len(group)+count_columns-1)//count_columns)+8 for group in groups.values())
    sheet=Image.new("RGBA",(unit_w*count_columns+24,height),"#192431")
    draw=ImageDraw.Draw(sheet)
    font=ImageFont.load_default(size=13)
    title=ImageFont.load_default(size=17)
    y=10
    for group,members in groups.items():
        draw.text((12,y),group,fill="#eef3e9",font=title)
        y+=24
        for i,piece in enumerate(members):
            art=sprites[piece.id]
            x0=12+i%count_columns*unit_w+(unit_w-art.width)//2
            y0=y+i//count_columns*unit_h+unit_h-24-art.height
            for yy in range(0,art.height,8):
                for xx in range(0,art.width,8):
                    color="#6a7e96" if ((yy//8+xx//8)%2) else "#314254"
                    draw.rectangle((x0+xx,y0+yy,x0+xx+7,y0+yy+7),fill=color)
            sheet.alpha_composite(art,(x0,y0))
            draw.text((x0+art.width//2,y0+art.height+4),piece.facing or piece.label,
                      fill="#f1f3e9",font=font,anchor="mt")
        y+=unit_h*((len(members)+count_columns-1)//count_columns)+10
    sheet.convert("RGB").save(path)


def save_json(path, data):
    path.write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")


def export(pieces, key, title, images, dest):
    assert len(pieces)==len({piece.id for piece in pieces})
    size,placements=layout(pieces)
    frames={}
    sprites={}
    sheet=Image.new("RGBA",size)
    for piece,x,y in placements:
        art=rasterize(piece,images)
        sprites[piece.id]=art
        sheet.paste(art,(x,y))
        frames[piece.id]={
            "rect":[x,y,art.width,art.height],
            "pivot":[art.width//2,art.height-1],
            "source":"../../reference/"+SHEETS[piece.sheet][0],
            "source_rect":[piece.bounds[0],piece.bounds[1],
                           piece.bounds[2]-piece.bounds[0],piece.bounds[3]-piece.bounds[1]],
        }
        if piece.facing:
            frames[piece.id].update({"facing":piece.facing,"palette":piece.palette or "source"})
    folder=dest/"workbench"/key
    folder.mkdir(parents=True,exist_ok=True)
    (dest/"Bitmap").mkdir(exist_ok=True)
    (dest/"packs").mkdir(exist_ok=True)
    png="Bitmap/epic-33-"+key+"-atlas.png"
    sheet.save(dest/png)
    save_json(folder/"atlas.json",{"format":"pixel-art-studio-packed-v1","image":"../../"+png,
        "tile_size":32,"size":list(size),"frames":frames})
    save_json(folder/"sampling.json",{"sheets":{
        name:{"file":"../../reference/"+data[0],"matte":data[1]}
        for name,data in SHEETS.items() if any(piece.sheet==name for piece in pieces)},
        "palettes":PALETTES if key=="vehicles" else {},
        "hatchback_window_masks":HATCH_WINDOWS if key=="vehicles" else {},
        "assets":[asdict(piece) for piece in pieces]})
    write_pack(pieces,frames,key,title,dest/"packs"/f"epic-33-{key}.tkrpack")
    preview(pieces,sprites,6,dest/f"{key}-preview.png")
    print(f"{key}: {len(pieces)} frames, {size[0]}x{size[1]} PNG")


def main():
    parser=ArgumentParser(description=__doc__)
    parser.add_argument("reference",type=Path)
    parser.add_argument("out",type=Path)
    args=parser.parse_args()
    images={key:image_ops.load(args.reference/record[0]) for key,record in SHEETS.items()}
    args.out.mkdir(parents=True,exist_ok=True)
    export(vehicles(),"vehicles","Epic 33 Vehicles",images,args.out)
    export(street_props(),"street-props","Epic 33 Street Props",images,args.out)
    export(lights(),"lighting","Epic 33 Lighting",images,args.out)


if __name__=="__main__":
    main()
