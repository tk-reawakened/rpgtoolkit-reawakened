"""Replay the Hero, Mum, Darren, Villager and creature battle action cels from retained inputs and prove each one.

Run from the repository root:
    python3 media/basic-demo/workbench/people-creatures/verify-action-replay.py            # check (CI)
    python3 media/basic-demo/workbench/people-creatures/verify-action-replay.py --write    # refresh the receipt

Nothing in the archive is written. Each row is recomputed in memory (or in a temp folder, for the
`derive-frames.py` runs) from the inputs this repository keeps, and the decoded RGBA pixels are compared with the
shipped cel. A row is one of:

  reproduced   the retained inputs plus the recipe below give exactly the shipped pixels;
  composed     a battle atlas is the exact composition of its shipped cels at the rects in its frame map;
  not-reproduced   no retained input reproduces the shipped pixels, so no derivation is claimed. The receipt says why.

`parameterSource` says where a recipe's numbers come from: "recorded" means a committed record names them;
"recovered" means they were found by searching for the values that reproduce the shipped cel from the retained
source, because no log of them survives. A recovered recipe still reproduces the exact pixels from the exact
source; it does not prove those were the original numbers.

Pixels are compared, not PNG bytes: the encoded bytes depend on the zlib in the machine's Pillow. The receipt records
each shipped file's SHA-256 (the manifest's) and a SHA-256 of its decoded pixels.

This proves where the shipped pixels came from. It records no rights position and changes none. The owner has
confirmed that the supplied Hero and Mum art was made by them and their AI tooling and that CC0 is fine; what the
repository still lacks for it is the provider, account and lineage detail listed in provenance/supplied-hero-mum.md.
"""
import hashlib
import json
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageOps

HERE = Path(__file__).resolve().parent
ARCHIVE = HERE.parents[1]
ROOT = ARCHIVE.parents[1]
PROOF = HERE / "proof"
RECEIPT = PROOF / "action-replay-receipt.json"
MANIFEST = ARCHIVE / "manifests" / "people-creatures.json"
sys.path.insert(0, str(HERE))

STANCES = (("rest", 2), ("fight", 3), ("defend", 2), ("special", 3), ("die", 3))
CREATURES = ("slime", "bat", "beetle", "wolf", "wisp", "golem")

# Darren's crops and body heights come from the committed candidate-darren/darren-<stance>-64x64.json records.
DARREN_BATTLE = {
    "rest": ("99,0,312,724", 60),
    "fight": ("400,0,793,724", 60),
    "defend": ("875,0,1167,724", 60),
    "special": ("1243,0,1683,724", 60),
    "die": ("1718,0,2140,724", 22),
}
# The Villager candidate has no per-cel record. These crops and body heights were found by searching for the values
# that make derive-frames.py reproduce the committed candidate cels from candidate-villager/source-battle.png.
VILLAGER_BATTLE = {
    "rest": ("123,0,338,724", 44),
    "fight": ("480,0,764,724", 44),
    "defend": ("845,0,1150,724", 44),
    "die": ("1664,0,2110,724", 24),
}
# Hero fight: a plain RGBA Lanczos resize of the selected attack4 phase to these sizes, alpha cut at 128, centred, bottom
# on row 62. The sizes were recovered from the shipped cels; the phase PNGs are the retained inputs.
HERO_FIGHT = {1: (1, (43, 50)), 2: (3, (55, 48)), 3: (4, (43, 51))}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def rel(path):
    return Path(path).resolve().relative_to(ROOT).as_posix()


def file_ref(path):
    return {"path": rel(path), "sha256": sha(Path(path).read_bytes())}


def rgba(path):
    return Image.open(path).convert("RGBA")


def pixel_sha(image):
    image = image.convert("RGBA")
    return sha(f"{image.width}x{image.height}".encode() + image.tobytes())


def derive_frames(source, crop, body_height, work):
    """Run the committed derive-frames.py exactly as its provenance records describe."""
    out = work / "cel.png"
    subprocess.run([sys.executable, str(HERE / "derive-frames.py"), str(source), "--out", str(out), "--cell", "64x64",
                    "--crop", crop, "--tolerance", "40", "--body-height", str(body_height)],
                   check=True, capture_output=True)
    return rgba(out)


def cut_alpha(image):
    image.putalpha(image.getchannel("A").point(lambda v: 255 if v >= 128 else 0))
    return image


def villager_special(source):
    """The lines of integrate-villager-special.py that turn the approved special sample into the archive cel."""
    raw = rgba(source)
    px = raw.load()
    for y in range(raw.height):
        for x in range(raw.width):
            r, g, b, a = px[x, y]
            if a and min(r, b) - g > 140:
                px[x, y] = (0, 0, 0, 0)
    fig = raw.crop(raw.getchannel("A").getbbox())
    scale = 44 / fig.height
    fig = cut_alpha(fig.resize((max(1, round(fig.width * scale)), 44), Image.LANCZOS))
    out = Image.new("RGBA", (64, 64))
    out.alpha_composite(fig, ((64 - fig.width) // 2, 63 - fig.height))
    return out


def main():
    write = "--write" in sys.argv[1:]
    manifest = {f["path"]: f for f in json.loads(MANIFEST.read_text(encoding="utf-8"))["files"]}
    rows = []
    failures = []

    def add(path, family, stance, status, recipe, inputs=None, params=None, expect=None, reason=None):
        """Record one shipped file. `expect` is the replayed image; it must equal the shipped pixels."""
        shipped = ARCHIVE / path
        entry = {"path": path, "family": family, "stance": stance, "status": status, "manifestSource": manifest[path]["source"],
                 "fileSha256": sha(shipped.read_bytes()), "pixelSha256": pixel_sha(rgba(shipped)), "recipe": recipe}
        if entry["fileSha256"] != manifest[path]["sha256"]:
            failures.append(f"{path}: the manifest's SHA-256 does not match the file")
        if expect is not None and pixel_sha(expect) != entry["pixelSha256"]:
            failures.append(f"{path}: recipe {recipe} does not reproduce the shipped pixels")
        if inputs:
            entry["inputs"] = inputs
        if params:
            entry["parameters"] = params
        if reason:
            entry["reason"] = reason
        rows.append(entry)

    def battle_path(ident, stance, index):
        return f"Bitmap/battle/{ident}/{stance}-0{index}.png"

    # ---- procedural creatures: the drawing code alone, no image input --------------------------------------------
    import creatures
    code = [file_ref(HERE / name) for name in ("creatures.py", "rig.py", "pixel.py")]
    for name in CREATURES:
        k = creatures.BATTLE_K[name]
        for stance, count in STANCES:
            for i in range(count):
                cel = creatures.draw(name, "east", 0, k, (64, 64), stance, i)
                add(battle_path(name, stance, i + 1), name, stance, "reproduced", "creature-drawing-code", code,
                    {"parameterSource": "recorded", "call": f"creatures.draw('{name}', 'east', 0, {k}, (64, 64), '{stance}', {i})"}, cel)

    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)

        # ---- Darren: derive-frames.py over the retained battle sheet, mirrored (party) or kept (boss) -------------
        darren_source = PROOF / "candidate-darren" / "source-battle.png"
        for stance, (crop, height) in DARREN_BATTLE.items():
            cel = derive_frames(darren_source, crop, height, work)
            candidate = PROOF / "candidate-darren" / f"darren-{stance}-64x64.png"
            if pixel_sha(cel) != pixel_sha(rgba(candidate)):
                failures.append(f"{rel(candidate)}: derive-frames.py does not reproduce the committed candidate cel")
            inputs = [file_ref(darren_source), file_ref(HERE / "derive-frames.py"), file_ref(candidate)]
            params = {"parameterSource": "recorded", "record": f"proof/candidate-darren/darren-{stance}-64x64.json",
                      "deriveFrames": f"--crop {crop} --tolerance 40 --body-height {height} --cell 64x64"}
            for i in (1, 2, 3):
                add(battle_path("darren", stance, i), "darren", stance, "reproduced", "derive-frames+mirror", inputs,
                    {**params, "after": "horizontal mirror (party faces west)"}, ImageOps.mirror(cel))
                add(battle_path("darren-enemy", stance, i), "darren-enemy", stance, "reproduced", "derive-frames", inputs,
                    {**params, "after": "none (boss faces east)"}, cel)

        # ---- Villager: the same tool over its own sheet; the special from the approved sample ------------------------
        villager_source = PROOF / "candidate-villager" / "source-battle.png"
        for stance, (crop, height) in VILLAGER_BATTLE.items():
            cel = derive_frames(villager_source, crop, height, work)
            candidate = PROOF / "candidate-villager" / f"villager-battle-{stance}-64x64.png"
            if pixel_sha(cel) != pixel_sha(rgba(candidate)):
                failures.append(f"{rel(candidate)}: derive-frames.py does not reproduce the committed candidate cel")
            inputs = [file_ref(villager_source), file_ref(HERE / "derive-frames.py"), file_ref(candidate)]
            params = {"parameterSource": "recovered", "deriveFrames": f"--crop {crop} --tolerance 40 --body-height {height} --cell 64x64",
                      "note": "crop and body height found by search against the committed candidate cel; no log of them survives"}
            for i in (1, 2, 3):
                add(battle_path("townsperson-villager", stance, i), "townsperson-villager", stance, "reproduced", "derive-frames", inputs, params, cel)
    sample = PROOF / "reference" / "battle-sample-villager" / "special-source-v2.png"
    special = villager_special(sample)
    for i in (1, 2, 3):
        add(battle_path("townsperson-villager", "special", i), "townsperson-villager", "special", "reproduced",
            "villager-special-sample", [file_ref(sample), file_ref(HERE / "integrate-villager-special.py")],
            {"parameterSource": "recorded", "record": "integrate-villager-special.py",
             "steps": "key out magenta, crop to bounds, Lanczos to 44 px tall, alpha cut at 128, centred, bottom on row 62"}, special)

    # ---- Hero and Mum -------------------------------------------------------------------------------------------------
    import battle
    import fighters
    humans = {h["id"]: h for h in fighters.humans()}
    for ident in ("hero", "mum"):
        poses = battle.humans_poses(humans[ident]["cell"], humans[ident])
        supplied = ARCHIVE / "Bitmap" / "characters" / ident / "west-01.png"
        for i in (1, 2):
            add(battle_path(ident, "rest", i), ident, "rest", "reproduced", "supplied-standing-frame+battle.py",
                [file_ref(supplied), file_ref(HERE / "battle.py"), file_ref(HERE / "fighters.py")],
                {"parameterSource": "recorded", "call": f"battle.humans_poses(<{ident} west-01>, humans['{ident}'])['rest'][{i - 1}]",
                 "note": "the input is the owner's supplied Hero/Mum art; provider, account and lineage detail is still missing from provenance/supplied-hero-mum.md"}, poses["rest"][i - 1])
    for index, (phase, size) in HERO_FIGHT.items():
        phase_path = PROOF / "candidate-hero-attack4" / f"phase-{phase}.png"
        phase_img = rgba(phase_path)
        fig = cut_alpha(phase_img.crop(phase_img.getchannel("A").getbbox()).resize(size, Image.LANCZOS))
        cel = Image.new("RGBA", (64, 64))
        cel.alpha_composite(fig, ((64 - size[0]) // 2, 63 - size[1]))
        add(battle_path("hero", "fight", index), "hero", "fight", "reproduced", "attack4-phase-resize", [file_ref(phase_path)],
            {"parameterSource": "recovered", "steps": f"crop to bounds, RGBA Lanczos resize to {size[0]}x{size[1]}, alpha cut at 128, centred, bottom on row 62",
             "note": "the sizes were found by search against the shipped cel; no log of them survives"}, cel)
    sequence = {ident: PROOF / "candidate-selected-battle" / ident / "sequence-source.png" for ident in ("hero", "mum")}
    reasons = {
        "hero": "The shipped cel was cut from the generated sequence sheet by an unrecorded step (magenta and purple-fringe removal, per-figure crop, fit). "
                "The recorded parameters (derive-frames.py --grid 3x3 --tolerance 40 --body-height 55 --cell 64x64, then fit to 60x60) were run against the retained sheet "
                "and leave about 850 to 1300 pixels different per cel, and no retained cel is byte-equal to it. Not claimed as derived.",
        "mum": "The manifest records these as retouched from the supplied Mum identity. No retouched input, script or intermediate cel is retained, the recorded "
               "sheet derivation (derive-frames.py --grid 3x4 ...) does not reproduce them, and no retained cel is byte-equal to them. Not claimed as derived.",
    }
    for ident in ("hero", "mum"):
        for stance, count in STANCES:
            if stance == "rest" or (ident == "hero" and stance == "fight"):
                continue
            for i in range(count):
                add(battle_path(ident, stance, i + 1), ident, stance, "not-reproduced", "none", [file_ref(sequence[ident])], None, None, reasons[ident])

    # ---- atlases: exact composition of the shipped cels ---------------------------------------------------------------
    for ident in ("hero", "mum", "darren", "darren-enemy", "townsperson-villager", *CREATURES):
        frame_map = json.loads((HERE / "atlases" / f"{ident}-battle.json").read_text(encoding="utf-8"))
        atlas = Image.new("RGBA", tuple(frame_map["size"]), (0, 0, 0, 0))
        for entry in frame_map["frames"].values():
            x, y = entry["rect"][:2]
            atlas.alpha_composite(rgba(ARCHIVE / "Bitmap" / entry["image"]), (x, y))
        add(f"Bitmap/battle/{ident}/atlas.png", ident, "atlas", "composed", "compose-shipped-cels",
            [file_ref(HERE / "atlases" / f"{ident}-battle.json")], {"parameterSource": "recorded", "map": f"atlases/{ident}-battle.json"}, atlas)

    rows.sort(key=lambda r: r["path"])
    counts = {}
    for r in rows:
        counts[r["status"]] = counts.get(r["status"], 0) + 1
    receipt = {"schema": "tkr-people-creatures-action-replay/1",
               "scope": "Hero, Mum, Darren, Darren (boss), Villager and the six creatures: every file under media/basic-demo/Bitmap/battle/<id>/ for those ids",
               "pixelsCompared": True, "summary": counts, "rows": rows}
    text = json.dumps(receipt, indent=2) + "\n"
    if write:
        if failures:
            print("\n".join(failures), file=sys.stderr)
            sys.exit(1)
        RECEIPT.write_text(text, encoding="utf-8")
        print("wrote", rel(RECEIPT), counts)
        return
    if not RECEIPT.is_file():
        failures.append(f"{rel(RECEIPT)} is missing; run with --write")
    elif RECEIPT.read_text(encoding="utf-8") != text:
        failures.append(f"{rel(RECEIPT)} is stale; run with --write and review the diff")
    if failures:
        print("\n".join(failures), file=sys.stderr)
        sys.exit(1)
    print("action replay verified", counts)


if __name__ == "__main__":
    main()
