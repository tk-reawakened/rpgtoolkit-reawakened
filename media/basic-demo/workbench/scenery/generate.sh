#!/bin/bash
# Reference-guided image generation with the OpenAI image tool through the Codex CLI.
#
#   ./generate.sh <prompt-file> <out.png> [reference.png ...]
#
# - The prompt must ask for ONE image with the tool and end with "reply with the single
#   word DONE" (see prompts/*.txt). It is passed on stdin: `-i` consumes the arguments
#   that follow it, so a positional prompt after `-i` is swallowed.
# - Every reference is a normal PNG file passed with its own `-i`. Four references have
#   been used successfully in one call; the model sees them as image inputs.
# - Auth is the existing Codex CLI login in ~/.codex (no API key in the environment).
#   The session log prints "model: ..." and "provider: openai"; approval is never asked
#   and the sandbox is read-only, so it runs unattended.
# - The image lands in ~/.codex/generated_images/<session id>/exec-*.png (RGB PNG,
#   about 1450-1550 px wide). The session id is in the log line "session id: ...".
# - One image takes roughly 60-90 seconds. Calls can run in parallel.
set -euo pipefail
prompt=$1; out=$2; shift 2
refs=(); for r in "$@"; do refs+=(-i "$r"); done
work=$(mktemp -d)
log="$work/codex.log"
codex exec --skip-git-repo-check -C "$work" "${refs[@]}" - < "$prompt" > "$log" 2>&1
sid=$(grep -m1 "session id:" "$log" | awk '{print $3}')
img=$(ls ~/.codex/generated_images/$sid/*.png 2>/dev/null | head -1)
if [ -z "$img" ]; then echo "no image produced; log: $log" >&2; exit 1; fi
cp "$img" "$out"
echo "wrote $out (session $sid, model $(grep -m1 '^model:' "$log" | awk '{print $2}'))"
