"""Write the family manifest and the package notice from the files on disk.

Usage: python3 build_manifest.py     (after build.py and the two node writers)

Every byte count and hash comes from the committed files. Nothing here claims rights: each source says
whether its provenance record is complete, and the two supplied-art sources say it is not.
"""
import hashlib
import json
from pathlib import Path

ARCHIVE = Path(__file__).resolve().parents[2]
OUT = ARCHIVE / "manifests" / "people-creatures.json"
NOTICE = ARCHIVE / "Notices" / "people-creatures.md"

HUMANS = [
    # id, display name, role, existing art, notes. `design` records what the supplied reference establishes.
    ("hero", "Hero", "party-lead", True, "The supplied chibi lead. This art is preserved exactly as supplied and is the authority for the character's appearance. The Demo names this role Rowan; the name is editable game content."),
    ("mum", "Mum", "supporting-warrior", True, "The supplied chibi parent. Preserved exactly as supplied and authoritative for the character's appearance."),
    ("destiny", "Destiny", "contact", False, "The friend who sends the main objective. The story establishes the name and role only; this art is a PROVISIONAL library archetype, not a depiction of the character, and no appearance is asserted."),
    ("pip", "Pip", "party-support", False, "The upbeat rival-school companion with healing and support poses. The story establishes the role and they/them dialogue only; this art is a PROVISIONAL archetype, not a depiction, and no appearance is asserted."),
    ("darren", "Darren", "rival-opponent", False, "The rival-school boss (the `darren-enemy` set is the same art mirrored). The story establishes the role only; this art is a PROVISIONAL archetype and no appearance is asserted."),
    ("townsperson-shopkeeper", "Shopkeeper", "townsperson", False, "A generic shop or inn keeper with a broom. A library archetype with no established identity."),
    ("townsperson-villager", "Villager", "townsperson", False, "A generic villager in a green dress. A library archetype with no established identity."),
    ("townsperson-courier", "Courier", "townsperson", False, "A generic courier with a backpack and a parcel. A library archetype with no established identity."),
]
CREATURES = [
    ("slime", "Slime", "Hops. Squashes when it lands and melts when it falls."),
    ("bat", "Bat", "Hangs a short way above the ground; wings flap in four steps."),
    ("beetle", "Beetle", "A spotted woodland beetle with six legs and a charge attack."),
    ("wolf", "Wolf", "A grey-blue quadruped with a bite attack and a howl for its special."),
    ("wisp", "Wisp", "A floating flame spirit that flickers, flares and breaks into sparks."),
    ("golem", "Small golem", "A mossy stone figure that collapses into rubble."),
]
STANCES = ["rest", "fight", "defend", "special", "die"]
# The selected cast's starter special moves. write-special-moves.mjs writes both the `.spc` file and the
# character's first special slot; keep this map in step with MOVES there.
SPECIAL_MOVES = {
    "pip": ("pip-tonic-toss.spc", "Tonic Toss"),
    "destiny": ("destiny-signal-burst.spc", "Signal Burst"),
    "townsperson-shopkeeper": ("shopkeeper-coin-toss.spc", "Coin Toss"),
    "townsperson-courier": ("courier-parcel-drop.spc", "Parcel Drop"),
}
DIRS = ["south", "west", "east", "north"]

LICENCES = [
    {"id": "cc0-project", "spdx": "CC0-1.0",
     "statement": "Dedicated to the public domain under CC0 1.0 by the project, to the extent it holds rights, as stated in media/basic-demo/README.md. No third-party image or audio went into these files."},
    {"id": "ai-generated-output", "spdx": None,
     "statement": "OpenAI Terms of Use output ownership, https://openai.com/policies/terms-of-use/. No CC0 dedication, clearance or third-party rights are claimed for the generated source sheets or derived cells."},
    {"id": "supplied-art-unrecorded", "spdx": None,
     "statement": "The supplied Hero and Mum sheets are covered by the repository's CC0 statement only to the extent the project holds rights. Which tools produced them was not recorded, so release rights are NOT established. This is a gap to close, not a clearance."},
]
SOURCES = [
    {"id": "procedural-people", "method": "procedural",
     "tool": "Python 3 and Pillow, driven by the drawing code in workbench/people-creatures/ (people.py, cast.py, pixel.py). The code was written with Claude Code (Anthropic).",
     "terms": "Pillow: MIT-CMU (HPND). Output ownership under Anthropic's Commercial Terms, https://www.anthropic.com/legal/commercial-terms",
     "inputs": [],
     "modifications": "Drawn from shape primitives and fixed palettes in code. No reference image, photograph, model image output or existing character art was an input.",
     "licence": "cc0-project", "provenanceComplete": True},
    {"id": "procedural-creatures", "method": "procedural",
     "tool": "Python 3 and Pillow, driven by the drawing code in workbench/people-creatures/ (creatures.py, rig.py, pixel.py). The code was written with Claude Code (Anthropic).",
     "terms": "Pillow: MIT-CMU (HPND). Output ownership under Anthropic's Commercial Terms, https://www.anthropic.com/legal/commercial-terms",
     "inputs": [],
     "modifications": "Six original designs drawn from shape primitives and fixed palettes. No reference image or existing creature art was an input; the designs are generic fantasy staples, not copies of any franchise's monsters.",
     "licence": "cc0-project", "provenanceComplete": True},
    {"id": "procedural-battle-poses-new-people", "method": "procedural",
     "tool": "Python 3 and Pillow (battle.py, fighters.py). Code written with Claude Code (Anthropic).",
     "terms": "As procedural-people.",
     "inputs": ["Bitmap/characters/<id>/west-01.png of each new person (itself procedural)"],
     "modifications": "Whole-pixel shifts, row removal for crouching, a stepped lean, a 90 degree turn for the fall, and drawn arms, weapons and effects.",
     "licence": "cc0-project", "provenanceComplete": True},
    {"id": "reviewed-villager-candidate", "method": "imported",
     "tool": "Reviewed candidate art already in the family workbench.",
     "terms": "Repository code/content licence; no new generation.",
     "inputs": ["workbench/people-creatures/proof/candidate-villager/villager-walk-east-a-32x64.png", "workbench/people-creatures/proof/candidate-villager/villager-battle-rest-64x64.png"],
     "modifications": "Reviewed bob/apron/produce-basket identity copied into the archive; east uses the reviewed A/C/B/D order, west is the exact mirror, all side feet planted on row 62. Battle rest/fight/defend/die use the reviewed cels.",
     "licence": "cc0-project", "provenanceComplete": True},
    {"id": "generated-villager-special", "method": "ai-assisted",
     "tool": "OpenAI image generation through the Codex CLI (gpt-6.1-terra), derived in the proposal workbench.",
     "terms": "OpenAI Terms of Use, Ownership of content https://openai.com/policies/terms-of-use/",
     "inputs": ["workbench/people-creatures/proof/candidate-villager/villager-west-32x64.png"],
     "modifications": "Additional exact-identity special pose with olive hair tie, broad apron and produce basket, native 44 px height, replacing only our defective derived special cel while preserving the reviewed identity.",
     "licence": "cc0-project", "provenanceComplete": True},
    {"id": "reviewed-darren-candidate", "method": "imported",
     "tool": "Reviewed candidate art already in the family workbench.",
     "terms": "Repository code/content licence; no new generation.",
     "inputs": ["workbench/people-creatures/proof/candidate-darren/darren-walk-east-a-32x64.png", "workbench/people-creatures/proof/candidate-darren/darren-fight-64x64.png"],
     "modifications": "Copied into the starter archive; party battle cells are mirrored to face left, boss cells keep the reviewed source facing right. East and west world cels use the reviewed A/C/B/D order; north/south additional cels are attributed to generated-darren-ns-walk.",
     "licence": "cc0-project", "provenanceComplete": True},
    {"id": "generated-darren-ns-walk", "method": "ai-assisted",
     "tool": "OpenAI image generation through the Codex CLI (gpt-6.1-terra), derived in the proposal workbench.",
     "terms": "OpenAI Terms of Use, Ownership of content https://openai.com/policies/terms-of-use/",
     "inputs": ["workbench/people-creatures/proof/candidate-darren/darren-front-32x64.png", "workbench/people-creatures/proof/candidate-darren/darren-north-32x64.png", "workbench/people-creatures/proof/candidate-darren/darren-west-32x64.png"],
     "modifications": "Additional exact-identity north/south walk cels generated from the reviewed burgundy cape candidate; keyed, equal-cell cropped, shared-scale placed on row 62. East/west remain the reviewed candidate set. Prompt, source and frame digests are in proof/reference/darren-ns/.",
     "licence": "cc0-project", "provenanceComplete": True},
    {"id": "reviewed-wolf-pack", "method": "imported",
     "tool": "Reviewed six-role pack already in content/library/people-creatures.",
     "terms": "Repository code/content licence; no new generation.",
     "inputs": ["Bitmap/creatures/wolf/south-01.png"],
     "modifications": "The reviewed quadruped world PNGs replace the old archive wolf world cels; archive wolf animation clips remain byte-identical to the approved set.",
     "licence": "cc0-project", "provenanceComplete": True},
    {"id": "supplied-hero-mum", "method": "imported", "tool": None, "terms": None,
     "inputs": ["reference/hero-chibi-walk-corrected.png", "reference/mum-chibi-walk-corrected.png",
                "reference/hero-chibi-reference.png", "reference/mum-chibi-study.png"],
     "modifications": "Sliced into 32x64 cells by workbench/character-walk/build-frames.py; the last north-facing frame of each is moved 2 px right and 4 px down, and Hero's west row is mirrored from the east row because supplied west-03/04 had the body facing east. Not otherwise changed by this family.",
     "licence": "supplied-art-unrecorded", "provenanceComplete": False,
     "gap": "Jensen supplied the sheets. The README records that OpenAI image generation produced the Mum study from supplied references, but the generation details of the corrected walk sheets are not recorded.",
     "record": "workbench/people-creatures/provenance/supplied-hero-mum.json"},
    {"id": "derived-hero-mum-battle", "method": "procedural",
     "tool": "Python 3 and Pillow (battle.py, fighters.py). Code written with Claude Code (Anthropic).",
     "terms": "As procedural-people.",
     "inputs": ["Bitmap/characters/hero/west-01.png", "Bitmap/characters/mum/west-01.png"],
     "modifications": "Shifts, row removal, a stepped lean and a 90 degree turn of the supplied standing frame, plus drawn arms, a foil and effects. The supplied frames are not edited; they are reused as the base of every pose.",
     "licence": "supplied-art-unrecorded", "provenanceComplete": False,
     "gap": "Inherits the supplied Hero and Mum art, so it cannot be cleared before that art is.",
     "record": "workbench/people-creatures/provenance/supplied-hero-mum.json"},
    {"id": "selected-world-art", "method": "ai-assisted",
     "tool": "OpenAI image generation through the Codex CLI (gpt-6.1-terra), derived in the proposal workbench.",
     "terms": "OpenAI Terms of Use, Ownership of content https://openai.com/policies/terms-of-use/",
     "inputs": ["workbench/people-creatures/proof/candidate-pip/walk-source.png",
                "workbench/people-creatures/proof/candidate-pip/pip-front-v2-32x64.png",
                "workbench/people-creatures/proof/candidate-pip/pip-walk-a-32x64.png",
                "workbench/people-creatures/proof/candidate-destiny/destiny-walk-a-32x64.png",
                "workbench/people-creatures/proof/candidate-destiny/destiny-east-32x64.png",
                "workbench/people-creatures/proof/candidate-destiny/destiny-west-32x64.png",
                "workbench/people-creatures/proof/candidate-destiny/destiny-front-32x64.png",
                "workbench/people-creatures/proof/candidate-destiny/destiny-north-32x64.png",
                "workbench/people-creatures/proof/candidate-shopkeeper/walk-source.png",
                "workbench/people-creatures/proof/candidate-courier/courier-front-32x64.png",
                "workbench/people-creatures/proof/candidate-courier/courier-east-32x64.png",
                "workbench/people-creatures/proof/candidate-courier/courier-west-32x64.png",
                "workbench/people-creatures/proof/candidate-courier/courier-walk-east-a-32x64.png",
                "workbench/people-creatures/proof/candidate-courier/courier-north-32x64.png",
                "workbench/people-creatures/proof/candidate-courier/courier-walk-north-a-32x64.png",
                "workbench/people-creatures/proof/candidate-courier/courier-walk-west-a-32x64.png"],
     "modifications": "Selected candidate world cels and selected-input missing-walk additions (Pip east/west/north and Shopkeeper four directions) copied into the archive; independent east/west/north art is retained where supplied, every direction keeps four frames on row 62. Standing idles for Pip south, Destiny south/east/west/north and Courier south/east/west/north come from the selected independent standing poses; Courier south uses the selected standing front cel; its west walk is the retained selected candidate west profile, not a new flip authored here. Shopkeeper's independently drawn east and west rows were swapped so filenames match facing. No reference-derived rejected sprites are active.",
     "licence": "ai-generated-output", "provenanceComplete": False,
     "gap": "OpenAI output ownership does not establish CC0 dedication or third-party clearance; visual/source review remains the authority."},
    {"id": "selected-battle-actions", "method": "ai-assisted",
     "tool": "OpenAI image generation through the Codex CLI (gpt-6.1-terra), then workbench derivation to 64x64 cells.",
     "terms": "OpenAI Terms of Use, Ownership of content https://openai.com/policies/terms-of-use/",
     "inputs": ["workbench/people-creatures/proof/candidate-selected-battle/pip/sequence-source.png",
                "workbench/people-creatures/proof/candidate-selected-battle/destiny/sequence-source.png",
                "workbench/people-creatures/proof/candidate-selected-battle/destiny/source.png",
                "workbench/people-creatures/proof/candidate-selected-battle/destiny/special-source.png",
                "workbench/people-creatures/proof/candidate-selected-battle/shopkeeper/sequence-source.png",
                "workbench/people-creatures/proof/candidate-selected-battle/shopkeeper/source.png",
                "workbench/people-creatures/proof/candidate-selected-battle/courier/sequence-source.png",
                "content/library/people-creatures/files/Bitmap/battle/townsperson-courier/rest-01.png"],
     "modifications": "Two/three-frame fight, defend, special and die sequences for the selected Pip, Destiny, Shopkeeper and Courier; per-pose crops, magenta keying, row-62 planting, bounded margins. Selected rest cells are included. Courier fight/defend/special are uniformly rescaled from the retained action-source cels to match its 44px selected rest; the full reviewed fall cels are restored rather than forced to 33px. Rest matte and source lineage are in rest-provenance.json and world-provenance.json.",
     "licence": "ai-generated-output", "provenanceComplete": False,
     "gap": "OpenAI output ownership does not by itself establish CC0 dedication or third-party clearance; the source review is recorded in candidate-selected-battle/README.md."},
    {"id": "selected-mum-battle", "method": "ai-assisted",
     "tool": "OpenAI image generation through the Codex CLI (gpt-6.1-terra), then workbench derivation.",
     "terms": "OpenAI Terms of Use, Ownership of content https://openai.com/policies/terms-of-use/",
     "inputs": ["Bitmap/characters/mum/atlas.png", "workbench/people-creatures/proof/candidate-selected-battle/mum/sequence-source.png"],
     "modifications": "Fight, defend, special and die sequences retouched from the supplied Mum identity: slim profile, tight updo, two blue horns. Rest cell is not replaced.",
     "licence": "supplied-art-unrecorded", "provenanceComplete": False,
     "gap": "Inherits the supplied Mum art; its release rights remain unresolved."},
    {"id": "selected-hero-battle", "method": "ai-assisted",
     "tool": "OpenAI image generation through the Codex CLI (gpt-6.1-terra) plus the selected attack4 phases, derived in the workbench.",
     "terms": "OpenAI Terms of Use, Ownership of content https://openai.com/policies/terms-of-use/",
     "inputs": ["Bitmap/characters/hero/atlas.png",
                "workbench/people-creatures/proof/candidate-hero-attack4/phase-1.png",
                "workbench/people-creatures/proof/candidate-hero-attack4/phase-3.png",
                "workbench/people-creatures/proof/candidate-hero-attack4/phase-4.png",
                "workbench/people-creatures/proof/candidate-selected-battle/hero/sequence-source.png"],
     "modifications": "Fight uses selected attack4 phases 1, 3 and 4 (wind-up/contact/recovery) with the foil; defend/special/die use reviewed sequence frames. Rest cell is not replaced.",
     "licence": "supplied-art-unrecorded", "provenanceComplete": False,
     "gap": "Inherits the supplied Hero art; its release rights remain unresolved."},
    {"id": "reviewed-courier-battle", "method": "imported",
     "tool": "Selected Courier battle set already in content/library/people-creatures.",
     "terms": "Repository code/content licence; no new generation.",
     "inputs": ["content/library/people-creatures/files/Bitmap/battle/townsperson-courier/rest-01.png",
                "content/library/people-creatures/files/Bitmap/battle/townsperson-courier/rest-02.png"],
     "modifications": "Selected mustard/parcel rest frames copied into the archive; action frames come from the selected Courier sequence source.",
     "licence": "cc0-project", "provenanceComplete": True},
    {"id": "procedural-special-moves", "method": "procedural",
     "tool": "Node script write-special-moves.mjs, using the repository's own special-move and character writers.",
     "terms": "Repository code licence.",
     "inputs": ["Chrs/people/pip.tem", "Chrs/people/destiny.tem", "Chrs/people/townsperson-shopkeeper.tem", "Chrs/people/townsperson-courier.tem"],
     "modifications": "Data only: one .spc per selected role and that role's first editor-visible special slot (index 1); the name describes the shipped special stance. No art is written or changed.",
     "licence": "cc0-project", "provenanceComplete": True},
    {"id": "clip-and-actor-writers", "method": "procedural",
     "tool": "Node scripts write-animations.mjs and write-actors.mjs, using the repository's own animation, character and enemy writers.",
     "terms": "Repository code licence.",
     "inputs": ["workbench/people-creatures/clips.json", "the frames named in each clip"],
     "modifications": "Binary .anm clips, .tem characters and .ene enemies written from data; no art.",
     "licence": "cc0-project", "provenanceComplete": True},
]


def digest(path):
    data = path.read_bytes()
    return len(data), hashlib.sha256(data).hexdigest()


def files_of(globs):
    out = []
    for g in globs:
        out += sorted(ARCHIVE.glob(g))
    return [p for p in out if p.is_file()]


def entry(path, purpose, source):
    n, h = digest(path)
    return {"path": path.relative_to(ARCHIVE).as_posix(), "bytes": n, "sha256": h, "purpose": purpose, "source": source}


def main():
    files = []
    assets = []
    for ident, name, role, existing, note in HUMANS:
        src_world = ("supplied-hero-mum" if existing else
                     "reviewed-darren-candidate" if ident == "darren" else
                     "reviewed-villager-candidate" if ident == "townsperson-villager" else
                     "selected-world-art" if ident in ("pip", "destiny", "townsperson-shopkeeper", "townsperson-courier") else
                     "procedural-people")
        old_rest_src = "derived-hero-mum-battle" if existing else ("reviewed-darren-candidate" if ident == "darren" else "reviewed-villager-candidate" if ident == "townsperson-villager" else "procedural-battle-poses-new-people")
        src_battle = ("selected-hero-battle" if ident == "hero" else
                      "selected-mum-battle" if ident == "mum" else
                      "selected-battle-actions" if ident in ("pip", "destiny", "townsperson-shopkeeper", "townsperson-courier") else
                      old_rest_src)
        for p in files_of([f"Bitmap/characters/{ident}/*.png"]):
            lineage = "generated-darren-ns-walk" if ident == "darren" and (p.name.startswith("south") or p.name.startswith("north") or p.name == "atlas.png") else src_world
            files.append(entry(p, f"{name} walking and standing frames and atlas (32x64 cells)", lineage))
        for p in files_of([f"Misc/characters/{ident}/*.anm"]):
            files.append(entry(p, f"{name} walk or idle clip", "clip-and-actor-writers"))
        art_ids = [ident] + (["darren-enemy"] if ident == "darren" else [])
        for art in art_ids:
            for p in files_of([f"Bitmap/battle/{art}/*.png"]):
                battle_lineage = ("generated-villager-special" if ident == "townsperson-villager" and (p.name.startswith("special") or p.name == "atlas.png")
                                  else src_battle if p.name.startswith("rest-") and ident in ("pip", "destiny", "townsperson-shopkeeper")
                                  else "reviewed-courier-battle" if p.name.startswith("rest-") and ident == "townsperson-courier"
                                  else old_rest_src if p.name.startswith("rest-") and ident in ("hero", "mum")
                                  else src_battle)
                files.append(entry(p, f"{name} battle frames and atlas (64x64 cells)", battle_lineage))
            for p in files_of([f"Misc/battle/{art}/*.anm"]):
                files.append(entry(p, f"{name} battle stance clip", "clip-and-actor-writers"))
        actor = f"Chrs/people/{ident}.tem" if (ARCHIVE / f"Chrs/people/{ident}.tem").exists() else None
        if actor:
            files.append(entry(ARCHIVE / actor, f"{name} starter character definition", "clip-and-actor-writers"))
        special = None
        if ident in SPECIAL_MOVES:
            move_file, move_name = SPECIAL_MOVES[ident]
            special = f"SpcMove/{move_file}"
            files.append(entry(ARCHIVE / special, f"{name} starter special move: {move_name}", "procedural-special-moves"))
        enemy = f"Enemy/people/{ident}.ene" if (ARCHIVE / f"Enemy/people/{ident}.ene").exists() else None
        if enemy:
            files.append(entry(ARCHIVE / enemy, f"{name} starter opponent definition", "clip-and-actor-writers"))
        world_map = f"workbench/character-walk/{ident}-atlas.json" if ident in ("hero", "mum") else f"workbench/people-creatures/atlases/{ident}-world.json"
        battle_map = f"workbench/people-creatures/atlases/{ident}-battle.json"
        assets.append({
            "id": ident, "name": name, "kind": "person", "role": role, "existingArt": existing, "purpose": note, **({"reviewedWest": True} if ident in ("darren", "pip", "destiny", "townsperson-shopkeeper", "townsperson-courier") else {}), **({"reviewedIdle": True} if ident in ("townsperson-villager", "pip", "destiny", "townsperson-courier") else {}),
            "designAuthority": ("supplied reference; preserved, not redrawn" if existing
                               else ("name and role are established; appearance is NOT established - provisional library art, not a depiction" if ident in ("destiny", "pip", "darren")
                                     else "generic library archetype; no established identity")),
            "source": {"world": src_world, "battle": src_battle},
            "world": {"cell": [32, 64], "anchor": [16, 64], "directions": DIRS, "walkFrames": 4,
                      "clips": {f"{k}-{d}": f"Misc/characters/{ident}/{k}-{d}.anm" for k in ("walk", "idle") for d in DIRS}},
            "battle": {"cell": [64, 64], "facing": "west", "stances": {s: f"Misc/battle/{ident}/{s}.anm" for s in STANCES}},
            **({"opponentBattle": {"cell": [64, 64], "facing": "east", "stances": {s: f"Misc/battle/darren-enemy/{s}.anm" for s in STANCES}}} if ident == "darren" else {}),
            "actor": actor, "enemy": enemy,
            "atlases": {"world": f"Bitmap/characters/{ident}/atlas.png", "worldMap": world_map, "battle": f"Bitmap/battle/{ident}/atlas.png", "battleMap": battle_map},
            "specialMoves": ([f"SpcMove/{SPECIAL_MOVES[ident][0]}"] if special else []),
            **({"specialMoveSlot": 1} if special else {}),
            "dependsOn": [p for p in [actor, enemy, special] if p]
                + [f"Misc/characters/{ident}/{k}-{d}.anm" for k in ("walk", "idle") for d in DIRS]
                + [f"Misc/battle/{ident}/{s}.anm" for s in STANCES]
                + ([f"Misc/battle/darren-enemy/{s}.anm" for s in STANCES] if ident == "darren" else [])
                + [f"Bitmap/characters/{ident}/atlas.png", world_map, f"Bitmap/battle/{ident}/atlas.png", battle_map],
        })
    for ident, name, note in CREATURES:
        for p in files_of([f"Bitmap/creatures/{ident}/*.png"]):
            files.append(entry(p, f"{name} movement and standing frames and atlas (32x64 cells)", "reviewed-wolf-pack" if ident == "wolf" else "procedural-creatures"))
        for p in files_of([f"Misc/creatures/{ident}/*.anm"]):
            files.append(entry(p, f"{name} walk or idle clip", "clip-and-actor-writers"))
        for p in files_of([f"Bitmap/battle/{ident}/*.png"]):
            files.append(entry(p, f"{name} battle frames and atlas (64x64 cells)", "procedural-creatures"))
        for p in files_of([f"Misc/battle/{ident}/*.anm"]):
            files.append(entry(p, f"{name} battle stance clip", "clip-and-actor-writers"))
        files.append(entry(ARCHIVE / f"Enemy/creatures/{ident}.ene", f"{name} starter opponent definition", "clip-and-actor-writers"))
        world_map = f"workbench/people-creatures/atlases/{ident}-world.json"
        battle_map = f"workbench/people-creatures/atlases/{ident}-battle.json"
        assets.append({
            "id": ident, "name": name, "kind": "creature", "role": "opponent", "existingArt": False, "purpose": note,
            "designAuthority": "generic library creature type; the release manifest names the type, not a specific appearance",
            "source": ({"world": "reviewed-wolf-pack", "battle": "procedural-creatures"} if ident == "wolf" else {"world": "procedural-creatures", "battle": "procedural-creatures"}),
            "world": {"cell": [32, 64], "anchor": [16, 64], "directions": DIRS, "walkFrames": 4,
                      "clips": {f"{k}-{d}": f"Misc/creatures/{ident}/{k}-{d}.anm" for k in ("walk", "idle") for d in DIRS}},
            "battle": {"cell": [64, 64], "facing": "east", "stances": {s: f"Misc/battle/{ident}/{s}.anm" for s in STANCES}},
            "actor": None, "enemy": f"Enemy/creatures/{ident}.ene",
            "atlases": {"world": f"Bitmap/creatures/{ident}/atlas.png", "worldMap": world_map, "battle": f"Bitmap/battle/{ident}/atlas.png", "battleMap": battle_map},
            "dependsOn": [f"Enemy/creatures/{ident}.ene"]
                + [f"Misc/creatures/{ident}/{k}-{d}.anm" for k in ("walk", "idle") for d in DIRS]
                + [f"Misc/battle/{ident}/{s}.anm" for s in STANCES]
                + [f"Bitmap/creatures/{ident}/atlas.png", world_map, f"Bitmap/battle/{ident}/atlas.png", battle_map],
        })
    for map_path, source in (
        [(f"workbench/people-creatures/atlases/{a['id']}-world.json", a["source"]["world"]) for a in assets]
        + [(f"workbench/people-creatures/atlases/{a['id']}-battle.json", a["source"]["battle"]) for a in assets]
        + [("workbench/character-walk/hero-atlas.json", "supplied-hero-mum"), ("workbench/character-walk/mum-atlas.json", "supplied-hero-mum"),
           ("workbench/people-creatures/atlases/darren-enemy-battle.json", "procedural-battle-poses-new-people")]
    ):
        target = ARCHIVE / map_path
        if target.exists():
            files.append(entry(target, "Frame and pivot map for the named atlas (slicing dependency)", source))
    NOTICE.parent.mkdir(exist_ok=True)
    NOTICE.write_text(notice(), encoding="utf-8")
    files.append(entry(NOTICE, "Plain-language licence and provenance notice that travels with the family", "clip-and-actor-writers"))
    files.sort(key=lambda f: f["path"])
    manifest = {
        "schema": "tkr.family-manifest", "schemaVersion": 1,
        "id": "people-creatures", "version": "0.1.0",
        "title": "People and creatures",
        "summary": "Eight human roles and six creatures with four-direction world clips and five-stance battle clips, plus starter character and opponent files.",
        "releaseStatus": {
            "state": "provisional",
            "reason": "Provisional for two reasons: the supplied Hero and Mum art has no complete provenance record, and the new art is flat procedural library art whose visual quality does not meet the established painted reference. The supplied reference remains authoritative for Hero and Mum; the new characters are labelled by their design authority, and the named cast's undepicted appearances stay unknown.",
            "blockers": [s["id"] for s in SOURCES if not s["provenanceComplete"]],
        },
        "compatibility": {
            "visualQuality": "not release quality: the new people and creatures are flat-shaded procedural art; see workbench/people-creatures/proof/style-side-by-side.png. The supplied Hero and Mum art is the visual reference and is not matched.",
            "tileSize": 32, "actorCell": "32x64", "battleCell": "64x64", "view": "640x480",
            "notes": "World actors share the Hero/Mum cell, bottom-centre anchor (16,64), south-west-east-north row order and a baseline on row 62. Battle pictures are 64x64 to fit the stock battle slots: party members face west, opponents face east. The six new humans and the creatures are flat-shaded procedural art, so beside the supplied painted chibi Hero and Mum they read as a related but not identical style.",
        },
        "licences": LICENCES, "sources": SOURCES, "assets": assets, "files": files,
    }
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(len(files), "files,", len(assets), "assets")


def notice():
    lines = [
        "# People and creatures: notice",
        "",
        "This family holds eight human roles and six creatures: art, animation clips and starter character and opponent files.",
        "",
        "## Licence",
        "",
        "This family mixes recorded sources. Reviewed existing candidate/pack art (Darren and the wolf world cels) is imported; additional exact-identity Darren north/south walk cels are AI-assisted; wolf battle cells and other procedural archive cells are code-drawn. Supplied Hero/Mum sheets remain under their recorded rights gap. No third-party picture or sound was supplied.",
        "",
        "## Not yet cleared",
        "",
        "The Hero and Mum walking art was supplied by Jensen. Its generation tools were not recorded, and the Hero and Mum battle poses reuse that art. Their release rights are not established, so this family is provisional until the record is completed or the art is replaced.",
        "",
        "## Sources",
        "",
    ]
    for s in SOURCES:
        lines += [f"- **{s['id']}** ({s['method']}). {s['modifications']} Licence: {s['licence']}." + ("" if s["provenanceComplete"] else f" Gap: {s['gap']}")]
    lines += ["", "The full file list with sizes and hashes is `manifests/people-creatures.json`.", ""]
    return "\n".join(lines)


if __name__ == "__main__":
    main()
