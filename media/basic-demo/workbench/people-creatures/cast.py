"""Specs for the six new human roles. Hero and Mum are the supplied art and are not respecified here."""
from people import P, skin_pal, INK
from pixel import Pal

BLUSH = (232, 134, 138)


def person(**kw):
    sp = dict(tw=7, sw=5, blush=True, blushc=BLUSH, freckc=(176, 110, 80), eyes="dots", mouth="smile")
    sp.update(kw)
    return sp


DESTINY = person(
    id="destiny", name="Destiny",
    skin_pal=skin_pal((156, 102, 72)), blushc=(204, 98, 96),
    hair_style="puffs", hair=(50, 34, 40), accent=(236, 90, 160),
    top_style="jacket", top_pal=P((238, 124, 72), line=(110, 46, 36)), inner_pal=P((250, 244, 232), line=(150, 120, 110)),
    trim_pal=P((168, 70, 52), line=(90, 36, 30)),
    bottom_pal=P((70, 100, 150), line=(30, 44, 80)), shoe_pal=P((246, 242, 238), line=(110, 100, 120), shade=(200, 196, 204)),
    brow=(40, 26, 30), mouth="grin",
)

PIP = person(
    id="pip", name="Pip",
    skin_pal=skin_pal((246, 214, 182)), blushc=(236, 140, 130), freckc=(196, 120, 80),
    freckles=[(9, 20), (10, 19), (21, 19), (22, 20)], freckles_side=[(11, 19), (12, 20)],
    hair_style="messy", hair=(224, 128, 56),
    top_style="vest", top_pal=P((240, 160, 48), line=(120, 70, 20)), inner_pal=P((250, 246, 236), line=(150, 130, 110)),
    sleeve_pal=P((250, 246, 236), line=(150, 130, 110)),
    scarf=True, scarf_pal=P((52, 168, 156), line=(20, 80, 84)),
    bottom_pal=P((190, 160, 110), line=(100, 78, 50)), shoe_pal=P((120, 76, 48), line=(60, 36, 24)),
    extras=("satchel",), bag_pal=P((132, 84, 52), line=(66, 40, 28)),
    mouth="grin", brow=(176, 90, 44),
)

DARREN = person(
    id="darren", name="Darren",
    tw=8, sw=6,
    skin_pal=skin_pal((226, 174, 134)), blushc=(220, 130, 120),
    hair_style="slick", hair=(238, 208, 108),
    eyes="shades", mouth="smirk", blush=False,
    top_style="letterman", top_pal=P((176, 40, 54), line=(80, 16, 28)), inner_pal=P((246, 242, 236), line=(150, 130, 130)),
    sleeve_pal=P((246, 242, 236), line=(150, 130, 130)), trim_pal=P((250, 244, 236), line=(150, 130, 130)),
    letter_pal=P((250, 244, 236), line=(150, 130, 130)), letter_ink=(176, 40, 54),
    bottom_pal=P((44, 44, 62), line=(16, 16, 28)), shoe_pal=P((246, 246, 250), line=(100, 100, 130), shade=(196, 196, 214)),
)

SHOPKEEPER = person(
    id="townsperson-shopkeeper", name="Shopkeeper",
    tw=8, sw=6, belly=True,
    skin_pal=skin_pal((218, 172, 140)),
    hair_style="bald", hair=(208, 208, 216), brow=(150, 150, 160),
    eyes="glasses", mouth="smile",
    extras=("moustache",), stache=(196, 196, 206),
    top_style="apron", top_pal=P((150, 98, 62), line=(70, 44, 28)), detail_pal=P((236, 230, 206), line=(130, 118, 96)),
    bottom_pal=P((88, 70, 64), line=(40, 30, 30)), shoe_pal=P((74, 52, 44), line=(34, 24, 22)),
)

VILLAGER = person(
    id="townsperson-villager", name="Villager",
    tw=6, sw=4,
    skin_pal=skin_pal((234, 192, 158)),
    hair_style="bob", hair=(128, 76, 48), accent=(255, 236, 130),
    dress="skirt", top_style="dress", top_pal=P((72, 148, 100), line=(28, 70, 52)), detail_pal=P((246, 242, 226), line=(140, 130, 110)),
    dress_pal=P((72, 148, 100), line=(28, 70, 52)),
    sleeve_pal=P((246, 242, 226), line=(140, 130, 110)),
    bottom_pal=P((120, 80, 56), line=(60, 36, 26)), shoe_pal=P((116, 74, 50), line=(56, 34, 24)),
    brow=(96, 56, 36),
)

COURIER = person(
    id="townsperson-courier", name="Courier",
    tw=7, sw=5,
    skin_pal=skin_pal((188, 138, 98)), blushc=(196, 110, 96),
    hair_style="cap", hair=(46, 34, 28), cap=(58, 84, 156),
    top_style="hoodie", top_pal=P((82, 166, 204), line=(30, 76, 104)), detail_pal=P((54, 130, 170), line=(24, 64, 90)),
    sleeve_pal=P((82, 166, 204), line=(30, 76, 104)),
    bottom_pal=P((74, 80, 96), line=(34, 36, 50)), shoe_pal=P((236, 232, 226), line=(100, 96, 120), shade=(190, 186, 200)),
    socks=True, socks_pal=P((236, 232, 226), line=(100, 96, 120)),
    backpack=True, backpack_pal=P((178, 74, 58), line=(88, 32, 28)),
    mouth="grin",
)

CAST = [DESTINY, PIP, DARREN, SHOPKEEPER, VILLAGER, COURIER]
