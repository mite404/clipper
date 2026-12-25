#!/usr/bin/env bash
# Sends one prompt on the open slide with a model reply you write, and prints Clipper's verdict.
#   slide-prompt.sh '<prompt>' '<JSON operations, or @file>'
# Needs an agent-browser session on Infographics with the scene chat open; AGENT_BROWSER_SESSION
# names it. The same reply answers every repair attempt, so a refused one shows its refusal.
set -euo pipefail
prompt=$1
reply=$2
[[ $reply == @* ]] && reply=$(<"${reply#@}")
# agent-browser's own network mock sends no CORS header, so the page refuses it.
agent-browser eval "(() => {
  const real = (window.realFetch ??= window.fetch);
  window.fetch = (url, init) => String(url?.url ?? url).includes('/chat/completions')
    ? Promise.resolve(Response.json({ choices: [{ message: { role: 'assistant', content: $(jq -Rs . <<<"$reply") } }] }))
    : real(url, init);
})()" >/dev/null
agent-browser find role textbox fill "$prompt" --name "Describe the scene or a change" >/dev/null
agent-browser find role button click --name "Send prompt" >/dev/null
status='document.querySelector("[aria-label=\"Scene prompt\"] [role=status]")?.textContent ?? ""'
for _ in $(seq 60); do
  verdict=$(agent-browser eval "$status")
  [[ $verdict == *"Scene updated."* || $verdict == *"was not changed."* ]] && { echo "$verdict"; exit 0; }
  sleep 0.5
done
echo "No verdict after 30 s. Last status: $verdict" >&2
exit 1
