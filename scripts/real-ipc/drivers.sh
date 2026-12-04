#!/usr/bin/env bash
# The real-IPC smoke driver library (T-538; DECISIONS.md D-472) — the
# reusable half of the session. Scenarios source it and call into it;
# every helper relies on the launcher's exported environment:
#
#   DISPLAY, SMOKE_SHOTS   — the Xvfb screen and the evidence directory
#   AT_SPI_BUS_ADDRESS     — the session's a11y bus (the web content tree)
#   SMOKE_DB               — the run's SQLite file (the app's own data dir)
#
# The DRIVING half is accessibility-based: the app's aria labels ARE the
# driver names (the a11y-drive helper walks the AT-SPI tree of the
# eunomia-sync application), so every interaction names its control.
# The frame grabs stay the visual evidence; the SQLite reads are the
# state oracle. Exit statuses are the contract: every helper answers 0
# on success and nonzero on failure, and every scenario gates on them
# (`set -e`). No helper greps-and-continue.

set -euo pipefail

A11Y_DRIVE="$SMOKE_REAL_IPC/a11y-drive.py"

# --- Driving (AT-SPI over the session's a11y bus) ---------------------------

# a11y args... -> the python driver's stdout; transient bus failures are
# retried on a fresh process (the bridge is busy right after a UI update).
a11y() {
  local out rc=0 attempt
  for attempt in 1 2 3; do
    out=$(python3 "$A11Y_DRIVE" "$@" 2>/dev/null) && rc=0 || rc=$?
    if ((rc != 3)); then
      break
    fi
    sleep 0.7
  done
  printf '%s\n' "$out"
  return "$rc"
}

a11y_wait() { # fragment [timeout-s] -> 0 when the name appears in the tree
  # Status semantics: rc 0 + FOUND = appeared; rc 1 = the driver's
  # NO MATCH (keep waiting); rc 3 = a transient hiccup (retry); any
  # other rc = a hard failure.
  local fragment=$1 timeout=${2:-10} out rc
  local deadline=$((SECONDS + timeout))
  while ((SECONDS < deadline)); do
    out=$(a11y find "$fragment" 2>/dev/null) && rc=0 || rc=$?
    if ((rc == 0)) && grep -q "FOUND" <<<"$out"; then
      return 0
    fi
    if ((rc != 0 && rc != 1 && rc != 3)); then
      echo "FAIL: the a11y oracle failed (rc $rc) while waiting for [$fragment]" >&2
      return 1
    fi
    sleep 1
  done
  echo "FAIL: [$fragment] never appeared in the tree in ${timeout}s" >&2
  return 1
}

a11y_wait_gone() { # fragment [timeout-s] -> 0 when the name LEAVES the tree
  # Status semantics: rc 0 + FOUND = still present (keep waiting);
  # rc 1 = the driver's NO MATCH = the element is GONE; rc 3 = a
  # transient bridge hiccup (retry); any other rc = a hard failure —
  # never "the element left" (rule 5).
  local fragment=$1 timeout=${2:-10} out rc
  local deadline=$((SECONDS + timeout))
  while ((SECONDS < deadline)); do
    out=$(a11y find "$fragment" 2>/dev/null) && rc=0 || rc=$?
    if ((rc == 1)); then
      return 0
    elif ((rc == 0)); then
      if ! grep -q "FOUND" <<<"$out"; then
        return 0
      fi
    elif ((rc != 3)); then
      echo "FAIL: the a11y oracle failed (rc $rc) while waiting for [$fragment] to leave the tree" >&2
      return 1
    fi
    sleep 1
  done
  echo "FAIL: [$fragment] never left the tree in ${timeout}s" >&2
  return 1
}

# The WebKitGTK a11y bridge flaps right after a UI update; the retries
# live INSIDE one python process now (a new process is a new bus
# connection, and the bridge degrades under many). One call per press,
# one outer re-attempt.
press_retry() { # mode name [index] -> 0 when pressed
  local mode=$1 name=$2 index=${3:-0} out rc=1 attempt
  for attempt in 1 2; do
    if [[ "$mode" == "exact" ]]; then
      out=$(a11y click_exact "$name") && rc=0 || rc=$?
    else
      out=$(a11y click_at "$name" "$index") && rc=0 || rc=$?
    fi
    if ((rc == 0)) && grep -q -- "-> True" <<<"$out"; then
      echo "  [a11y] $out"
      return 0
    fi
    sleep 1
  done
  echo "  [a11y] $out"
  echo "FAIL: the press on [$name] never landed" >&2
  return 1
}

click_name() { # fragment -> press the first accessible whose name matches
  press_retry contains "$1"
}

click_exact() { # name -> press the accessible whose name equals it
  press_retry exact "$1"
}

# click_name_at <fragment> <index> — the Nth match (0-based), for names
# that repeat (row-level controls carry the row title; the columns'
# cells repeat per instruction).
click_name_at() {
  press_retry contains "$1" "$2"
}

# set_text <fragment> <text> — replace a text entry's whole content
# through the a11y EditableText surface (no focus juggling, no typing).
set_text() {
  local out
  if ! out=$(a11y set_text "$1" "$2"); then
    echo "  [a11y] $out"
    echo "FAIL: set_text on [$1] refused" >&2
    return 1
  fi
  echo "  [a11y] $out"
  grep -q -- "-> True" <<<"$out"
}

# fill_field <fragment> <text> <old-length> — replace a text entry's
# whole content WITHOUT any modifier key and WITHOUT the Text read (the
# WebKitGTK bridge hangs on Text::get_text here): a11y focus, Home
# (caret to the start), the new text, then Delete over the old length
# (the staged value's known length). set_text (the EditableText SetValue)
# is tried first — the bridge refuses it on this box, the fallback is
# the working path.
fill_field() {
  local fragment=$1 text=$2 oldlen=${3:-0} out i
  if out=$(a11y set_text "$fragment" "$text"); then
    echo "  [a11y] $out"
    if grep -q -- "-> True" <<<"$out"; then
      return 0
    fi
  else
    echo "  [a11y] $out"
  fi
  if ! out=$(a11y focus "$fragment"); then
    echo "  [a11y] $out"
    echo "FAIL: the focus on [$fragment] refused" >&2
    return 1
  fi
  echo "  [a11y] $out"
  sleep 0.3
  xte "key Home"
  sleep 0.15
  xte "str $text"
  sleep 0.2
  for ((i = 0; i < oldlen; i++)); do xte "key Delete"; done
  sleep 0.2
  echo "  [a11y] filled [$fragment] (Home+type+Delete x$oldlen)"
}

# text_of <fragment> — the accessible's current text content (Text iface)
text_of() {
  a11y text "$1" | head -n 1
}

a11y_dump() { # -> the whole application tree (the step's DOM evidence)
  a11y dump
}

# --- Keyboard (XTEST; for dialog-level Escape/Enter where a named
# --- button is absent) -------------------------------------------------------

win_key() { # key... -> key presses; "ctrl+a" style combos use keydown/keyup
  local combo k base i
  local mods=()
  for combo in "$@"; do
    mods=()
    base="$combo"
    while [[ "$base" == *+* ]]; do
      k="${base%%+*}"
      base="${base#*+}"
      case "$k" in
        ctrl) mods+=("control_l") ;;
        shift) mods+=("shift_l") ;;
        alt) mods+=("alt_l") ;;
        *) echo "FAIL: unknown modifier '$k' in '$combo'" >&2; return 1 ;;
      esac
    done
    for k in "${mods[@]}"; do xte "keydown $k"; done
    xte "key $base"
    for ((i = ${#mods[@]} - 1; i >= 0; i--)); do xte "keyup ${mods[$i]}"; done
    sleep 0.15
  done
  sleep 0.1
}

# --- Evidence ---------------------------------------------------------------

shot() { # name -> save a full-screen grab as <name>.png in SMOKE_SHOTS
  local path="$SMOKE_SHOTS/$1.png" err i
  for i in 1 2 3; do
    err=$(ffmpeg -loglevel error -y -f x11grab -video_size 1440x900 \
      -i "$DISPLAY" -frames:v 1 "$path" 2>&1) && {
      echo "  [shot] $1"
      return 0
    }
    sleep 0.5
  done
  echo "FAIL: the grab for $1 failed: $err" >&2
  return 1
}

# ocr_region <image> <y> <h> [x w] — the tesseract reading of one
# horizontal band of a frame, optionally scoped to an x-window: the
# per-column form (T-554 — the matrix columns' sub-lines, where the
# read must name WHICH column carries a marking; the default x=0
# w=1440 is the full-width band the older callers use). The WebKitGTK
# a11y bridge on this box exposes only interactive elements and
# headings — plain <span>/<p> text carries no accessible name (the
# T-540 development probes; the D-472 warning strip was the first
# sighting) — so the UI's own TEXT claims (the k-of-N region, the
# dialog tables' rows, the alert's field rows) are read from the frame
# grabs by OCR: the automated read of the visual evidence. STATE
# oracles stay the database and the file system; the OCR never
# substitutes for one (D-472 lesson 2's line held).
ocr_region() { # image y h [x w] -> the band's text on stdout (newlines folded)
  local image=$1 y=$2 h=$3 x=${4:-0} w=${5:-1440} out rc=0
  local crop="$SMOKE_SCRATCH/.ocr-crop.png"
  if ! ffmpeg -loglevel error -y -i "$image" \
    -vf "crop=${w}:${h}:${x}:${y},scale=$((w * 3)):$((h * 3)):flags=neighbor" \
    "$crop" >/dev/null 2>&1; then
    echo "FAIL: the OCR crop of $image failed" >&2
    return 1
  fi
  out=$(tesseract "$crop" stdout --psm 6 2>/dev/null | tr '\n' ' ') || rc=$?
  if ((rc != 0)); then
    echo "FAIL: the OCR read of $image (band $y+$h) failed (rc $rc)" >&2
    return "$rc"
  fi
  printf '%s ' "$out"
  return 0
}


# --- Reads over the live database -------------------------------------------

db() { # sql -> stdout (a read over the app's live WAL database)
  sqlite3 "$SMOKE_DB" "$1"
}

db_scalar() { # sql -> the single value (fails loudly when the query is empty)
  local got
  got=$(db "$1")
  if [[ -z "$got" ]]; then
    echo "FAIL: the query returned nothing: $1" >&2
    return 1
  fi
  printf '%s' "$got"
}

# --- Assertions (each failure is a real nonzero exit) ------------------------

assert_eq() { # got want what
  if [[ "$1" != "$2" ]]; then
    echo "FAIL: $3: got [$1] want [$2]" >&2
    return 1
  fi
  echo "  ok: $3"
}

assert_contains() { # haystack needle what
  if ! grep -qF -- "$2" <<<"$1"; then
    echo "FAIL: $3: the text does not contain [$2]" >&2
    return 1
  fi
  echo "  ok: $3"
}

assert_not_contains() { # haystack needle what
  if grep -qF -- "$2" <<<"$1"; then
    echo "FAIL: $3: the text must not contain [$2]" >&2
    return 1
  fi
  echo "  ok: $3"
}

assert_file_contains() { # path needle what
  if ! grep -qF -- "$2" "$1"; then
    echo "FAIL: $3: $1 does not contain [$2]" >&2
    return 1
  fi
  echo "  ok: $3"
}

# wait_until <timeout-s> <poll-s> <command...> — run the command until it
# answers 0 or the deadline passes; the last status is the helper's.
wait_until() {
  local timeout=$1 poll=$2
  shift 2
  local deadline=$((SECONDS + timeout))
  while true; do
    if "$@" >/dev/null 2>&1 </dev/null; then
      return 0
    fi
    ((SECONDS < deadline)) || return 1
    sleep "$poll"
  done
}
