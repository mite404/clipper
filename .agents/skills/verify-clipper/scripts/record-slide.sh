#!/usr/bin/env bash
# Records the open slide playing once, start to end, and refuses a clip that is not at real-time 1x.
#   record-slide.sh <clip.mp4>
# Needs an agent-browser session on Infographics with a slide open; AGENT_BROWSER_SESSION names it.
set -euo pipefail
clip=$(realpath -m "$1")
mkdir -p "$(dirname "$clip")"
rm -f "$clip"
# The clip has this name until it has passed.
draft="${clip%.*}.not-1x.${clip##*.}"
page() { agent-browser eval "$1" | jq -r 'if type == "string" then . else tojson end'; }
button='(name) => document.querySelector(`button[aria-label="${name}"]`)'

# Twice the pixels can outrun the encoder.
agent-browser set viewport 1440 900 1 >/dev/null
page "for (const name of ['Loop', 'Ping-pong']) {
  const mode = ($button)(name);
  if (mode.getAttribute('aria-pressed') === 'true') mode.click();
}" >/dev/null
agent-browser find role button click --name "Go to start" >/dev/null
# Times the play in the page, for as long as the Play button is pressed.
page "(() => {
  window.played = {};
  const watch = (at) => {
    const playing = ($button)('Play scene').getAttribute('aria-pressed') === 'true';
    if (playing) window.played.start ??= at;
    else if (window.played.start) return void (window.played.end = at);
    requestAnimationFrame(watch);
  };
  requestAnimationFrame(watch);
})()" >/dev/null
seconds=$(page "(() => {
  const frames = Number(/Composition duration: (\d+) frames/.exec(document.body.textContent)[1]);
  const fps = parseFloat(document.querySelector('[aria-label=\"Composition frame rate\"]').textContent);
  return frames / fps;
})()")

trap 'agent-browser record stop >/dev/null 2>&1 || true' EXIT
agent-browser record start "$draft" >/dev/null
agent-browser find role button click --name "Play scene" >/dev/null
for _ in $(seq "$(jq -n "$seconds * 4 + 40 | floor")"); do
  played=$(page "((window.played.end - window.played.start) / 1000) || 0")
  [[ $played != 0 ]] && break
  sleep 0.25
done
agent-browser record stop >/dev/null
trap - EXIT

length=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$draft")
# Pictures that differ from the one before; a slow machine draws fewer.
drawn=$(ffmpeg -v error -i "$draft" -vf mpdecimate -fps_mode passthrough -f framemd5 - | grep -vc '^#')
echo "slide ${seconds}s, played in ${played}s, clip ${length}s, $drawn distinct pictures"
# The clip also holds the moment before the click and after the end.
if ! jq -en "($played - $seconds | fabs) <= $seconds * 0.05 + 0.1 and $length >= $played and $length <= $played + 4" >/dev/null; then
  echo "Not real-time 1x. Kept as $draft; do not judge motion from it." >&2
  exit 1
fi
mv "$draft" "$clip"
echo "$clip"
