#!/usr/bin/env bash
# Fluister guard shim: finds Node even when the session's PATH predates the Node install, then runs guard.mjs.
# Fails closed: without Node every tool call is denied. Rules: docs/v2/AUTOPILOT.md §4.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NODE="$(command -v node 2>/dev/null)"
for c in "/c/Program Files/nodejs/node.exe" "/usr/local/bin/node" "/opt/homebrew/bin/node"; do
  [ -z "$NODE" ] && [ -x "$c" ] && NODE="$c"
done
if [ -z "$NODE" ]; then
  printf '%s\n' '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"Fluister guard: Node.js not found, so every tool call is blocked. Restart the Claude app after installing Node."}}'
  exit 0
fi
exec "$NODE" "$DIR/guard.mjs"
