"""Generate reference-conditioned world and battle sheets for the twelve new actors.

Every call attaches the supplied Hero and Mum atlases only as rendering-style references and asks for a new original
character. Prompt, inputs, command, session and output digests are recorded beside the source sheets. The script never
writes into the repository; it saves the model's generated raster as `proof/reference/<role>/world-source.png` and
`battle-source.png` after locating the exact file named in the Codex session log.
"""
from hashlib import sha256
from pathlib import Path
from datetime import datetime, timezone
import json
import os
import re
import subprocess

from PIL import Image

ROOT = Path("media/basic-demo/workbench/people-creatures/proof/reference")
HERO = Path("media/basic-demo/Bitmap/characters/hero/atlas.png")
MUM = Path("media/basic-demo/Bitmap/characters/mum/atlas.png")
SESSIONS = Path.home() / ".codex/sessions"

ROLES = [
    ("destiny", "human", "a young woman with warm dark-brown skin, dark hair in two round afro puffs tied with pink bands, an orange bomber jacket with dark-red trim over a cream shirt, blue jeans and white sneakers"),
    ("pip", "human", "a cheerful androgynous teenager with light freckled skin, messy orange hair, a yellow vest over a cream shirt, a teal scarf, khaki trousers, brown boots and a brown satchel"),
    ("darren", "human", "a confident young man with tan skin, slicked-back blond hair, black sunglasses, a crimson varsity letterman jacket with cream sleeves and a cream letter, a short crimson cape at the shoulders, dark trousers and white shoes"),
    ("townsperson-shopkeeper", "human", "a stocky older shopkeeper with light skin, a bald head, grey moustache, round glasses, a brown apron over a cream shirt, dark trousers and brown shoes"),
    ("townsperson-villager", "human", "a friendly adult villager woman with warm light skin, brown bob hair with a small yellow ribbon, a green long-sleeved dress with white collar and cuffs, a brown belt and dark brown shoes"),
    ("townsperson-courier", "human", "a brisk young courier with warm brown skin, dark hair under a blue cap, a cyan hoodie, a red backpack, grey trousers and white sneakers"),
    ("slime", "creature", "a round spring-green slime creature with a glossy translucent body, a lighter green core, two large dark eyes and a small smile"),
    ("bat", "creature", "a small purple bat creature with oversized ears, yellow eyes, a fluffy chest and leathery wings"),
    ("beetle", "creature", "a dog-sized stag beetle with a glossy orange-red shell, black jointed legs, big black mandibles and two small round eyes"),
    ("wolf", "creature", "a grey wolf with a cream muzzle and chest, yellow eyes, a bushy tail and pointed ears"),
    ("wisp", "creature", "a floating wisp spirit made of layered teal and cyan flame, a bright white core, two glowing eyes and a few trailing sparks"),
    ("golem", "creature", "a small heavy stone golem built from grey rocks, with mossy green shoulders, glowing green eyes and oversized fists"),
]

WORLD = """Use your image generation tool to create exactly ONE image (do not write code, do not attempt to save files; just generate the image, then reply with the single word DONE).

Task: a 4-row by 4-column sprite sheet for a top-down 2D pixel-art RPG. Rows are facing SOUTH (toward viewer), EAST (right), NORTH (away from viewer), WEST (left). Columns are four frames of the walk/idle cycle, left to right: contact, pass, opposite contact, opposite pass. Draw all 16 figures at the same scale, each fully visible inside its own equal cell with generous margin; keep each figure's feet or base at the same height in every cell and do not let any part touch the cell edges. Four equal rows and four equal columns, no merged cells. Flat solid magenta background (#ff00ff), no grid lines, no text, no labels, no cast shadows.

The character is {design}. Match the attached reference art's soft painted chibi proportions, shading density, outline treatment and palette warmth. The references are a blue horned hero and a mother; copy only their rendering style and chibi scale, not their costumes. This is a NEW original character, not a redesign of the references. South and north rows must show the face/back; east row faces right, west row faces left with correspondingly mirrored poses. No weapons or extra props beyond the stated costume.
"""

BATTLE = """Use your image generation tool to create exactly ONE image (do not write code, do not attempt to save files; just generate the image, then reply with the single word DONE).

Task: a one-row, five-column battle-pose sheet for a 2D pixel-art RPG on a flat solid magenta background (#ff00ff), no grid lines, no text, no labels, no shadows. Draw the same character in all five equal columns at the same scale, each fully visible with generous empty margin and not touching the image edges. Columns left to right: (1) calm resting stance; (2) an actual fighting stance, weight forward, fists/weapon-limbs ready, clearly about to strike; (3) a defensive stance, arms or body braced as a guard, visibly compressed; (4) a special-move cast, both arms thrust forward, strong lean, one foot or body-base pulled back, visible effort; (5) knocked out and lying flat on the back or side, eyes closed, fully inside the cell.

The character is {design}. Match the attached reference art's soft painted chibi proportions, shading density, outline treatment and palette warmth; copy only the rendering style, not the reference costumes. This is a NEW original character. Every pose must read as a distinct silhouette at 64x64 and face {facing}.
"""


def digest(path: Path) -> str:
    return sha256(path.read_bytes()).hexdigest()


def generated_path(role: str, mode: str, started: float):
    candidates = sorted((p for p in SESSIONS.rglob("*.jsonl") if p.stat().st_mtime >= started), key=lambda p: p.stat().st_mtime, reverse=True)
    for session in candidates:
        text = session.read_text(encoding="utf-8", errors="replace")
        marker = "4-row by 4-column" if mode == "world" else "one-row, five-column"
        if role not in text or marker not in text:
            continue
        matches = re.findall(r"(/Users/jensen/\.codex/generated_images/[^\s\"]+\.png)", text)
        if matches:
            return session, Path(matches[-1])
    return None, None


def run(role, kind, design, mode):
    folder = ROOT / role
    folder.mkdir(parents=True, exist_ok=True)
    out = folder / f"{mode}-source.png"
    if out.exists():
        return
    prompt = (WORLD if mode == "world" else BATTLE).format(design=design, facing="east (to the right)" if kind == "creature" else "west (to the left)")
    prompt_path = folder / f"prompt-{mode}.txt"
    prompt_path.write_text(prompt, encoding="utf-8")
    started = __import__("time").time()
    command = ["codex", "exec", "--skip-git-repo-check", "-C", str(folder), "-i", str(HERO.resolve()), "-i", str(MUM.resolve()), "-"]
    log = folder / f"{mode}-call.log"
    with prompt_path.open("rb") as stdin, log.open("wb") as stdout:
        completed = subprocess.run(command, stdin=stdin, stdout=stdout, stderr=subprocess.STDOUT, timeout=900)
    if completed.returncode != 0:
        raise SystemExit(f"{role} {mode} codex failed: {log}")
    session, source = generated_path(role, mode, started)
    if session is None or source is None or not source.exists():
        raise SystemExit(f"{role} {mode}: could not find the matching generated image")
    out.write_bytes(source.read_bytes())
    record = {
        "role": role, "mode": mode,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "command": "codex exec --skip-git-repo-check -C <role dir> -i <hero atlas> -i <mum atlas> - < prompt",
        "model": "gpt-6.1-terra",
        "provider": "openai",
        "session": session.name,
        "prompt": prompt_path.as_posix(),
        "promptSha256": digest(prompt_path),
        "inputs": [{"path": HERO.as_posix(), "sha256": digest(HERO)}, {"path": MUM.as_posix(), "sha256": digest(MUM)}],
        "generatedSource": source.as_posix(),
        "output": out.as_posix(),
        "outputSha256": digest(out),
        "terms": "OpenAI Terms of Use, Ownership of content (outputs assigned to the user; outputs may not be unique)",
    }
    (folder / f"{mode}-call.json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"role": role, "mode": mode, "size": Image.open(out).size}))


if __name__ == "__main__":
    import sys
    only = sys.argv[1:] or None
    for role, kind, design in ROLES:
        if only is not None and role not in only:
            continue
        for mode in ("world", "battle"):
            run(role, kind, design, mode)
