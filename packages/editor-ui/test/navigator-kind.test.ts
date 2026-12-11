import { strict as assert } from "node:assert";
import { test } from "node:test";
import { FOLDER_KIND, navigatorKindForAsset, navigatorKindForDocument, navigatorKindForPath } from "../src/navigator-kind.ts";

test("navigator kinds name the document, media, folder and Game-group families", () => {
  assert.deepEqual(navigatorKindForPath("Enemy/slime.ene"), { label: "Enemy", icon: "person" });
  assert.deepEqual(navigatorKindForPath("Misc/hero_walk.anm"), { label: "Animation", icon: "image" });
  assert.deepEqual(navigatorKindForPath("Tiles/water.tan"), { label: "Animated tile", icon: "image" });
  assert.deepEqual(navigatorKindForPath("Tiles/village.tst"), { label: "Tileset", icon: "image" });
  assert.deepEqual(navigatorKindForPath("Bitmap/house.tbm"), { label: "Tile bitmap", icon: "image" });
  assert.deepEqual(navigatorKindForPath("Media/theme.mp3"), { label: "Audio", icon: "music" });
  assert.deepEqual(navigatorKindForPath("Media/theme.opus"), { label: "Audio", icon: "music" });
  assert.deepEqual(navigatorKindForPath("Media/intro.mp4"), { label: "Video", icon: "video" });
  assert.deepEqual(navigatorKindForPath("Misc/readme.txt"), { label: "File", icon: "file" });
  assert.deepEqual(navigatorKindForDocument("board"), { label: "Board", icon: "grid" });
  assert.deepEqual(navigatorKindForDocument("special-move"), { label: "Move", icon: "overlays" });
  assert.deepEqual(navigatorKindForAsset("statusEffects"), { label: "Effect", icon: "settings" });
  assert.deepEqual(navigatorKindForAsset("media"), { label: "Media", icon: "music" });
  assert.deepEqual(FOLDER_KIND, { label: "Folder", icon: "folder" });
});
