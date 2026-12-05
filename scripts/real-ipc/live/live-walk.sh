#!/usr/bin/env bash
# The live-desktop smoke walk (T-561; the record is D-505) — the inner
# half of scripts/real-ipc/live/live-session.sh. It runs INSIDE the
# private dbus-run-session with the LIVE X display (the D-479
# reading-4 protocol: the machine's real Wayland session through
# XWayland, not Xvfb) and proves, in one pass:
#
#   1. the app launches on the live display with the isolated data dir;
#   2. the grid enters the a11y tree (the cold-Vite stub lesson: the
#      page keeps the stub shape a while — readiness is polled);
#   3. the lesson-8 focus step runs (D-475 lesson 8: non-blank is not
#      "rendered" — the first a11y focus forces the grid body's paint),
#      and the body region below the chrome band is gated non-blank
#      (the toolbar-only shape fails — the r1 P2-2 lesson);
#   4. the window frame is NON-BLANK (D-479: the frame must differ from
#      the black root read — the window-scoped XGetImage protocol),
#      taken from the LAUNCHED app's own window (the pid-tied pick);
#   5. the seeded row is findable (the database world reached the tree).
#
# Evidence: the frame, the tree dump, the static-text walk and the
# probes under $SMOKE_SHOTS; the app log under $SMOKE_LOGS.
#
# LIVE-ONLY protocol rules (the Xvfb drivers.sh posture does NOT carry
# over; D-485's walk lessons):
#   - the a11y driver picks the LIVE application node by subtree size —
#     up to two eunomia-sync nodes ride the live bus
#     (a11y-drive-live.py; D-485's lesson, one node in this task's own
#     minimal session);
#   - NO synthetic keys, ever: readiness is pure polling (no F5
#     re-arm), and a close would ride the dialog's own Cancel through
#     its AT-SPI action, never Escape — the xte path blanked the
#     webview twice in the T-549 after-walks. This minimal walk opens
#     no dialogs; the rule is recorded for the walks that will.
#   - The scroll protocol, for future live walks: the XTest pointer
#     wheel is inert through XWayland (the T-541 walk's recorded
#     reading — its task-local session-inner; re-verify before relying
#     on it), so the keyboard drove the grid: a11y focus on the grid's
#     aria label, then PageDown/Arrow keys through the X server. This
#     walk does not scroll.
#
# Requires the launcher's exported environment (SMOKE_*, LIVE_DISPLAY,
# LIVE_XAUTHORITY). Exit status: 0 — every step passed; nonzero — the
# failed step named on stderr (rule 5: every gate reads the real exit
# code, so this script does not run under set -e — each step's status
# is checked by hand).

set -uo pipefail

export DISPLAY="${LIVE_DISPLAY:?LIVE_DISPLAY unset}"
export XAUTHORITY="${LIVE_XAUTHORITY:?LIVE_XAUTHORITY unset}"
export GDK_BACKEND=x11

LIVE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
A11Y="$LIVE_DIR/a11y-drive-live.py"
XGET="$LIVE_DIR/xgetimage.py"
TEXTWALK="$LIVE_DIR/textwalk.py"
FRAME_CHECK="$LIVE_DIR/frame_check.py"
SHOTS="$SMOKE_SHOTS"
LOGS="$SMOKE_LOGS"

log() { echo "[live-walk] $*"; }
note() { echo "    $*"; }

APP_PID=""

die() { # <message> — fail the walk, teardown first
  echo "FAIL: $*" >&2
  if [[ -n "$APP_PID" ]]; then
    kill "$APP_PID" 2>/dev/null || true
    wait "$APP_PID" 2>/dev/null || true
    rm -f "$LOGS/app.pid"
  fi
  exit 1
}

# a11y_live args... -> the live driver's stdout; rc 3 (the transient
# bus flap) is retried on a fresh process — the drivers.sh a11y
# wrapper's shape (the bridge flaps right after a UI update).
a11y_live() {
  local out rc=0
  for _ in 1 2 3; do
    out=$(python3 "$A11Y" "$@" 2>/dev/null) && rc=0 || rc=$?
    if ((rc != 3)); then break; fi
    sleep 0.7
  done
  printf '%s\n' "$out"
  return "$rc"
}

# --- The a11y bus address (this session's own bus) -----------------------

AT_SPI=""
for _ in 1 2 3 4 5; do
  ADDR=$(gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus \
    --method org.a11y.Bus.GetAddress 2>/dev/null || true)
  AT_SPI=$(sed -n "s/^.*'unix:path=\([^',]*\).*\$/unix:path=\1/p" <<<"$ADDR")
  [[ -n "$AT_SPI" ]] && break
  sleep 1
done
if [[ -z "$AT_SPI" ]]; then
  echo "FAIL: the session's a11y bus address did not resolve (org.a11y.Bus.GetAddress)" >&2
  exit 1
fi
export AT_SPI_BUS_ADDRESS="$AT_SPI"
log "a11y bus resolved"

# --- The app, on the live display ----------------------------------------

log "launching the app on $DISPLAY (pid file: $LOGS/app.pid)"
XDG_DATA_HOME="$SMOKE_DATA" "$SMOKE_BIN" >"$LOGS/app.log" 2>&1 &
APP_PID=$!
echo "$APP_PID" >"$LOGS/app.pid"
sleep 1
if ! kill -0 "$APP_PID" 2>/dev/null; then
  echo "FAIL: the app exited at launch; log:" >&2
  tail -n 30 "$LOGS/app.log" >&2
  rm -f "$LOGS/app.pid" # dead at launch — the trap must not kill its (recyclable) pid later
  exit 1
fi
log "app launched (pid $APP_PID)"

# window_id -> the LAUNCHED app's own window id, or nothing. The title
# match alone would accept ANY "EunomiaSync" window on the live display
# (the owner's own running instance included — the r1 P2-1 lesson),
# so every candidate is filtered by its _NET_WM_PID against APP_PID.
window_id() {
  local candidate pid
  while read -r candidate; do
    pid=$(xprop -id "$candidate" _NET_WM_PID 2>/dev/null | grep -oE '[0-9]+' || true)
    if [[ "$pid" == "$APP_PID" ]]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done < <(xwininfo -root -tree 2>/dev/null | grep '"EunomiaSync"' | grep -oE '\b0x[0-9a-f]+')
  return 1
}

WIN_ID=""
for ((i = 0; i < 90; i++)); do
  WIN_ID=$(window_id || true)
  [[ -n "$WIN_ID" ]] && break
  kill -0 "$APP_PID" 2>/dev/null || break
  sleep 1
done
if [[ -z "$WIN_ID" ]]; then
  die "no app window in 90s on $DISPLAY (app log: $LOGS/app.log)"
fi
STATS=$(xwininfo -id "$WIN_ID" -stats)
log "window mapped: ${WIN_ID#0x} at $(awk '/Absolute upper-left X:/ {print $4}' <<<"$STATS"),$(awk '/Absolute upper-left Y:/ {print $4}' <<<"$STATS") $(awk '/Width:/ {print $2}' <<<"$STATS")x$(awk '/Height:/ {print $2}' <<<"$STATS")"

# --- Tree readiness (pure polling — a cold Vite keeps the stub shape) ----

log "waiting for the grid to enter the a11y tree ..."
tree_ready=false
for ((i = 0; i < 45; i++)); do
  if a11y_live find "Assignment matrix" >/dev/null 2>&1; then
    tree_ready=true
    break
  fi
  kill -0 "$APP_PID" 2>/dev/null || break
  sleep 2
done
if [[ "$tree_ready" != true ]]; then
  a11y_live dump >"$SHOTS/failed-tree.txt" 2>&1 || true
  die "the grid never entered the a11y tree in 90s (the tree at failure: $SHOTS/failed-tree.txt)"
fi
note "the grid is in the tree"

# --- The lesson-8 focus step (the focus forces the grid body's paint) ----

# The s3b tolerance semantics (D-475 lesson 8; the T-573 rc contract):
# rc 2 (found, the ATK focus press refused — False on this bridge in
# every recorded walk) and rc 3 (the bridge stayed transient through
# the retries) are tolerated — the paint is this step's outcome and
# the frame oracle below reads it; rc 1 (NO MATCH) and any other rc
# fail the walk.
FOCUS_OUT="" FOCUS_RC=0
FOCUS_OUT=$(a11y_live focus "Assignment matrix: instructions by project") || FOCUS_RC=$?
note "[a11y] $FOCUS_OUT"
if ((FOCUS_RC == 0)); then
  :
elif ((FOCUS_RC == 2)); then
  note "the focus press was refused (rc 2, tolerated; the paint shows in the frame below)"
elif ((FOCUS_RC == 3)); then
  note "the focus step's bridge stayed transient (rc 3, tolerated; the paint shows in the frame below)"
else
  die "the lesson-8 focus step failed (rc $FOCUS_RC): $FOCUS_OUT"
fi

sleep 2 # the paint beat

# --- The frame (the window-scoped XGetImage protocol) --------------------

# BODY_FROM_PX — the nominal chrome band: the toolbar and the search
# field sit above y=100 in the default window (the r1 calibration on
# the 1330x887 frame), the matrix body below it. The body gate turns
# the D-475 lesson-8 shape (chrome painted, body never) into a
# failure instead of a pass (the r1 P2-2 lesson).
BODY_FROM_PX=100

log "grabbing the window frame"
if ! python3 "$XGET" "$WIN_ID" "$SHOTS/frame.png"; then
  die "the window frame grab failed (xgetimage.py $WIN_ID)"
fi
note "frame saved: $SHOTS/frame.png ($(stat -c '%s' "$SHOTS/frame.png") bytes)"
if ! python3 "$FRAME_CHECK" "$SHOTS/frame.png" --body-from "$BODY_FROM_PX"; then
  cp "$SHOTS/frame.png" "$SHOTS/failed-blank.png" 2>/dev/null || true
  die "the frame gate failed (D-479's non-blank pin / D-475's lesson-8 body gate; see $SHOTS/failed-blank.png)"
fi
note "the frame is non-blank, body included (D-479's protocol pin, the lesson-8 body gate)"

# --- The tree evidence ----------------------------------------------------

log "recording the tree evidence"
a11y_live dump >"$SHOTS/tree.txt" 2>&1 || die "the tree dump failed"
note "tree dump: $SHOTS/tree.txt ($(wc -l <"$SHOTS/tree.txt") lines)"
python3 "$TEXTWALK" app >"$SHOTS/textwalk.txt" 2>&1 || die "the static-text walk failed"
note "textwalk: $SHOTS/textwalk.txt ($(grep -c ' name=' "$SHOTS/textwalk.txt" || true) nodes)"

# --- The seeded-world probe (the database world reached the tree) --------

log "the seeded-world probe: the row's own aria label must be findable"
ROW_OUT="" ROW_RC=0
ROW_OUT=$(a11y_live find "Edit instruction: Live probe") || ROW_RC=$?
note "[a11y] $ROW_OUT"
if ((ROW_RC != 0)); then
  die "the seeded row never appeared in the tree (rc $ROW_RC)"
fi
note "the seeded row is in the tree"

# --- Teardown -------------------------------------------------------------

kill "$APP_PID" 2>/dev/null || true
wait "$APP_PID" 2>/dev/null || true
rm -f "$LOGS/app.pid"
log "the live smoke walk passed"
exit 0
