#!/usr/bin/env bash
# The live-desktop smoke form (T-561; the record is D-505) — the
# live-desktop sibling of scripts/real-ipc-session.sh (the T-538 Xvfb
# launcher, which this file neither modifies nor replaces): ONE
# synchronous call that builds the dev binary against a dedicated Vite
# port, stages a minimal seeded world through the committed seed
# helpers, starts Vite, and runs the live walk (live-walk.sh) inside a
# private D-Bus session against the machine's REAL display — the same
# WebKitGTK engine the release runs, composited by mutter through
# XWayland, no Xvfb. Nothing outlives the call.
#
# What is shared with the Xvfb form (by design — D-472's readings):
# the dedicated-port dev build (the devUrl is embedded at compile
# time), the private dbus-run-session (the single-instance name and
# the a11y bus stay scoped to it), the isolated XDG_DATA_HOME, and the
# seed.sh staging contract (the SMOKE_* surface below).
#
# What is live-only (D-479 reading 4's protocol, D-485's lessons —
# the scripts' headers carry the details):
#   - the display is the login session's XWayland, not a launcher-owned
#     Xvfb: LIVE_DISPLAY (default :0) + LIVE_XAUTHORITY (default: the
#     mutter Xwayland auth file under /run/user/<uid>/);
#   - frames are window-scoped XGetImage reads (live/xgetimage.py) —
#     XWayland's root carries no pixels and the portal re-asks
#     permission with a modal over the window;
#   - the a11y driver picks the live application node by subtree size
#     (live/a11y-drive-live.py) — up to two eunomia-sync nodes can ride
#     the live bus (D-485; this task's own minimal session saw one);
#   - no synthetic keys (the xte path blanked the webview in the
#     T-549 after-walks — D-485).
#
# Usage:
#   scripts/real-ipc/live/live-session.sh <label>
#
#   <label> names the run — the scratch (and every artifact: shots,
#   logs, repos, the data dir) lives under target/live-smoke/<label>/
#   (gitignored with target/). Lowercase letters, digits, dashes.
#
# Environment:
#   LIVE_DISPLAY, LIVE_XAUTHORITY — the live display to use (defaults
#                      above; the preflight proves it reachable before
#                      any build runs).
#   SMOKE_PORT       — first port to try (default 1529; falls back to
#                      the next free ports; 1429/1420 stay with the
#                      Xvfb form and the mock servers).
#
# Exit status: 0 — the walk passed (every step's real exit code);
# nonzero — the failed stage named on stderr. A walk that hangs
# cannot outlive the call: the inner timeout's SIGTERM reaches
# dbus-run-session, whose exit takes the session bus and the app with
# it; the trap stops Vite and whatever the pidfile still names.

set -euo pipefail

APP_IDENTIFIER="pro.yepbro.eunomiasync"
WALK_TIMEOUT_S=900
VITE_READY_TIMEOUT_S=60

if [[ $# -ne 1 ]]; then
  echo "usage: $0 <label> (see the header for the contract)" >&2
  exit 1
fi
LABEL=$1
if [[ ! "$LABEL" =~ ^[a-z0-9][a-z0-9-]*$ ]]; then
  echo "FAIL: the label must be lowercase letters, digits and dashes: [$LABEL]" >&2
  exit 1
fi

REPO_ROOT=$(git rev-parse --show-toplevel)
cd "$REPO_ROOT"
LIVE_DIR="$REPO_ROOT/scripts/real-ipc/live"

# --- The preflight (names every missing thing before any build) ------

for tool in git cargo node curl xwininfo xprop xdpyinfo sqlite3 gdbus \
  dbus-run-session python3; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "FAIL: the preflight stage: missing tool [$tool]" >&2
    exit 1
  fi
done
if ! python3 -c 'import gi
gi.require_version("Atspi", "2.0")
from gi.repository import Atspi' >/dev/null 2>&1; then
  echo "FAIL: the preflight stage: python3-gi with the Atspi typelib (gi.repository.Atspi) is missing" >&2
  exit 1
fi
if ! python3 -c 'from PIL import Image' >/dev/null 2>&1; then
  echo "FAIL: the preflight stage: python3-pil is missing (the live form's frame reads)" >&2
  exit 1
fi
if ! python3 -c 'import ctypes.util, sys
sys.exit(0 if ctypes.util.find_library("X11") else 1)' >/dev/null 2>&1; then
  echo "FAIL: the preflight stage: libX11 is not findable (the frame grab loads it through ctypes)" >&2
  exit 1
fi

# --- The live display (the login session owns it; this script reads it)

LIVE_DISPLAY="${LIVE_DISPLAY:-:0}"
LIVE_XAUTHORITY="${LIVE_XAUTHORITY:-}"
if [[ -z "$LIVE_XAUTHORITY" ]]; then
  for auth_file in /run/user/"$(id -u)"/.mutter-Xwaylandauth.*; do
    [[ -f "$auth_file" ]] || continue
    LIVE_XAUTHORITY=$auth_file
    break
  done
fi
if [[ -z "$LIVE_XAUTHORITY" ]]; then
  echo "FAIL: no live display auth: LIVE_XAUTHORITY is unset and /run/user/$(id -u)/ holds no .mutter-Xwaylandauth.* file (is anyone logged into the Wayland session?)" >&2
  exit 1
fi
if ! DISPLAY="$LIVE_DISPLAY" XAUTHORITY="$LIVE_XAUTHORITY" xdpyinfo >/dev/null 2>&1; then
  echo "FAIL: the live display $LIVE_DISPLAY is unreachable with $(basename "$LIVE_XAUTHORITY")" >&2
  exit 1
fi
export LIVE_DISPLAY LIVE_XAUTHORITY
echo "[live] display: $LIVE_DISPLAY (auth: $(basename "$LIVE_XAUTHORITY")) — the login session's XWayland"

# --- The scratch and the exported SMOKE_* surface (seed.sh's contract)

SCRATCH="$REPO_ROOT/target/live-smoke/$LABEL"
mkdir -p "$SCRATCH"
SCRATCH=$(readlink -f "$SCRATCH")
export SMOKE_SCRATCH="$SCRATCH"
export SMOKE_DATA="$SCRATCH/data" # passed to the app as XDG_DATA_HOME
export SMOKE_APP_DATA="$SMOKE_DATA/$APP_IDENTIFIER"
export SMOKE_DB="$SMOKE_APP_DATA/db/eunomiasync.sqlite3"
export SMOKE_REPOS="$SCRATCH/repos"
export SMOKE_SHOTS="$SCRATCH/shots"
export SMOKE_LOGS="$SCRATCH/logs"
export SMOKE_MIGRATIONS="$REPO_ROOT/crates/eunomia-store/migrations"
export SMOKE_REAL_IPC="$REPO_ROOT/scripts/real-ipc"
export SMOKE_BIN="$REPO_ROOT/target/debug/eunomia-sync"
mkdir -p "$SMOKE_SHOTS" "$SMOKE_LOGS"
rm -f "$SMOKE_LOGS/app.pid"

# --- The resource gate (the build policy) ------------------------------

if (( $(free -b | awk '/^Mem:/ {print $7}') < 6000000000 )); then
  echo "FAIL: under 6 GB available — the build policy says stop and report" >&2
  exit 1
fi

# --- Stage 1: the port (free before anything else runs) ----------------

PORT="${SMOKE_PORT:-1529}"
PORTFound=""
for ((p = PORT; p < PORT + 20; p++)); do
  if ! (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null; then PORTFound="$p"; break; fi
done
if [[ -z "$PORTFound" ]]; then
  echo "FAIL: no free port in ${PORT}..$((PORT + 19))" >&2
  exit 1
fi
PORT=$PORTFound
export SMOKE_PORT="$PORT"
echo "[live] port: $PORT (free; 1429/1420 stay with the Xvfb form and the mock servers)"

# --- Stage 2: the binary against the dedicated port ---------------------

export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}"
echo "[live] building the dev binary with devUrl=http://localhost:$PORT ..."
TAURI_CONFIG="{\"build\":{\"devUrl\":\"http://localhost:$PORT\"}}" \
  cargo build --bin eunomia-sync

# --- Stage 3: the minimal world (the committed seed helpers) ------------

echo "[live] staging the minimal world ..."
# shellcheck disable=SC1091
source "$SMOKE_REAL_IPC/seed.sh"
I_LIVE="019d1000-0000-7000-8000-0000000000i1"
V_LIVE="019d1000-0000-7000-8000-0000000000v1"
P1="019d1000-0000-7000-8000-0000000000p1"
stage_dirs
make_repo "$SMOKE_REPOS/r1"
apply_migrations
seed_sql "
  INSERT INTO library_items (id, kind, position, heading_level, title, state, created_at, updated_at)
  VALUES ('$I_LIVE', 'instruction', 1, NULL, 'Live probe', 'active', '$TS', '$TS');
  INSERT INTO instruction_variants (id, instruction_id, name, content, is_main, state, created_at, updated_at)
  VALUES ('$V_LIVE', '$I_LIVE', 'Main', 'Live probe text.', 1, 'active', '$TS', '$TS');
  INSERT INTO projects (id, path, path_key, name, label, color, description, state, added_via, sort_order,
                        scheme, base_name, extra_local_enabled, extra_local_position,
                        extra_project_enabled, extra_project_position, last_synced_at, last_synced_hash,
                        created_at, updated_at, archived_at)
  VALUES ('$P1', '$SMOKE_REPOS/r1', '$SMOKE_REPOS/r1', 'r1', 'R1', 'red', '',
          'active', 'manual', 1, 'A', 'AGENTS.md', 0, 'end', 0, 'end', NULL, NULL, '$TS', '$TS', NULL);
  INSERT INTO project_instructions (project_id, instruction_id, variant_id, custom_text, created_at, updated_at)
  VALUES ('$P1', '$I_LIVE', '$V_LIVE', NULL, '$TS', '$TS');
"
echo "[live] stage complete: r1 + Live probe (the seeded schema is the app's own — D-472 reading 5)"

# --- Cleanup: everything stops in this call ------------------------------

VITE_PID=""
cleanup() {
  local code=$? app_pid
  # The app lives inside the foreground dbus-run-session — the trap
  # cannot reach it through a child pid, so the walk's pidfile (the
  # app's own pid) is the handle. The walk removes it once the app is
  # verifiably dead (its own teardown and the died-at-launch branch);
  # a leftover pidfile therefore names a pid that was the app moments
  # earlier and is still alive in the timeout-killed shapes — the
  # trap kills it there. PID recycling between the walk's death and
  # this kill is a theoretical residue, not a guarantee (the r1 P3-2
  # review narrowed this comment's old claim).
  if [[ -f "$SMOKE_LOGS/app.pid" ]]; then
    app_pid=$(cat "$SMOKE_LOGS/app.pid" 2>/dev/null || true)
    [[ -n "$app_pid" ]] && kill "$app_pid" 2>/dev/null || true
  fi
  [[ -n "$VITE_PID" ]] && kill "$VITE_PID" 2>/dev/null || true
  [[ -n "$VITE_PID" ]] && wait "$VITE_PID" 2>/dev/null || true
  exit "$code"
}
trap cleanup EXIT

# --- Stage 4: Vite, without any mock env ---------------------------------

echo "[live] starting Vite (no VITE_IPC_MOCK / VITE_IPC_FIXTURES / TAURI_DEV_HOST) ..."
env -u VITE_IPC_MOCK -u VITE_IPC_FIXTURES -u TAURI_DEV_HOST \
  node "$REPO_ROOT/node_modules/vite/bin/vite.js" --port "$PORT" --strictPort \
  >"$SMOKE_LOGS/vite.log" 2>&1 &
VITE_PID=$!

vite_ready=false
for ((i = 0; i < VITE_READY_TIMEOUT_S; i++)); do
  if curl -fsS "http://localhost:$PORT/" >/dev/null 2>&1; then
    vite_ready=true
    break
  fi
  kill -0 "$VITE_PID" 2>/dev/null || break # died early — the log has why
  sleep 1
done
if [[ "$vite_ready" != true ]]; then
  echo "FAIL: Vite did not become ready on $PORT in ${VITE_READY_TIMEOUT_S}s; log:" >&2
  tail -n 20 "$SMOKE_LOGS/vite.log" >&2 || true
  exit 1
fi
echo "[live] Vite ready on http://localhost:$PORT"

# --- Stage 5: the live walk, ONE D-Bus session ---------------------------

echo "[live] launching the live walk (timeout ${WALK_TIMEOUT_S}s) ..."
SESSION_STATUS=0
timeout "$WALK_TIMEOUT_S" dbus-run-session -- bash "$LIVE_DIR/live-walk.sh" \
  >"$SMOKE_LOGS/session.log" 2>&1 || SESSION_STATUS=$?
cat "$SMOKE_LOGS/session.log"
echo "[live] session rc=$SESSION_STATUS (the full log and the artifacts: $SCRATCH)"
exit "$SESSION_STATUS"
