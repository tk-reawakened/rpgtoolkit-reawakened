"""Asset table for the scenery family (Epic 33.3, #4381).

One owner for every per-asset fact: source sheet position, game-scale size, collision
and walk-behind footprint, and (for buildings) the entrance. `build-sprites.py` cuts
the sprites from it and `build-library.py` writes the packs and manifest from it.

Geometry is written as fractions of the finished sprite (origin top-left, x right,
y down) so it follows the size; `anchor` is bottom-centre unless an entry says
otherwise. Points are converted to anchor-relative offsets by the library builder.
"""
from dataclasses import dataclass, field

CELL = 32


@dataclass
class Asset:
    id: str
    name: str
    category: str
    sheet: str            # key in SHEETS
    index: int            # reading-order component index within the sheet
    width: int            # finished sprite width in pixels (height follows the aspect)
    purpose: str
    kind: str = "prop"    # pack kind: stamp | prop | backdrop
    # collision: list of rectangles (fx0, fy0, fx1, fy1) in sprite fractions, or helper names
    solid: list = field(default_factory=list)
    under: list = field(default_factory=list)
    door: tuple | None = None   # (fx0, fy0, fx1, fy1) activation rectangle in front of an entrance
    placement: str = "floor"    # floor | wall | flat  (how the asset is meant to be placed)
    note: str = ""


# (file name in reference/scenery, expected component count, dilation to merge parts, rows)
SHEETS = {
    "trees": ("trees.png", 6, 14, 2),
    "nature-small": ("nature-small.png", 12, 14, 3),
    "cave-props": ("cave-props.png", 9, 14, 3),
    "buildings": ("buildings.png", 5, 14, 2),
    "furniture-cottage": ("furniture-cottage.png", 12, 14, 3),
    "furniture-shop": ("furniture-shop.png", 12, 14, 3),
    "furniture-home": ("furniture-home.png", 12, 14, 3),
    "openings": ("openings.png", 12, 14, 3),
}


def trunk(fw=0.22, depth=10):
    """A narrow trunk footprint centred on the anchor; depth is in pixels (see `rect_px`)."""
    return ("px", -fw / 2, depth, fw / 2)


def base(fx0=0.06, fx1=0.94, depth_fraction=0.42):
    return ("base", fx0, fx1, depth_fraction)


def top(fx0=0.04, fx1=0.96, below=0.40):
    """Walk-behind: everything above the footprint (`below` = footprint depth fraction)."""
    return ("top", fx0, fx1, below)


NATURE = [
    Asset("pine", "Pine", "Trees", "trees", 0, 112, "Tall evergreen for woodland edges and cave approaches.", solid=[trunk(0.16, 10)], under=[("top", 0.06, 0.94, 0.08)]),
    Asset("birch", "Birch", "Trees", "trees", 1, 96, "Slender pale-barked tree for lighter woodland.", solid=[trunk(0.12, 10)], under=[("top", 0.04, 0.96, 0.08)]),
    Asset("autumn-oak", "Autumn oak", "Trees", "trees", 2, 128, "Broad canopy tree with orange and red foliage; a woodland focal point.", solid=[trunk(0.2, 12)], under=[("top", 0.02, 0.98, 0.14)]),
    Asset("dead-tree", "Dead tree", "Trees", "trees", 3, 112, "Bare gnarled tree for grim paths, caves and clearings.", solid=[trunk(0.2, 10)], under=[("top", 0.06, 0.94, 0.14)]),
    Asset("fruit-tree", "Apple tree", "Trees", "trees", 4, 96, "Small round fruit tree for gardens and orchards.", solid=[trunk(0.18, 10)], under=[("top", 0.04, 0.96, 0.12)]),
    Asset("fallen-log", "Fallen log", "Rocks and logs", "trees", 5, 96, "Mossy fallen log that blocks a trail edge.", solid=[("base", 0.04, 0.96, 0.5)]),
    Asset("blossom-shrub", "Blossom shrub", "Shrubs", "nature-small", 0, 40, "Round flowering shrub for garden borders.", solid=[("base", 0.1, 0.9, 0.5)]),
    Asset("berry-bush", "Berry bush", "Shrubs", "nature-small", 1, 40, "Round berry bush for hedgerows and woodland edges.", solid=[("base", 0.1, 0.9, 0.5)]),
    Asset("holly-bush", "Holly bush", "Shrubs", "nature-small", 2, 40, "Dense spiky evergreen bush for hedges and cave mouths.", solid=[("base", 0.1, 0.9, 0.5)]),
    Asset("fern-clump", "Fern clump", "Shrubs", "nature-small", 3, 40, "Walk-through fern undergrowth for woodland floors.", placement="flat"),
    Asset("boulder", "Boulder", "Rocks and logs", "nature-small", 4, 56, "Large mossy boulder that blocks a path.", solid=[("base", 0.04, 0.96, 0.6)]),
    Asset("stone-trio", "Three small stones", "Rocks and logs", "nature-small", 5, 48, "Low stones for trail dressing.", solid=[("base", 0.1, 0.9, 0.5)]),
    Asset("cairn", "Trail cairn", "Rocks and logs", "nature-small", 6, 28, "Stacked stones marking a trail.", solid=[("base", 0.1, 0.9, 0.4)]),
    Asset("standing-stone", "Standing stone", "Rocks and logs", "nature-small", 7, 32, "Tall weathered monolith for clearings.", solid=[("base", 0.05, 0.95, 0.3)], under=[("top", 0.1, 0.9, 0.3)]),
    Asset("daisies", "Daisies", "Flowers", "nature-small", 8, 32, "Walk-through white daisy tuft.", placement="flat"),
    Asset("poppies", "Poppies", "Flowers", "nature-small", 9, 32, "Walk-through red poppy tuft.", placement="flat"),
    Asset("lavender", "Lavender", "Flowers", "nature-small", 10, 32, "Walk-through purple lavender bunch.", placement="flat"),
    Asset("sunflowers", "Sunflowers", "Flowers", "nature-small", 11, 40, "Three tall sunflowers; solid stems, walk-behind blooms.", solid=[trunk(0.3, 6)], under=[("top", 0.0, 1.0, 0.1)]),
    Asset("stalagmite-cluster", "Stalagmite cluster", "Cave dressing", "cave-props", 0, 64, "Three stalagmites on a rock base for cave rooms.", solid=[("base", 0.08, 0.92, 0.45)]),
    Asset("stalagmite-tall", "Tall stalagmite", "Cave dressing", "cave-props", 1, 48, "One thick tall stalagmite.", solid=[("base", 0.1, 0.9, 0.3)], under=[("top", 0.2, 0.8, 0.3)]),
    Asset("crystals-blue", "Blue crystals", "Cave dressing", "cave-props", 2, 56, "Glowing blue crystal cluster.", solid=[("base", 0.1, 0.9, 0.45)]),
    Asset("crystals-amber", "Amber crystals", "Cave dressing", "cave-props", 3, 56, "Glowing amber crystal cluster.", solid=[("base", 0.1, 0.9, 0.45)]),
    Asset("mushrooms-glow", "Glow mushrooms", "Cave dressing", "cave-props", 4, 48, "Bioluminescent mushrooms for damp caves.", solid=[("base", 0.2, 0.8, 0.3)]),
    Asset("mushrooms-red", "Red mushrooms", "Cave dressing", "cave-props", 5, 48, "Red-capped mushrooms for woodland and caves.", solid=[("base", 0.2, 0.8, 0.3)]),
    Asset("rubble-pile", "Rubble pile", "Cave dressing", "cave-props", 6, 64, "Fallen rock pile that blocks a cave passage.", solid=[("base", 0.04, 0.96, 0.55)]),
    Asset("mine-support", "Mine support frame", "Cave dressing", "cave-props", 7, 96, "Wooden doorway frame: walk between the posts, behind the beam.", kind="stamp",
          solid=[("px_posts", 0.18, 0.18, 12)], under=[("top", 0.0, 1.0, 0.12)]),
    Asset("mine-lantern", "Hanging mine lantern", "Cave dressing", "cave-props", 8, 40, "Lantern on a bracket post for tunnels.", solid=[trunk(0.28, 6)]),
]

# Interior furnishings; footprint depth is a fraction of the sprite height.
def furn(id, name, cat, sheet, idx, width, purpose, depth=0.42, under=True, mode="floor", fx0=0.04, fx1=0.96):
    solid = [] if mode in ("wall", "flat") else [("base", fx0, fx1, depth)]
    walk = [("top", fx0, fx1, depth)] if (under and mode == "floor") else []
    return Asset(id, name, cat, sheet, idx, width, purpose, solid=solid, under=walk, placement=mode)


FURNITURE = [
    furn("bed-single-quilt", "Single bed", "Bedroom", "furniture-cottage", 0, 64, "Single timber bed with patchwork quilt.", 0.5),
    furn("wardrobe-timber", "Timber wardrobe", "Bedroom", "furniture-cottage", 1, 56, "Tall double-door wardrobe.", 0.3),
    furn("table-cloth-candle", "Cottage table", "Dining", "furniture-cottage", 2, 80, "Table with runner, candle and flowers.", 0.55, under=False),
    furn("chair-high-back", "High-back chair", "Dining", "furniture-cottage", 3, 36, "Simple timber chair.", 0.45, under=False),
    furn("stool-round", "Round stool", "Dining", "furniture-cottage", 4, 28, "Three-legged stool.", 0.6, under=False),
    furn("bench-plank", "Plank bench", "Dining", "furniture-cottage", 5, 80, "Long plank bench for inns and halls.", 0.6, under=False),
    furn("fireplace-stone", "Stone fireplace", "Hearth", "furniture-cottage", 6, 96, "Wide stone fireplace with mantel; the room's focal point.", 0.3),
    furn("bookshelf-tall", "Tall bookshelf", "Study", "furniture-cottage", 7, 64, "Tall bookshelf with books and jars.", 0.25),
    furn("barrel-iron-hooped", "Barrel", "Storage", "furniture-cottage", 8, 40, "Iron-hooped barrel.", 0.5, under=False),
    furn("crates-sack", "Crates and sack", "Storage", "furniture-cottage", 9, 64, "Stacked crates with a grain sack.", 0.5, under=False),
    furn("bar-counter-taps", "Inn bar counter", "Inn", "furniture-cottage", 10, 128, "Long bar counter with tankards and a beer tap.", 0.5, under=False),
    furn("rug-round-woven", "Round woven rug", "Floor", "furniture-cottage", 11, 64, "Flat round rug; walk over it.", mode="flat"),
    furn("shelf-goods", "Goods shelf", "Shop fittings", "furniture-shop", 0, 80, "Stocked shelving with boxes and tins.", 0.25),
    furn("shelf-potions", "Potion shelf", "Shop fittings", "furniture-shop", 1, 80, "Shelving with glowing potion bottles.", 0.25),
    furn("counter-register", "Service counter", "Shop fittings", "furniture-shop", 2, 96, "Counter with register and bell.", 0.5, under=False),
    furn("case-display", "Display case", "Shop fittings", "furniture-shop", 3, 112, "Glass display counter with pastries and trinkets.", 0.5, under=False),
    furn("cooler-drinks", "Drinks cooler", "Shop fittings", "furniture-shop", 4, 56, "Glass-door cooler of bottles.", 0.28),
    furn("baskets-stack", "Shopping baskets", "Shop fittings", "furniture-shop", 5, 48, "Stack of wire shopping baskets.", 0.6, under=False),
    furn("plant-monstera", "Potted plant", "Decor", "furniture-shop", 6, 48, "Large potted indoor plant.", 0.3),
    furn("clock-wall-round", "Wall clock", "Wall decor", "furniture-shop", 7, 32, "Round wooden wall clock.", mode="wall"),
    furn("stool-swivel", "Swivel stool", "Shop fittings", "furniture-shop", 8, 32, "Cushioned stool on a metal post.", 0.55, under=False),
    furn("boxes-stock", "Stock boxes", "Storage", "furniture-shop", 9, 56, "Stack of cardboard stock boxes.", 0.5, under=False),
    furn("rack-postcards", "Postcard rack", "Shop fittings", "furniture-shop", 10, 40, "Spinning postcard rack.", 0.3),
    furn("mat-door", "Doormat", "Floor", "furniture-shop", 11, 64, "Flat doormat for entrances.", mode="flat"),
    furn("sofa-teal", "Teal sofa", "Living room", "furniture-home", 0, 96, "Three-seat sofa with cushions.", 0.55, under=False),
    furn("armchair-mustard", "Mustard armchair", "Living room", "furniture-home", 1, 48, "Cushioned armchair.", 0.5, under=False),
    furn("table-coffee", "Coffee table", "Living room", "furniture-home", 2, 64, "Low table with mug and book.", 0.6, under=False),
    furn("stand-television", "Television stand", "Living room", "furniture-home", 3, 80, "Television on a low stand.", 0.35),
    furn("counter-kitchen-sink", "Kitchen counter", "Kitchen", "furniture-home", 4, 96, "Counter unit with sink.", 0.45),
    furn("stove-oven", "Stove", "Kitchen", "furniture-home", 5, 56, "Cooker with oven and hobs.", 0.45),
    furn("fridge-green", "Refrigerator", "Kitchen", "furniture-home", 6, 48, "Tall pale-green refrigerator.", 0.3),
    furn("bed-double-blue", "Double bed", "Bedroom", "furniture-home", 7, 80, "Double bed with blue duvet.", 0.5),
    furn("desk-laptop", "Desk and chair", "Study", "furniture-home", 8, 96, "Desk with laptop, lamp and chair.", 0.5),
    furn("bookcase-low", "Low bookcase", "Study", "furniture-home", 9, 72, "Low bookcase with plant and globe.", 0.4),
    furn("lamp-floor", "Floor lamp", "Decor", "furniture-home", 10, 28, "Standing lamp with warm glow.", 0.2),
    furn("dining-set-round", "Round dining set", "Dining", "furniture-home", 11, 96, "Round table with two chairs.", 0.55, under=False),
]

# Doors, windows and facade accessories (reusable wall parts).
def part(id, name, cat, idx, width, purpose, solid=False, mode="wall", door=None):
    return Asset(id, name, cat, "openings", idx, width, purpose, solid=[("base", 0.0, 1.0, 1.0)] if solid else [], placement=mode, door=door)


ENTRY = (0.15, 0.85, 0.85, 1.12)   # a door piece's activation rectangle: its width, in front of the sill


OPENINGS = [
    part("door-plank", "Plank door", "Doors", 0, 44, "Timber-framed plank door with iron straps.", door=ENTRY),
    part("door-arched-double", "Arched double door", "Doors", 1, 64, "Wide arched stone doorway with double doors (inn, hall).", door=ENTRY),
    part("door-iron-bound", "Iron-bound door", "Doors", 2, 52, "Heavy oak door in a stone surround.", door=ENTRY),
    part("door-round-teal", "Round-top door", "Doors", 3, 44, "Small teal cottage door.", door=ENTRY),
    part("window-shuttered", "Shuttered window", "Windows", 4, 44, "Lit window with open shutters and a flower box."),
    part("window-porthole", "Porthole window", "Windows", 5, 36, "Round brass porthole window."),
    part("window-arched-stone", "Arched stone window", "Windows", 6, 36, "Tall arched lead-glass window."),
    part("window-shop-display", "Shop display window", "Windows", 7, 80, "Storefront window with striped valance and goods."),
    part("dormer-slate", "Slate dormer", "Roofs", 8, 52, "Roof dormer with a lit window."),
    part("sign-hanging", "Hanging sign", "Facade accessories", 9, 44, "Blank wooden sign on an iron bracket."),
    part("lantern-wall", "Wall lantern", "Facade accessories", 10, 28, "Iron wall lantern with warm light."),
    part("steps-stone", "Stone steps", "Facade accessories", 11, 64, "Three wide stone steps for entrances.", mode="flat"),
]

# New whole buildings (cut from the building sheet). Door = activation rectangle (fractions).
NEW_BUILDINGS = [
    Asset("timber-cottage", "Timber cottage", "Buildings", "buildings", 0, 224, "Half-timber cottage: the non-demo village home.", kind="stamp",
          solid=[("rect", 0.04, 0.5, 0.40, 0.96), ("rect", 0.60, 0.5, 0.96, 0.96), ("rect", 0.40, 0.5, 0.60, 0.72)],
          under=[("rect", 0.0, 0.0, 1.0, 0.5)], door=(0.43, 0.84, 0.59, 0.99)),
    Asset("stone-inn", "Stone inn", "Buildings", "buildings", 1, 256, "Two-storey stone inn with sign bracket and double doors.", kind="stamp",
          solid=[("rect", 0.1, 0.48, 0.38, 0.94), ("rect", 0.62, 0.48, 0.92, 0.94), ("rect", 0.38, 0.48, 0.62, 0.72)],
          under=[("rect", 0.08, 0.0, 0.96, 0.48)], door=(0.40, 0.82, 0.60, 0.99)),
    Asset("clubhouse", "Clubhouse", "Buildings", "buildings", 2, 224, "Ramshackle painted-plank clubhouse with porch and pennant.", kind="stamp",
          solid=[("rect", 0.08, 0.52, 0.40, 0.84), ("rect", 0.60, 0.52, 0.94, 0.84), ("rect", 0.40, 0.52, 0.60, 0.70)],
          under=[("rect", 0.04, 0.0, 0.96, 0.52)], door=(0.40, 0.82, 0.60, 1.0)),
    Asset("cave-entrance", "Cave entrance", "Buildings", "buildings", 3, 224, "Rocky outcrop with a timber-framed cave mouth.", kind="stamp",
          solid=[("rect", 0.04, 0.5, 0.30, 0.96), ("rect", 0.70, 0.5, 0.96, 0.96), ("rect", 0.30, 0.5, 0.70, 0.66)],
          under=[("rect", 0.04, 0.0, 0.96, 0.5)], door=(0.36, 0.78, 0.62, 0.99)),
    Asset("woodland-shelter", "Woodland shelter", "Buildings", "buildings", 4, 224, "Open lean-to shelter with a fire ring; walk in beneath the roof.", kind="stamp",
          solid=[("rect", 0.04, 0.55, 0.12, 0.94), ("rect", 0.86, 0.55, 0.96, 0.94), ("rect", 0.12, 0.55, 0.86, 0.64)],
          under=[("rect", 0.02, 0.0, 0.98, 0.56)], door=None,
          note="Open front: the shelter's interior is walkable; no door is needed."),
]

ALL_SPRITES = NATURE + FURNITURE + OPENINGS + NEW_BUILDINGS


# Supplied nature art from the archive, used unchanged (Epic 33 combined atlas). These are
# not regenerated: they are the established designs, shipped as their own pack assets.
ARCHIVE_NATURE_ATLAS = "Bitmap/epic-33-combined-atlas.png"
ARCHIVE_NATURE = [
    # id, name, category, rect in the archive atlas, solid depth fraction, canopy under
    Asset("archive-deciduous-tree", "Deciduous tree (supplied)", "Trees", "archive", 0, 96, "Supplied broadleaf tree, 3x3 cells.", kind="stamp"),
    Asset("archive-shrub-a", "Shrub A (supplied)", "Shrubs", "archive", 1, 32, "Supplied small shrub.", kind="prop"),
    Asset("archive-shrub-b", "Shrub B (supplied)", "Shrubs", "archive", 2, 32, "Supplied small shrub, second form.", kind="prop"),
    Asset("archive-flowering-shrub", "Flowering shrub (supplied)", "Shrubs", "archive", 3, 32, "Supplied flowering shrub.", kind="prop"),
    Asset("archive-mossy-rock-large", "Mossy rock, large (supplied)", "Rocks and logs", "archive", 4, 32, "Supplied large mossy rock.", kind="prop"),
    Asset("archive-mossy-rock-small", "Mossy rock, small (supplied)", "Rocks and logs", "archive", 5, 32, "Supplied small mossy rock.", kind="prop"),
    Asset("archive-fern", "Fern (supplied)", "Shrubs", "archive", 6, 32, "Supplied fern clump.", kind="prop"),
    Asset("archive-tree-grate", "Tree in a grate (supplied)", "Trees", "archive", 7, 32, "Supplied street tree in an iron grate.", kind="prop"),
]
ARCHIVE_NATURE_RECTS = [
    [96, 416, 96, 96], [256, 384, 32, 32], [288, 384, 32, 32], [320, 384, 32, 32],
    [480, 384, 32, 32], [0, 416, 32, 32], [32, 416, 32, 32], [288, 192, 32, 32],
]
