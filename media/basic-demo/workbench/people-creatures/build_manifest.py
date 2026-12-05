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
DIRS = ["south", "west", "east", "north"]

LICENCES = [
    {"id": "cc0-project", "spdx": "CC0-1.0",
     "statement": "Dedicated to the public domain under CC0 1.0 by the project, to the extent it holds rights, as stated in media/basic-demo/README.md. No third-party image or audio went into these files."},
    {"id": "supplied-art-unrecorded", "spdx": None,
     "statement": "The supplied Hero and Mum sheets are covered by the repository's CC0 statement only to the extent the project holds rights. Which tools produced them was not recorded, so release rights are NOT established. This is a gap to close, not a clearance."},
]
SOURCES = [
    {"id": "reference-people", "method": "ai-assisted",
     "tool": "OpenAI image generation through the Codex CLI (model gpt-6.1-terra), then Python/Pillow derivation in derive-reference.py.",
     "terms": "OpenAI Terms of Use, Ownership of content (outputs assigned to the user; outputs may not be unique), https://openai.com/policies/terms-of-use/",
     "inputs": ["Bitmap/characters/hero/atlas.png", "Bitmap/characters/mum/atlas.png"],
     "modifications": "Reference-conditioned generation using the supplied Hero/Mum sheets only to carry the painted chibi rendering style. The new roles are original library designs. Generated sheets were keyed, cropped into equal cells, scaled with one shared factor, planted on row 62, alpha-binarised and edge-cleaned; east is mirrored to make west. Prompts, sessions and source/output digests are under workbench/people-creatures/proof/reference/.",
     "licence": "cc0-project", "provenanceComplete": True},
    {"id": "reference-creatures", "method": "ai-assisted",
     "tool": "OpenAI image generation through the Codex CLI (model gpt-6.1-terra), then Python/Pillow derivation in derive-reference.py.",
     "terms": "OpenAI Terms of Use, Ownership of content (outputs assigned to the user; outputs may not be unique), https://openai.com/policies/terms-of-use/",
     "inputs": ["Bitmap/characters/hero/atlas.png", "Bitmap/characters/mum/atlas.png"],
     "modifications": "Reference-conditioned generation using the supplied Hero/Mum sheets only to carry the painted chibi rendering style. Six original creature designs. Generated sheets were keyed, cropped into equal cells, scaled with one shared factor, planted on the 32x64 baseline and edge-cleaned; east is mirrored to make west. Prompts, sessions and source/output digests are under workbench/people-creatures/proof/reference/.",
     "licence": "cc0-project", "provenanceComplete": True},
    {"id": "reference-battle", "method": "ai-assisted",
     "tool": "OpenAI image generation through the Codex CLI (model gpt-6.1-terra), then Python/Pillow derivation in derive-reference.py.",
     "terms": "OpenAI Terms of Use, Ownership of content (outputs assigned to the user; outputs may not be unique), https://openai.com/policies/terms-of-use/",
     "inputs": ["Bitmap/characters/hero/atlas.png", "Bitmap/characters/mum/atlas.png"],
     "modifications": "One reference-conditioned five-pose sheet per new fighter: rest, fight, defend, special and die, each drawn as a distinct body pose. The generated cells were keyed, cropped, scaled with one shared factor, planted on the 64x64 baseline and cleaned. The clips hold three identical frames of each reviewed pose; no cel-shift pose is claimed. Prompts, sessions and digests are under workbench/people-creatures/proof/reference/.",
     "licence": "cc0-project", "provenanceComplete": True},
    {"id": "supplied-hero-mum", "method": "imported", "tool": None, "terms": None,
     "inputs": ["reference/hero-chibi-walk-corrected.png", "reference/mum-chibi-walk-corrected.png",
                "reference/hero-chibi-reference.png", "reference/mum-chibi-study.png"],
     "modifications": "Sliced into 32x64 cells by workbench/character-walk/build-frames.py; the last north-facing frame of each is moved 2 px right and 4 px down. Not changed by this family.",
     "licence": "supplied-art-unrecorded", "provenanceComplete": False,
     "gap": "Jensen supplied the sheets. The README records that OpenAI image generation produced the Mum study from supplied references, but the generation details of the corrected walk sheets are not recorded.",
     "record": "workbench/people-creatures/provenance/supplied-hero-mum.json"},
    {"id": "derived-hero-mum-battle", "method": "ai-assisted",
     "tool": "OpenAI image generation through the Codex CLI (gpt-6.1-terra), then Python/Pillow derivation in derive-reference.py.",
     "terms": "OpenAI Terms of Use, Ownership of content https://openai.com/policies/terms-of-use/",
     "inputs": ["Bitmap/characters/hero/atlas.png", "Bitmap/characters/mum/atlas.png"],
     "modifications": "Reference-conditioned five-pose battle sheets for the supplied Hero and Mum designs: rest, fight, defend, special and die, using the supplied atlases as the design authority. The generated cells are keyed, cropped, shared-scale placed on the 64x64 baseline and cleaned. The supplied world sheets are not edited.",
     "licence": "supplied-art-unrecorded", "provenanceComplete": False,
     "gap": "The generated battle poses inherit the supplied Hero and Mum design, whose generation record is incomplete, so they cannot be cleared before that art is.",
     "record": "workbench/people-creatures/proof/reference/hero/battle-call.json, workbench/people-creatures/proof/reference/mum/battle-call.json"},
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
        src_world = "supplied-hero-mum" if existing else "reference-people"
        src_battle = "derived-hero-mum-battle" if existing else "reference-battle"
        for p in files_of([f"Bitmap/characters/{ident}/*.png"]):
            files.append(entry(p, f"{name} walking and standing frames and atlas (32x64 cells)", src_world))
        for p in files_of([f"Misc/characters/{ident}/*.anm"]):
            files.append(entry(p, f"{name} walk or idle clip", "clip-and-actor-writers"))
        art_ids = [ident] + (["darren-enemy"] if ident == "darren" else [])
        for art in art_ids:
            for p in files_of([f"Bitmap/battle/{art}/*.png"]):
                files.append(entry(p, f"{name} battle frames and atlas (64x64 cells)", src_battle))
            for p in files_of([f"Misc/battle/{art}/*.anm"]):
                files.append(entry(p, f"{name} battle stance clip", "clip-and-actor-writers"))
        actor = f"Chrs/people/{ident}.tem" if (ARCHIVE / f"Chrs/people/{ident}.tem").exists() else None
        if actor:
            files.append(entry(ARCHIVE / actor, f"{name} starter character definition", "clip-and-actor-writers"))
        enemy = f"Enemy/people/{ident}.ene" if (ARCHIVE / f"Enemy/people/{ident}.ene").exists() else None
        if enemy:
            files.append(entry(ARCHIVE / enemy, f"{name} starter opponent definition", "clip-and-actor-writers"))
        world_map = f"workbench/character-walk/{ident}-atlas.json" if ident in ("hero", "mum") else f"workbench/people-creatures/atlases/{ident}-world.json"
        battle_map = f"workbench/people-creatures/atlases/{ident}-battle.json"
        assets.append({
            "id": ident, "name": name, "kind": "person", "role": role, "existingArt": existing, "purpose": note,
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
            "dependsOn": [p for p in [actor, enemy] if p]
                + [f"Misc/characters/{ident}/{k}-{d}.anm" for k in ("walk", "idle") for d in DIRS]
                + [f"Misc/battle/{ident}/{s}.anm" for s in STANCES]
                + ([f"Misc/battle/darren-enemy/{s}.anm" for s in STANCES] if ident == "darren" else [])
                + [f"Bitmap/characters/{ident}/atlas.png", world_map, f"Bitmap/battle/{ident}/atlas.png", battle_map],
        })
    for ident, name, note in CREATURES:
        for p in files_of([f"Bitmap/creatures/{ident}/*.png"]):
            files.append(entry(p, f"{name} movement and standing frames and atlas (32x64 cells)", "reference-creatures"))
        for p in files_of([f"Misc/creatures/{ident}/*.anm"]):
            files.append(entry(p, f"{name} walk or idle clip", "clip-and-actor-writers"))
        for p in files_of([f"Bitmap/battle/{ident}/*.png"]):
            files.append(entry(p, f"{name} battle frames and atlas (64x64 cells)", "reference-battle"))
        for p in files_of([f"Misc/battle/{ident}/*.anm"]):
            files.append(entry(p, f"{name} battle stance clip", "clip-and-actor-writers"))
        files.append(entry(ARCHIVE / f"Enemy/creatures/{ident}.ene", f"{name} starter opponent definition", "clip-and-actor-writers"))
        world_map = f"workbench/people-creatures/atlases/{ident}-world.json"
        battle_map = f"workbench/people-creatures/atlases/{ident}-battle.json"
        assets.append({
            "id": ident, "name": name, "kind": "creature", "role": "opponent", "existingArt": False, "purpose": note,
            "designAuthority": "generic library creature type; the release manifest names the type, not a specific appearance",
            "source": {"world": "reference-creatures", "battle": "reference-battle"},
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
           ("workbench/people-creatures/atlases/darren-enemy-battle.json", "reference-battle")]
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
            "reason": "Provisional because the supplied Hero and Mum art has no complete provenance record, and the named cast's appearances were not established by the supplied material. The new art is reference-guided generated work in the supplied painted chibi style; it is labelled by its design authority, is not a depiction of an unrecorded appearance, and remains subject to independent visual review.",
            "blockers": [s["id"] for s in SOURCES if not s["provenanceComplete"]],
        },
        "compatibility": {
            "visualQuality": "reference-guided generated art in the supplied painted chibi style; see workbench/people-creatures/proof/candidate-cast-alignment-1x.png and the reviewed source sheets. Not claimed as release-approved until independent review; the supplied Hero and Mum art remains authoritative and is not replaced.",
            "tileSize": 32, "actorCell": "32x64", "battleCell": "64x64", "view": "640x480",
            "notes": "World actors share the Hero/Mum cell, bottom-centre anchor (16,64), south-west-east-north row order and a baseline on row 62. Battle pictures are 64x64 to fit the stock battle slots: party members face west, opponents face east. New people and creatures are reference-guided generated art; east is the exact mirror of west for the new actors.",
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
        "The new artwork (Destiny, Pip, Darren, the three townspeople, all six creatures and every battle pose of the new people and creatures) was generated with reference-conditioned image tools and then derived in code. It is dedicated under CC0 1.0 by the project, to the extent it holds rights. The supplied Hero and Mum sheets were inputs only to carry their painted chibi rendering style; no third-party picture or sound was supplied.",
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
