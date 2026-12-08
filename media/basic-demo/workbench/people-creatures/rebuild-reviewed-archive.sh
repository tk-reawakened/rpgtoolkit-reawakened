#!/usr/bin/env bash
# Reapply the exact promoted archived inputs, then the manifest, and prove the whole rerun is byte-identical.
set -euo pipefail
cd "$(dirname "$0")/../../../.."
# The clip writer reads the built core serializer, and it runs after three writers. Bring the build up to date before
# the first write (incremental, so a current build is a no-op): a missing or stale build must not be able to rewrite
# the archive, or report it byte-identical, with an obsolete serializer.
if ! pnpm exec tsc -b packages/core; then
  echo "rebuild-reviewed-archive: the core build failed; fix it first. Nothing was written." >&2
  exit 2
fi
tree_hash() {
  find media/basic-demo/Bitmap media/basic-demo/Misc media/basic-demo/Chrs media/basic-demo/Enemy media/basic-demo/SpcMove \
       media/basic-demo/manifests/people-creatures.json media/basic-demo/Notices/people-creatures.md \
       media/basic-demo/workbench/people-creatures/atlases -type f -print0 \
    | sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1
}
before=$(tree_hash)
python3 media/basic-demo/workbench/people-creatures/derive-darren-ns.py
python3 media/basic-demo/workbench/people-creatures/integrate-reviewed-wolf-darren.py
python3 media/basic-demo/workbench/people-creatures/integrate-villager-special.py
node media/basic-demo/workbench/people-creatures/write-special-moves.mjs
node media/basic-demo/workbench/people-creatures/write-villager-reviewed-clips.mjs
python3 media/basic-demo/workbench/people-creatures/build_manifest.py
after=$(tree_hash)
test "$before" = "$after"
echo "reviewed archive rebuild byte-identical: $after"
