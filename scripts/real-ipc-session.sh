#!/usr/bin/env bash
# The port-isolated real-IPC smoke session (T-538; DECISIONS.md D-472) —
# the scripted form of T-513's ad-hoc pass (D-466): ONE synchronous call
# that builds the dev binary against a dedicated Vite port, stages the
# scenario world, runs the app under its own Xvfb display and private
# D-Bus session, walks the scenario's checklist steps, and stops
# everything in the same call. Nothing outlives the call.
#
# Why the port is a build flag: the dev binary resolves its app URL from
# the devUrl embedded at compile time (tauri 2.12.6 manager/mod.rs:347;
# TAURI_CONFIG merges at macro expansion, tauri-codegen 2.7.5
# lib.rs:86-91; the rebuild trigger is tauri-build's
# rerun-if-env-changed, lib.rs:668). The dedicated port (default 1429,
# next-free fallback) never collides with the mock servers' 1420 — the
# shared port whose foreign occupancy refused one T-513 run (D-466).
#
# Data and bus isolation (D-472 readings 2-3): the app runs with an
# isolated XDG_DATA_HOME (the data dir is app_local_data_dir =
# $XDG_DATA_HOME/pro.yepbro.eunomiasync, dirs 6.0.0 lib.rs:119-135) and
# inside dbus-run-session, so a running user instance cannot absorb the
# launch (tauri-plugin-single-instance 2.5.5 registers its name on the
# session bus, platform_impl/linux.rs:49-58) and the user's own data
# directory is never touched.
#
# Driving (D-472 reading 4, the run's correction): the scenario drives
# the app through its OWN accessibility tree (AT-SPI over the session
# bus, the WebKitGTK web content exposed by name) — the a11y names are
# the app's aria labels, so every interaction is by name, not by blind
# coordinates. The scenario's `run` hook executes INSIDE the same
# dbus-run-session as the app (the a11y bus is the session's); the
# launcher hands it AT_SPI_BUS_ADDRESS. The Xvfb frame grabs stay the
# visual evidence.
#
# Usage:
#   scripts/real-ipc-session.sh <scenario-script>
#
# The scenario contract (a bash script, two subcommands):
#   <scenario> stage   — runs in the repo root BEFORE any launch; the
#                        launcher exports SMOKE_* variables and the
#                        script prepares the scratch (repos, migrations,
#                        seed SQL). Wipes and rebuilds its scratch. May
#                        write a positive integer to
#                        <scratch>/launches to declare a multi-launch
#                        session (see "Launches" above).
#   <scenario> run     — runs INSIDE the session: DISPLAY points at the
#                        Xvfb screen, AT_SPI_BUS_ADDRESS at the session's
#                        a11y bus, the app window is up, and SMOKE_LAUNCH
#                        names the 1-based launch this call drives; the
#                        driver library walks the checklist steps. Its
#                        exit status is that launch's verdict.
#
# Other environment:
#   SMOKE_PORT       — first port to try (default 1429; falls back to
#                      the next free ports).
#   SMOKE_DISPLAY    — first Xvfb display number (default 99; falls
#                      back upward past stale lock files).
#   SMOKE_SCRATCH    — scratch root (default
#                      <repo>/target/real-ipc-smoke/<scenario-basename>).
#
# Launches (T-551): the default session is ONE app launch (the T-538
# contract every existing scenario runs under). A scenario whose
# branches need a SECOND app launch — §9.4's confirm arm (the app's
# own exit mid-run) and the cold-start reads that follow a restart —
# declares it in its `stage` hook by writing a positive integer to
# <scratch>/launches (the scenario owns its restart story, not the
# caller's command line). The session then relaunches the app that
# many times INSIDE the one Vite/Xvfb/D-Bus session: each launch
# re-runs the readiness gates (the window, the non-blank frame, the
# F5 re-arm) and calls the scenario's `run` hook with SMOKE_LAUNCH
# (1-based) in the environment — the first launch's world IS the
# second's, because the whole carry-over is the DISK state (the
# database, the repos) the restart survives on; nothing in-memory
# persists across the launches (the app process fully dies between
# them, by its own confirmed exit or by the launcher's kill). The
# app's own exit code lands in <logs>/app-exit-<n>.txt when a launch
# ended by the app's own exit; a launch the launcher had to kill
# writes nothing (the kill is the launcher's act, not the app's). A
# natural exit with a NONZERO code fails the session (named on
# stderr): the app crashed, and no scenario verdict may read green
# over that. A stale <scratch>/launches from an earlier run is
# cleared before the stage hook, so a scenario that stops declaring
# cannot inherit the previous count.
#
# Exit status: nonzero if ANY launch's `run` failed (the first
# failing launch's status wins) or if any launch's app crashed on
# its own; every launcher stage before the launches gates on its own
# command's real exit code (a build failure, a preflight timeout or a
# readiness failure exits nonzero and names the stage).

set -euo pipefail

# --- Launcher-side constants ------------------------------------------------

APP_IDENTIFIER="pro.yepbro.eunomiasync"
VITE_READY_TIMEOUT_S=60
APP_READY_TIMEOUT_S=90
APP_READY_ATTEMPTS=3 # the blank-webview re-arm budget (D-466 follow-up 4)
FRAME_BLANK_BYTES=16 # a uniform frame has 1 distinct byte; UI has hundreds

if [[ $# -ne 1 ]]; then
  echo "usage: $0 <scenario-script> (see the header for the contract)" >&2
  exit 1
fi

REPO_ROOT=$(git rev-parse --show-toplevel)
cd "$REPO_ROOT"

# The dependency preflight: every stage names its failures, and a
# missing tool would otherwise fail mid-stage with a raw error.
for tool in git cargo node curl Xvfb xdpyinfo xwininfo ffmpeg xte \
  sqlite3 gdbus dbus-run-session python3; do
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
if ! command -v tesseract >/dev/null 2>&1; then
  echo "FAIL: the preflight stage: tesseract is missing (the drivers' OCR reads of the frame evidence)" >&2
  exit 1
fi

SCENARIO=$1
if [[ ! -f "$SCENARIO" ]]; then
  echo "FAIL: the scenario script does not exist: $SCENARIO" >&2
  exit 1
fi
SCENARIO=$(readlink -f "$SCENARIO")
SCENARIO_NAME=$(basename "$SCENARIO" .sh)

# --- The scratch and the exported SMOKE_* surface ---------------------------

SCRATCH="${SMOKE_SCRATCH:-$REPO_ROOT/target/real-ipc-smoke/$SCENARIO_NAME}"
mkdir -p "$SCRATCH"
SCRATCH=$(readlink -f "$SCRATCH")
# The stage hook wipes its scratch wholesale — the scratch must stay
# inside the repo's gitignored target/ (an operator override pointing
# anywhere else would rm -rf that tree).
case "$SCRATCH" in
"$REPO_ROOT"/target/real-ipc-smoke/*) ;;
*)
  echo "FAIL: SMOKE_SCRATCH must stay under $REPO_ROOT/target/real-ipc-smoke/" >&2
  exit 1
  ;;
esac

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
rm -f "$SCRATCH/frame.png" "$SCRATCH/frame.raw" "$SCRATCH/launches"

# --- Stage 1: the port (free before anything else runs) ---------------------

want_port() { # port -> 0 if free
  ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
}

PORT="${SMOKE_PORT:-1429}"
PORTFound=""
for ((p = PORT; p < PORT + 20; p++)); do
  if want_port "$p"; then PORTFound="$p"; break; fi
done
if [[ -z "$PORTFound" ]]; then
  echo "FAIL: no free port in ${PORT}..$((PORT + 19))" >&2
  exit 1
fi
PORT=$PORTFound
export SMOKE_PORT="$PORT"
echo "[real-ipc] port: $PORT (free; 1420 stays with the mock servers)"

# --- Stage 2: the binary against the dedicated port -------------------------

export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}"
echo "[real-ipc] building the dev binary with devUrl=http://localhost:$PORT ..."
TAURI_CONFIG="{\"build\":{\"devUrl\":\"http://localhost:$PORT\"}}" \
  cargo build --bin eunomia-sync

# --- Stage 3: the scenario's stage hook (repos, migrations, seed) -----------

echo "[real-ipc] staging the scenario world ..."
"$SCENARIO" stage

# --- Stage 3b: the scenario's launch declaration (T-551) ---------------------

# The stage hook may declare a multi-launch session (see the header's
# "Launches" paragraph). The default is one launch — the T-538
# contract every existing scenario runs under. The declaration is a
# file, not a caller's env var, on purpose: the invocation stays the
# wave's one command, and the scenario (the thing that knows its
# branches need a restart) owns the count — a run hook that expects a
# second launch asserts the declaration itself, so a stage that
# forgot it cannot pass green over one launch.
LAUNCHES=1
if [[ -f "$SCRATCH/launches" ]]; then
  LAUNCHES=$(head -n 1 "$SCRATCH/launches")
  if [[ ! "$LAUNCHES" =~ ^[1-9][0-9]*$ ]]; then
    echo "FAIL: the scenario's launch declaration is not a positive integer: [$LAUNCHES]" >&2
    exit 1
  fi
fi
echo "[real-ipc] launches: $LAUNCHES (the scenario's declaration; 1 is the default)"

# --- Stage 4: the Xvfb display ----------------------------------------------

DISPLAY_NUM="${SMOKE_DISPLAY:-99}"
XVFB_PID=""
for ((d = DISPLAY_NUM; d < DISPLAY_NUM + 10; d++)); do
  if [[ -e "/tmp/.X$d-lock" ]]; then continue; fi
  Xvfb :"$d" -screen 0 1440x900x24 -nolisten tcp >"$SMOKE_LOGS/xvfb.log" 2>&1 &
  XVFB_PID=$!
  sleep 0.5
  if DISPLAY=":$d" xdpyinfo >/dev/null 2>&1; then DISPLAY_NUM=$d; break; fi
  kill "$XVFB_PID" 2>/dev/null || true
  wait "$XVFB_PID" 2>/dev/null || true
  XVFB_PID=""
done
if [[ -z "$XVFB_PID" ]]; then
  echo "FAIL: no free Xvfb display from $DISPLAY_NUM" >&2
  exit 1
fi
export DISPLAY=":$DISPLAY_NUM"
export SMOKE_DISPLAY="$DISPLAY_NUM"
echo "[real-ipc] display: :$DISPLAY_NUM (Xvfb pid $XVFB_PID)"

# --- Cleanup: everything stops in this call ---------------------------------

VITE_PID=""
cleanup() {
  local code=$? app_pid
  # The app lives inside the foreground dbus-run-session — the trap
  # cannot reach it through a child pid, so the inner script's pidfile
  # (the app's own pid) is the handle.
  if [[ -f "$SMOKE_LOGS/app.pid" ]]; then
    app_pid=$(cat "$SMOKE_LOGS/app.pid" 2>/dev/null || true)
    [[ -n "$app_pid" ]] && kill "$app_pid" 2>/dev/null || true
  fi
  [[ -n "$VITE_PID" ]] && kill "$VITE_PID" 2>/dev/null || true
  [[ -n "$VITE_PID" ]] && wait "$VITE_PID" 2>/dev/null || true
  [[ -n "$XVFB_PID" ]] && kill "$XVFB_PID" 2>/dev/null || true
  [[ -n "$XVFB_PID" ]] && wait "$XVFB_PID" 2>/dev/null || true
  exit "$code"
}
trap cleanup EXIT
rm -f "$SMOKE_LOGS/app.pid"

# --- Stage 5: Vite, without any mock env ------------------------------------

echo "[real-ipc] starting Vite (no VITE_IPC_MOCK / VITE_IPC_FIXTURES / TAURI_DEV_HOST) ..."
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
echo "[real-ipc] Vite ready on http://localhost:$PORT"

# --- Stage 6: the session — app + readiness + scenario, ONE D-Bus session ---

# The inner script runs under dbus-run-session so the app and the
# scenario share the session bus (the a11y bus lives there) and the
# single-instance handoff stays scoped to it (D-472 reading 3). Since
# T-551 it owns the LAUNCH LOOP: the app starts once per declared
# launch, each launch re-runs the readiness gates and the scenario's
# `run` hook (SMOKE_LAUNCH names the 1-based launch), and the app
# ends — by its own exit (the code recorded) or by the launcher's
# kill — before the next launch starts. Nothing in-memory persists
# across the launches; the world that survives is the disk state.
export SMOKE_SESSION_INNER="$SCRATCH/session-inner.sh"
cat >"$SMOKE_SESSION_INNER" <<INNER
#!/usr/bin/env bash
set -euo pipefail
export DISPLAY="$DISPLAY" GDK_BACKEND=x11 SMOKE_PORT="$PORT"
# The a11y bus address the drivers read the web content tree through.
ADDR=\$(gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus \\
  --method org.a11y.Bus.GetAddress 2>/dev/null || true)
export AT_SPI_BUS_ADDRESS=\$(sed -n "s/^.*'unix:path=\([^',]*\).*\$/unix:path=\1/p" <<<"\$ADDR")

window_id() {
  xwininfo -root -tree 2>/dev/null |
    grep '"EunomiaSync"' | grep -oE '\b0x[0-9a-f]+' | head -n 1
}
grab_frame() {
  ffmpeg -loglevel error -y -f x11grab -video_size 1440x900 -i "\$DISPLAY" \\
    -frames:v 1 "\$1"
}
frame_bytes() {
  ffmpeg -loglevel error -y -i "\$1" -vf "format=gray,scale=64x64" \\
    -f rawvideo "$SCRATCH/frame.raw"
  LC_ALL=C fold -w1 "$SCRATCH/frame.raw" | LC_ALL=C sort -u | wc -l
}

# launch_app <n> — the app up and ready for launch n: the process,
# the window, and a rendered frame (the blank-frame re-arm included).
launch_app() {
  local launch=\$1 log="$SMOKE_LOGS/app-\$launch.log"
  export SMOKE_LAUNCH="\$launch"
  XDG_DATA_HOME="$SMOKE_DATA" "$SMOKE_BIN" >"\$log" 2>&1 &
  APP_PID=\$!
  echo "\$APP_PID" > "$SMOKE_LOGS/app.pid"
  sleep 1
  if ! kill -0 "\$APP_PID" 2>/dev/null; then
    echo "FAIL: the app exited at launch \$launch; log:" >&2
    tail -n 20 "\$log" >&2 || true
    exit 1
  fi
  echo "[real-ipc] app launch \$launch (pid \$APP_PID)"

  local window_up=false WIN_ID
  for ((i = 0; i < $APP_READY_TIMEOUT_S; i++)); do
    WIN_ID=\$(window_id || true)
    if [[ -n "\$WIN_ID" ]]; then window_up=true; break; fi
    kill -0 "\$APP_PID" 2>/dev/null || break
    sleep 1
  done
  if [[ "\$window_up" != true ]]; then
    echo "FAIL: no app window in ${APP_READY_TIMEOUT_S}s at launch \$launch; app log:" >&2
    tail -n 20 "\$log" >&2 || true
    kill "\$APP_PID" 2>/dev/null || true
    exit 1
  fi
  echo "[real-ipc] window mapped: \${WIN_ID#0x}"

  local blank_retries=0 ready=false deadline COUNT
  for ((attempt = 1; attempt <= $APP_READY_ATTEMPTS; attempt++)); do
    deadline=\$((SECONDS + $APP_READY_TIMEOUT_S))
    while ((SECONDS < deadline)); do
      if grab_frame "$SCRATCH/frame.png"; then
        COUNT=\$(frame_bytes "$SCRATCH/frame.png")
        if ((COUNT >= $FRAME_BLANK_BYTES)); then ready=true; break; fi
      fi
      sleep 2
    done
    [[ "\$ready" == true ]] && break
    if ((attempt < $APP_READY_ATTEMPTS)); then
      blank_retries=\$((blank_retries + 1))
      echo "[real-ipc] blank frame at launch \$launch — the F5 re-arm (attempt \$attempt/$APP_READY_ATTEMPTS)"
      xte "key F5"
    fi
  done
  if [[ "\$ready" != true ]]; then
    echo "FAIL: the frame stayed blank after $APP_READY_ATTEMPTS attempts at launch \$launch" >&2
    cp "$SCRATCH/frame.png" "$SMOKE_SHOTS/failed-blank-\$launch.png" 2>/dev/null || true
    kill "\$APP_PID" 2>/dev/null || true
    exit 1
  fi
  if ((blank_retries > 0)); then
    echo "[real-ipc] the frame went non-blank after \$blank_retries F5 re-arm(s) at launch \$launch"
  fi
  echo "[real-ipc] app launch \$launch ready"
}

# end_app <n> — the launch's end. A launch whose app died on its own
# (§9.4's confirmed exit is the walked case) records the app's own
# exit code in <logs>/app-exit-<n>.txt; a launch still alive ends by
# the launcher's kill and records nothing — the kill is the
# launcher's act, not the app's answer. A natural exit with a
# NONZERO code is a session failure named on stderr (the app crashed
# after its run hook's verdict — the verdict alone must not read
# green over it).
end_app() {
  local launch=\$1 code
  if kill -0 "\$APP_PID" 2>/dev/null; then
    kill "\$APP_PID" 2>/dev/null || true
    wait "\$APP_PID" 2>/dev/null || true
    echo "[real-ipc] app launch \$launch ended by the launcher's kill"
  else
    code=0
    wait "\$APP_PID" 2>/dev/null || code=\$?
    printf '%s\n' "\$code" > "$SMOKE_LOGS/app-exit-\$launch.txt"
    echo "[real-ipc] app launch \$launch exited on its own (code \$code)"
    if ((code != 0)); then
      echo "FAIL: app launch \$launch exited on its own with code \$code (a crash, not the scenario's verdict)" >&2
      if ((OVERALL == 0)); then OVERALL=1; fi
    fi
  fi
}

OVERALL=0
for ((launch = 1; launch <= $LAUNCHES; launch++)); do
  launch_app "\$launch"
  RUN_STATUS=0
  "$SCENARIO" run || RUN_STATUS=\$?
  if ((RUN_STATUS == 0)); then
    echo "[real-ipc] scenario launch \$launch PASS"
  else
    echo "[real-ipc] scenario launch \$launch FAIL (exit \$RUN_STATUS)"
    if ((OVERALL == 0)); then OVERALL=\$RUN_STATUS; fi
  fi
  end_app "\$launch"
  if ((launch < $LAUNCHES)); then
    sleep 1 # the bus releases the dead app's single-instance name
  fi
done
exit "\$OVERALL"
INNER
chmod +x "$SMOKE_SESSION_INNER"

echo "[real-ipc] launching the session ..."
# The overall bound: a hung scenario cannot outlive the call (the
# SIGTERM reaches dbus-run-session, whose exit takes the bus and the
# app with it; the trap stops Vite and Xvfb).
SESSION_STATUS=0
timeout 3600 dbus-run-session -- bash "$SMOKE_SESSION_INNER" || SESSION_STATUS=$?

exit "$SESSION_STATUS"
