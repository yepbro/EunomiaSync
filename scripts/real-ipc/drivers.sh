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

# field_value <fragment> — the entry's current text content (the Text
# iface's explicit-count read — D-472 lesson 3's working form; the
# naive get_text(0, -1) hangs the bridge, this one does not), the
# comparison-grade read for the fill verification below. The call is
# bounded by timeout(1): a hung bridge reads as a failed read
# (rc 124), never as a hung scenario. NO MATCH (rc 1) and the
# driver's own TEXT READ FAILED line (rc 4 — the Text iface refused)
# are FAILED reads — the caller never compares a driver verdict line
# as a value, and an empty content (rc 0) stays distinguishable from
# a broken read. No transient retry here: the `text` subcommand
# absorbs its own bus hiccups inside one process (find_with_retry)
# and only ever answers 0/1/4 — the outer fill loop re-drives a
# hiccup via its next attempt.
field_value() { # fragment -> content on stdout; nonzero on a failed read
  local out rc=0
  out=$(timeout 10 python3 "$A11Y_DRIVE" text "$1" 2>/dev/null) && rc=0 || rc=$?
  printf '%s\n' "$out"
  return "$rc"
}

# fill_field_once <fragment> <text> <length> — ONE fill attempt, the
# original T-538 path: a11y focus, Home (caret to the start), the new
# text, then Delete over the given length. set_text (the EditableText
# SetValue) is tried first — the bridge refuses it on this box, the
# fallback is the working path. The length-delete is exact over ANY
# current content: the inserted text lands before it and the Deletes
# remove exactly <length> characters after the insertion point. The
# xte steps' failures are gated explicitly (the wrapper calls this in
# a || list, where errexit is suspended — an unchecked xte would
# return 0 past a dead keyboard; the gates keep the old set -e
# behavior: a failed keystroke fails the attempt).
fill_field_once() {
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
  xte "key Home" || {
    echo "FAIL: the Home keypress on [$fragment] failed (xte)" >&2
    return 1
  }
  sleep 0.15
  xte "str $text" || {
    echo "FAIL: the typing on [$fragment] failed (xte)" >&2
    return 1
  }
  sleep 0.2
  for ((i = 0; i < oldlen; i++)); do
    xte "key Delete" || {
      echo "FAIL: a Delete keypress on [$fragment] failed (xte)" >&2
      return 1
    }
  done
  sleep 0.2
  echo "  [a11y] filled [$fragment] (Home+type+Delete x$oldlen)"
}

# fill_field <fragment> <text> <old-length> — replace a text entry's
# whole content and PROVE what landed (T-567): after the fill the
# field's value is read back (field_value — the machine oracle) and
# compared against the typed string. A mismatch — the xte flake class
# (a doubled keystroke, the D-475/D-490 recorded doubled dot) — is
# repaired by re-filling over the CURRENT content's own read-back
# length (the length-delete is exact over any content, so one re-fill
# lands the typed string exactly), bounded to three attempts; then the
# honest FAIL names its class: a read succeeded at least once — the
# value never verified, got and want named; no read ever succeeded —
# the last rc. The callers' contract is unchanged: the signature, the
# set_text-first order and the keyboard fallback are the original
# path — the verification only turns a silent misfill into a named
# failure at its own step.
fill_field() {
  local fragment=$1 text=$2 oldlen=${3:-0}
  local attempt got rc=0 len_for_delete=$oldlen read_ok=0
  for ((attempt = 1; attempt <= 3; attempt++)); do
    fill_field_once "$fragment" "$text" "$len_for_delete" || return 1
    rc=0
    got=$(field_value "$fragment") || rc=$?
    if ((rc == 0)); then
      read_ok=1
      if [[ "$got" == "$text" ]]; then
        echo "  [a11y] verified [$fragment]: the read-back matches (attempt $attempt)"
        return 0
      fi
      echo "  [a11y] read-back mismatch on [$fragment] (attempt $attempt): got [$got] want [$text]; re-filling over length ${#got}"
      len_for_delete=${#got}
    else
      echo "  [a11y] the read-back read failed on [$fragment] (attempt $attempt, rc $rc); re-filling, the read is re-tried"
    fi
  done
  if ((read_ok == 1)); then
    echo "FAIL: fill_field [$fragment]: the typed value did not verify in 3 attempts: got [$got] want [$text]" >&2
  else
    echo "FAIL: fill_field [$fragment]: the read-back read never succeeded in 3 attempts (last rc $rc)" >&2
  fi
  return 1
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
