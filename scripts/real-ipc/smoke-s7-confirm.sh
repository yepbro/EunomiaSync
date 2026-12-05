#!/usr/bin/env bash
# S7's §9.4 CONFIRM arm and the mid-run Cancel walk, in the real
# desktop app (T-551; the scenario runs INSIDE the session launcher
# scripts/real-ipc-session.sh — the T-538 form, D-472 — over the
# launcher's TWO-LAUNCH session, D-495: the stage declares "2"
# launches, the first walks the two mid-run controls and ends by the
# app's OWN exit (the §9.4 confirmed exit), the second walks the
# next-startup recovery over the SAME world — the disk state (the
# database, the repos) is the whole carry-over, which is exactly the
# real restart's).
#
# The card's pending halves (docs/manual-smoke.md, S7's entry):
#   1. The mid-run Cancel control (the T-552 follow-up's folded
#      obligation, D-488): the click lands before the backups — the
#      cancel point's ONE consultation sits between phase 1 and phase
#      2 (commands.rs "Step 4 — the cancel check point"), so the
#      click must land inside phase 0's build or phase 1 — and the
#      run answers the aborted summary: the journal bracket
#      sync.run_started (info/ok) closed by sync.run_cancelled
#      (info/skipped), the Activity window shows the bracket, no
#      summary window opens (the D-409 gate), no target file changed,
#      no backup, and the columns' in-run markings clear with the
#      flag.
#   2. The §9.4 CONFIRM arm: close the window mid-run (the ask fires
#      with both arms; the CANCEL arm is D-475's walked half) and
#      CONFIRM — the app exits on its own (exit code 0, recorded by
#      the launcher), the run row is left `running` (the corpse; the
#      close lands in the run's phase-2 window, with no write in
#      flight, so the exit is instant and the corpse is
#      deterministic), and the NEXT startup's crash-recovery sweep
#      marks the run `interrupted` (§9.4's recovery paragraph): the
#      row, the sync.run_interrupted journal entry, the log line, and
#      the per-project rows/stamps exactly as the exit left them.
#
# The world (stage): eight scheme-A projects p1..p8, each assigned
# the same 200 instructions whose Main variants are one shared ~256
# KB ASCII block (the §6.9/DB-006 cap is 262144 characters per
# variant — the migrations' own CHECK; the block is seeded through
# the sqlite3 CLI's readfile()+CAST, verified at the installed
# 3.46.1: the column reads back typeof 'text'), plus a ~300 MB
# hand-written target file each. The body size gives phase 0's build
# its tens-of-seconds window (the Cancel click's landing zone — the
# cancel point's one consultation sits after phase 1), and the big
# existing files give phase 2 its own seconds-long window: the
# confirmed close lands right after the phase-0 commit (the run row
# exists) and the app exits there — with no write in flight the exit
# is instant, and the corpse row is DETERMINISTIC (a close landing
# inside phase 3 instead was observed flaky: the per-write progress
# events churn the WebKitGTK a11y bridge hard enough that the
# confirm click's own processing can be delayed past the run's
# finish — the dev runs recorded both outcomes; the phase-2 landing
# removes the dependence). The trade, walked honestly: a pre-written
# file trips the columns' "modified externally" marking, which
# outranks the in-run marking by D-488's own precedence — the Cancel
# walk observes THAT marking (the precedence rule live), and the
# in-run marking's own render stays D-488's component-level pin.
#
# The driving is accessibility-based (the app's aria labels; the
# window close is the WM_DELETE_WINDOW protocol message itself —
# scripts/real-ipc/wm-close.py, the only synthetic X11 event GTK
# honors by contract). The oracles: the live database (the run row,
# the per-project rows, the journal, the stamps, the backup records),
# the files on disk, the app's own file log, the launcher's app-exit
# record, and the frame grabs and tree dumps in SMOKE_SHOTS. The
# Activity window's rows and the columns' in-run marking sub-lines
# are table/span text the bridge names not at all (D-475 lesson 7 —
# the role="img" marking span carries no bridge name either) — both
# are read from the frames by OCR; the counter pill is a button and
# reads in the tree.
#
# Exit status: 0 — every half above observed; nonzero — the failed
# step named on stderr, the tree dumps and frames stay in SMOKE_SHOTS.

set -euo pipefail

case "${1:-}" in
stage) ;;
run) ;;
*)
  echo "usage: $0 stage|run (the session launcher's contract)" >&2
  exit 1
  ;;
esac

BIG_TXT="$SMOKE_SCRATCH/big-block.txt" # one 256 KB block, reused by every instruction
BLOCKS=200 # instructions per project's body (the §6.9 cap is 262144 chars per block)
PROJECT_IDS=(019b0000-0000-7000-8000-000000000p01
  019b0000-0000-7000-8000-000000000p02
  019b0000-0000-7000-8000-000000000p03
  019b0000-0000-7000-8000-000000000p04
  019b0000-0000-7000-8000-000000000p05
  019b0000-0000-7000-8000-000000000p06
  019b0000-0000-7000-8000-000000000p07
  019b0000-0000-7000-8000-000000000p08)
N=8

# A stage-side read helper (the seed's own db_scalar lives in the
# drivers, which the stage hook never sources).
db_seed_scalar() {
  sqlite3 "$SMOKE_DB" "$1"
}

if [[ "${1:-}" == "stage" ]]; then
  # --- The world: sixteen projects, each body = 200 shared blocks ------
  source "$SMOKE_REAL_IPC/seed.sh"
  stage_dirs
  local_p=1
  for id in "${PROJECT_IDS[@]}"; do
    make_repo "$SMOKE_REPOS/p$local_p"
    local_p=$((local_p + 1))
  done
  apply_migrations
  # One ~256 KB ASCII block (§6.9/DB-006's own cap: the variant text
  # is at most 262144 characters — the migrations' CHECK), seeded
  # through the sqlite3 CLI's readfile()+CAST and reused by all
  # BLOCKS instructions: each project's built body is then ~52 MB of
  # text, the size the mid-run window needs. Plain ASCII, no quotes —
  # the readfile() seed needs no SQL quoting at all.
  python3 - "$BIG_TXT" <<'PYEOF'
import sys

target = 262000
line = "big line {:08d}\n"
batch = []
pending = 0
flushed = 0
n = 0
with open(sys.argv[1], "w", encoding="ascii") as handle:
    while flushed + pending < target:
        text = line.format(n)
        n += 1
        batch.append(text)
        pending += len(text)
        if len(batch) >= 10_000:
            chunk = "".join(batch)
            handle.write(chunk)
            flushed += len(chunk)
            batch = []
            pending = 0
    # The exact cap: the §6.9 CHECK counts characters, so the block
    # must not overshoot the 10k-line batch boundary.
    if pending > 0:
        handle.write("".join(batch)[: target - flushed])
PYEOF
  BLOCK_BYTES=$(stat -c%s "$BIG_TXT")
  # Rule 2's own check: the readfile seed must read back as TEXT (the
  # app's snapshot reads the column as a String — a BLOB would refuse
  # at the first launch, not at the seed).
  seed_sql "
    INSERT INTO instruction_variants (id, instruction_id, name, content, is_main, state, created_at, updated_at)
    VALUES ('019b0000-0000-7000-8000-0000000000v1', 'probe', 'Main', CAST(readfile('$BIG_TXT') AS TEXT), 1, 'active', '$TS', '$TS');
  "
  if [[ "$(db_seed_scalar "SELECT typeof(content) FROM instruction_variants WHERE instruction_id='probe';")" != "text" ]]; then
    echo "FAIL: the big block did not seed as TEXT (readfile/CAST)" >&2
    exit 1
  fi
  seed_sql "DELETE FROM instruction_variants WHERE instruction_id='probe';"
  # The BLOCKS instructions: batched INSERTs (the seed_sql carrier is
  # one argv — 128 KB per argument is the kernel's own bound).
  for batch_start in $(seq 1 50 $BLOCKS); do
    sql=""
    i=$batch_start
    while ((i < batch_start + 50 && i <= BLOCKS)); do
      iid=$(printf '019b0000-0000-7000-8000-%012d' "$i")
      vid=$(printf '019b0000-0000-7000-8001-%012d' "$i")
      sql+="INSERT INTO library_items (id, kind, position, heading_level, title, state, created_at, updated_at)
            VALUES ('$iid', 'instruction', $i, NULL, 'Big $i', 'active', '$TS', '$TS');
            INSERT INTO instruction_variants (id, instruction_id, name, content, is_main, state, created_at, updated_at)
            VALUES ('$vid', '$iid', 'Main', CAST(readfile('$BIG_TXT') AS TEXT), 1, 'active', '$TS', '$TS');"
      i=$((i + 1))
    done
    seed_sql "$sql"
  done
  seeded=$(db_seed_scalar "SELECT COUNT(*) FROM instruction_variants WHERE length(content) = $BLOCK_BYTES;")
  if [[ "$seeded" != "$BLOCKS" ]]; then
    echo "FAIL: the big-block instructions did not seed (got $seeded of $BLOCKS at the full block size)" >&2
    exit 1
  fi
  # The projects and their assignments (every project carries every
  # instruction — the body is the same 200 blocks each).
  seed_projects=""
  local_p=1
  for id in "${PROJECT_IDS[@]}"; do
    seed_projects+="
      ('$id', '$SMOKE_REPOS/p$local_p', '$SMOKE_REPOS/p$local_p', 'p$local_p', 'P$local_p', 'red', '',
       'active', 'manual', $local_p, 'A', 'AGENTS.md', 0, 'end', 0, 'end', NULL, NULL, '$TS', '$TS', NULL),"
    # The hand-written pre-run file (~300 MB of ASCII lines): phase 2
    # copies and hashes it for every project, which holds the run for
    # the seconds the confirmed close needs AFTER the phase-0 commit
    # (the run row exists by then) and BEFORE any write — the exit is
    # instant there, so the corpse row is deterministic. The trade,
    # recorded in the header: a pre-written file trips the columns'
    # "modified externally" marking, which outranks the in-run
    # marking (D-488's precedence) — the Cancel walk observes THAT
    # marking instead, the precedence walked live.
  python3 - "$SMOKE_REPOS/p$local_p/AGENTS.md" <<'PYEOF'
import sys

target = 300 * 1024 * 1024
line = "hand-written line {:08d}\n"
batch = []
pending = 0
flushed = 0
n = 0
with open(sys.argv[1], "w", encoding="ascii") as handle:
    while flushed + pending < target:
        text = line.format(n)
        n += 1
        batch.append(text)
        pending += len(text)
        if len(batch) >= 100_000:
            chunk = "".join(batch)
            handle.write(chunk)
            flushed += len(chunk)
            batch = []
            pending = 0
    if pending > 0:
        handle.write("".join(batch)[: target - flushed])
PYEOF
    local_p=$((local_p + 1))
  done
  seed_sql "
    INSERT INTO projects (id, path, path_key, name, label, color, description, state, added_via, sort_order,
                          scheme, base_name, extra_local_enabled, extra_local_position,
                          extra_project_enabled, extra_project_position, last_synced_at, last_synced_hash,
                          created_at, updated_at, archived_at)
    VALUES ${seed_projects%,};
  "
  for pid in "${PROJECT_IDS[@]}"; do
    for batch_start in $(seq 1 500 $BLOCKS); do
      sql=""
      i=$batch_start
      while ((i < batch_start + 500 && i <= BLOCKS)); do
        iid=$(printf '019b0000-0000-7000-8000-%012d' "$i")
        vid=$(printf '019b0000-0000-7000-8001-%012d' "$i")
        sql+="('$pid', '$iid', '$vid', NULL, '$TS', '$TS'),"
        i=$((i + 1))
      done
      seed_sql "INSERT INTO project_instructions (project_id, instruction_id, variant_id, custom_text, created_at, updated_at)
                VALUES ${sql%,};"
    done
  done
  seeded_assignments=$(db_seed_scalar "SELECT COUNT(*) FROM project_instructions;")
  if [[ "$seeded_assignments" != "$((N * BLOCKS))" ]]; then
    echo "FAIL: the assignments did not seed (got $seeded_assignments of $((N * BLOCKS)))" >&2
    exit 1
  fi
  # The two-launch declaration (the launcher's T-551 contract): the
  # first launch walks the mid-run controls and ends by the app's own
  # confirmed exit; the second walks the next-startup recovery.
  printf '2\n' >"$SMOKE_SCRATCH/launches"
  echo "[s7confirm] stage complete: $N projects x $BLOCKS big-block instructions (the block is $BLOCK_BYTES bytes)"
  exit 0
fi

# ============================ the run =======================================

source "$SMOKE_REAL_IPC/drivers.sh"

LAUNCH="${SMOKE_LAUNCH:-1}"
if [[ "$LAUNCH" != "1" && "$LAUNCH" != "2" ]]; then
  echo "FAIL: this scenario walks exactly two launches (got SMOKE_LAUNCH=$LAUNCH)" >&2
  exit 1
fi
if [[ "$LAUNCH" == "1" ]]; then
  # The false-green guard: the stage must have declared the second
  # launch, or the launcher would run one launch, this hook would
  # pass, and the exit would read 0 over an unwalked branch.
  if [[ "$(cat "$SMOKE_SCRATCH/launches" 2>/dev/null || true)" != "2" ]]; then
    echo "FAIL: the stage did not declare the two-launch session" >&2
    exit 1
  fi
fi

sync_running() { # -> 0 while a run holds the flag
  [[ "$(db_scalar "SELECT COUNT(*) FROM sync_runs WHERE status = 'running';")" != "0" ]]
}

sync_terminal_runs() { # count -> 0 when that many runs finished terminal
  [[ "$(db_scalar "SELECT COUNT(*) FROM sync_runs WHERE status != 'running';")" == "$1" ]]
}

newest_run() { # -> the newest run row's id
  db_scalar "SELECT id FROM sync_runs ORDER BY rowid DESC LIMIT 1;"
}

newest_status() { # -> "status|error_code" of the newest run row
  db_scalar "SELECT status || '|' || COALESCE(error_code, '') FROM sync_runs ORDER BY rowid DESC LIMIT 1;"
}

project_row() { # project-id -> "status" of the newest run's row for it
  db_scalar "SELECT status FROM sync_run_projects
             WHERE project_id='$1' AND sync_run_id=(SELECT id FROM sync_runs ORDER BY rowid DESC LIMIT 1);"
}

app_window() { # -> the EunomiaSync top-level window id
  xwininfo -root -tree 2>/dev/null |
    grep '"EunomiaSync"' | grep -oE '\b0x[0-9a-f]+' | head -n 1
}

app_dead() { # -> 0 once the launch's app process is gone
  ! kill -0 "$(cat "$SMOKE_LOGS/app.pid" 2>/dev/null)" 2>/dev/null
}

CREATION_RE='^<!-- Created by EunomiaSync [0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2} [^ ]+ [+-][0-9]{2}:[0-9]{2} -->$'

file_first_line() { # repo-dir -> the target file's first line
  head -n 1 "$1/AGENTS.md"
}

# The lesson-8 focus step (D-475/D-490): the grid body sometimes
# paints nothing until the first a11y-focus interaction, so the focus
# call on the grid's own aria label runs before this launch's first
# frame read. The driver's own verdict decides the step (NO MATCH and
# non-transient errors fail loudly; rc 2 — the press refused — and a
# bridge still transient after the wrapper's retries are tolerated:
# the paint shows in the frames below).
focus_grid() {
  local out rc=0
  out=$(a11y focus "Assignment matrix: instructions by project") || rc=$?
  echo "  [a11y] $out"
  if ((rc == 0)); then
    :
  elif ((rc == 2 || rc == 3)); then
    echo "  [a11y] the focus step's press/bridge stayed refused (rc $rc, tolerated; the paint shows in the frames)"
  else
    if grep -q "NO MATCH" <<<"$out"; then
      echo "FAIL: the grid's label never appeared in the tree (the lesson-8 focus step)" >&2
    else
      echo "FAIL: the focus step's driver failed (rc $rc): $out" >&2
    fi
    exit 1
  fi
}

# The settle gate: this world's bodies are big enough that the
# startup dirty recalc (the DB-022 pass builds every project's body
# to hash it) takes seconds — the pill's flip to the dirty count is
# its completion, and every driving step waits for it (a click before
# the flip would find the database busy behind the recalc's pass).
wait_world_settled() {
  if ! a11y_wait "${N} projects with unsynced changes" 600; then
    echo "FAIL: the pill never flipped to the dirty count (the startup recalc never settled)" >&2
    exit 1
  fi
  echo "  ok: the startup recalc settled (the pill counts the never-synced projects)"
}

# The settle gate's launch-2 form: after the confirmed exit a PREFIX
# of the projects is synced and the rest never — the recalc's flip is
# to a count this side of the walk cannot predict, so the gate waits
# for the pill to simply LEAVE its zero form.
pill_nonzero() {
  local dump
  dump=$(a11y_dump)
  grep -q "projects with unsynced changes" <<<"$dump" && ! grep -q "no projects with unsynced changes" <<<"$dump"
}

sleep 2

if [[ "$LAUNCH" == "1" ]]; then
  # ======================= launch 1: the mid-run controls ==================

  echo "[s7confirm] launch 1, step 0: the focus step, the settle, the initial frame + the served tree"
  focus_grid
  if ! a11y_wait "Select row: Big 1" 120; then
    echo "FAIL: the matrix body rows never appeared (the library load never settled)" >&2
    exit 1
  fi
  echo "  ok: the matrix body rows are served (the library load settled)"
  wait_world_settled
  shot 01-launch1-initial
  a11y_dump >"$SMOKE_SHOTS/01-launch1-tree.txt"

  echo "[s7confirm] launch 1, step 1: the mid-run Cancel control (the click before the backups)"
  click_exact "Run sync"
  # The Cancel click goes out IMMEDIATELY after the Run press: the
  # button mounts at the store's OPTIMISTIC flip (the run's first
  # act), and phase 0's per-project builds over the ~52 MB bodies hold
  # the run for tens of seconds before the one consultation that
  # follows phase 1 (commands.rs "Step 4 — the cancel check point") —
  # the latch must beat that consultation, and every a11y wait between
  # the two presses eats the window (a tree find over this world's
  # matrix costs seconds).
  click_exact "Cancel the running sync"
  # The columns' markings while the run holds the flag: the bridge
  # names the role="img" marking span not at all (the D-475 lesson 7
  # class — only interactive elements and headings carry names), so
  # the live frame is the observation — and over THIS world the
  # sub-line shows the "modified externally" marking, which OUTRANKS
  # the in-run marking by D-488's own precedence (a hard state is
  # never demoted by a run fact): the walk observes the precedence
  # rule live, the liveness itself riding the machine oracle below
  # (the latch is advisory — the run stops at its check point,
  # seconds away; the terminal row is the flag's release).
  shot 02-cancel-live
  HEADER_BAND=$(ocr_region "$SMOKE_SHOTS/02-cancel-live.png" 80 30)
  echo "  [ocr] $HEADER_BAND"
  assert_contains "$HEADER_BAND" "modified externally" "the columns' external modification marking outranks the in-run marking while the run holds the flag (D-488's precedence)"
  if ! wait_until 600 1 sync_terminal_runs 1; then
    echo "FAIL: the cancelled run never reached a terminal row" >&2
    exit 1
  fi
  CANCEL_ID=$(newest_run)
  echo "[s7confirm] launch 1, step 1 oracles: the aborted stop and its bracket"
  ROW=$(newest_status)
  assert_eq "$ROW" "aborted|" "cancel walk: the run row reads aborted (the user's stop)"
  STARTED=$(db_scalar "SELECT COUNT(*) FROM action_log WHERE action='sync.run_started' AND sync_run_id='$CANCEL_ID' AND level='info' AND result='ok';")
  assert_eq "$STARTED" "1" "cancel walk: the bracket's sync.run_started entry (info/ok)"
  CANCELLED=$(db_scalar "SELECT COUNT(*) FROM action_log WHERE action='sync.run_cancelled' AND sync_run_id='$CANCEL_ID' AND level='info' AND result='skipped';")
  assert_eq "$CANCELLED" "1" "cancel walk: the bracket's sync.run_cancelled entry (info/skipped)"
  NOT_STARTED=$(db_scalar "SELECT COUNT(*) FROM sync_run_projects WHERE sync_run_id='$CANCEL_ID' AND status='not_started';")
  assert_eq "$NOT_STARTED" "$N" "cancel walk: every project's row reads not_started (the stop preceded the backups)"
  COPIES=$(db_scalar "SELECT COUNT(*) FROM backup_records WHERE sync_run_id='$CANCEL_ID';")
  assert_eq "$COPIES" "0" "cancel walk: the cancelled run created no backup (phase 2 never ran)"
  # The hand-written files are the world's pre-run state; the stop
  # preceded the backups, so their bytes must be unmoved.
  i=1
  while ((i <= N)); do
    FIRST=$(file_first_line "$SMOKE_REPOS/p$i")
    assert_eq "$FIRST" "hand-written line 00000000" "cancel walk: p$i's hand-written file is unmoved"
    i=$((i + 1))
  done
  # The summary window's ABSENCE is a real negative tree check (the
  # smoke-s10 idiom): only rc 1 WITH the NO MATCH line passes.
  SUMMARY_RC=0
  SUMMARY=$(a11y find "Sync summary" 2>/dev/null) || SUMMARY_RC=$?
  if ((SUMMARY_RC == 0)) && grep -q "FOUND" <<<"$SUMMARY"; then
    echo "FAIL: the cancelled run opened the summary window (the D-409 gate forbids it)" >&2
    exit 1
  fi
  if ! { ((SUMMARY_RC == 1)) && grep -qF "NO MATCH" <<<"$SUMMARY"; }; then
    echo "FAIL: the a11y oracle failed (rc $SUMMARY_RC) reading for the summary's absence" >&2
    exit 1
  fi
  echo "  ok: the cancelled run opened no summary window (the D-409 gate)"
  # The in-run markings cleared with the flag's release: the terminal
  # row IS the machine oracle of the release (D-488's lifecycle — the
  # marking lives exactly while the store holds the flag, and the
  # bridge exposes no name to wait on; the frame 03's header band is
  # the visual half, read after the stop).
  shot 03-after-cancel
  HEADER_BAND=$(ocr_region "$SMOKE_SHOTS/03-after-cancel.png" 80 30)
  echo "  [ocr] $HEADER_BAND"
  # The liveness positive first (a dead crop would pass an absence
  # check vacuously — the s9 idiom): the external modification
  # marking persists after the stop (the files are still externally
  # changed), while any in-run marking must be gone with the flag.
  assert_contains "$HEADER_BAND" "modified externally" "the band still reads the columns' sub-lines (the crop is live)"
  assert_not_contains "$HEADER_BAND" "syncing" "the in-run markings left with the flag (D-488's lifecycle)"

  echo "[s7confirm] launch 1, step 1 observation: the Activity window's bracket"
  click_exact "Activity"
  if ! a11y_wait "Filter activity by date" 15; then
    echo "FAIL: the Activity window never opened" >&2
    exit 1
  fi
  shot 04-activity-bracket
  # The bracket's rows are table text — the bridge names none of it
  # (D-475 lesson 7), so the window's own rendering is read from the
  # frame by OCR: the started row (ok) closed by the cancelled row
  # (skipped), the manual check's own wording. The band is the
  # dialog's two newest rows (this world's measured layout — the
  # bracket is the only content at that moment); the assert works on
  # the space-normalized text (the s6-fault idiom) with fragments
  # that survive the engine's per-run segmentation noise (a whole
  # "Sync run started" has been observed misread as "Synecrun
  # started", while the row tails read stable in every probe).
  ACTIVITY=$(ocr_region "$SMOKE_SHOTS/04-activity-bracket.png" 180 90)
  echo "  [ocr] $ACTIVITY"
  ACTIVITY_NORM=$(tr -d ' ' <<<"$ACTIVITY")
  assert_contains "$ACTIVITY_NORM" "runstarted" "the Activity window's bracket opener (LOG-001)"
  assert_contains "$ACTIVITY_NORM" "runcancelled" "the Activity window's bracket closer"
  assert_contains "$ACTIVITY_NORM" "skipped" "the cancel entry's result column (info/skipped)"
  click_exact "Close"

  echo "[s7confirm] launch 1, step 2: the §9.4 CONFIRM arm (the close, the ask, the app's own exit)"
  click_exact "Run sync"
  # The run row appears only when phase 0's build transaction COMMITS
  # (the build runs inside it) — that commit is the walk's gate: the
  # close goes out right after it, landing in the run's phase-2
  # window (the ~300 MB existing files are being copied and hashed
  # there, for seconds, with no write in flight yet). The confirmed
  # exit is INSTANT there — the gate is free — so the corpse row is
  # deterministic; a close landing inside phase 3 instead was
  # observed flaky in the dev runs (the per-write progress events
  # churn the WebKitGTK a11y bridge hard enough that the confirm
  # click's own processing can be delayed past the run's finish),
  # and the phase-2 landing removes that dependence entirely.
  if ! wait_until 600 0.5 sync_running; then
    echo "FAIL: the confirm run never held the flag" >&2
    exit 1
  fi
  shot 05-confirm-mid-run
  WID=$(app_window || true)
  if [[ -z "$WID" ]]; then
    echo "FAIL: no EunomiaSync window found for the close" >&2
    exit 1
  fi
  python3 "$SMOKE_REAL_IPC/wm-close.py" "$WID"
  if ! a11y_wait "Exit while the sync is running" 30; then
    echo "FAIL: the §9.4 ask never appeared on the mid-run close" >&2
    exit 1
  fi
  shot 06-close-confirmation
  a11y_dump >"$SMOKE_SHOTS/06-close-confirmation-tree.txt"
  TREE=$(cat "$SMOKE_SHOTS/06-close-confirmation-tree.txt")
  assert_contains "$TREE" "Exit while the sync is running" "the ask's title (§9.4)"
  assert_contains "$TREE" "Finish the write and exit" "the ask's confirm arm is exposed"
  # The cancel arm is asserted as its OWN button (the exact dump
  # line): a whole-tree substring check would pass on the panel's
  # live "Cancel the running sync" control, which is a different
  # button mounted exactly while the run holds the flag.
  if ! grep -q "button: 'Cancel'\$" <<<"$TREE"; then
    echo "FAIL: the ask's cancel arm is not exposed as its own button" >&2
    exit 1
  fi
  echo "  ok: the ask's cancel arm is exposed (its own button, distinct from the panel's control)"
  click_exact "Finish the write and exit"
  # The confirmed exit: the close landed in the run's phase-2 window
  # (no write in flight — the gate is free), so the app exits on its
  # own at once; the launcher records the exit code for launch 2's
  # assert (a clean 0, never a kill's 143). The exit-after-the-write
  # ORDERING — "only after the current project's file and its row
  # are written" — is ipc-pinned by the parked-seam battery
  # (ipc_tests.rs, D-219's DoD); this walk's own deterministic half
  # is the corpse row, its all-not_started rows, and the next
  # startup's interrupted marking.
  if ! wait_until 300 0.5 app_dead; then
    echo "FAIL: the app did not exit after the confirmed close (300s)" >&2
    exit 1
  fi
  echo "  ok: the app exited on its own after the §9.4 confirm"

  echo "[s7confirm] launch 1, step 2 oracles: the corpse row exactly as the exit left it"
  CONFIRM_ID=$(newest_run)
  ROW=$(newest_status)
  assert_eq "$ROW" "running|" "confirm walk: the run row is left running (the corpse the next startup marks)"
  NOT_STARTED=$(db_scalar "SELECT COUNT(*) FROM sync_run_projects WHERE sync_run_id='$CONFIRM_ID' AND status='not_started';")
  assert_eq "$NOT_STARTED" "$N" "confirm walk: every project's row reads not_started (the exit preceded the writes)"
  # No §9.5 temp file may be left behind: no write had started (the
  # exit landed in phase 2), and a torn unit would leave one.
  LEFTOVER_TMPS=$(find "$SMOKE_REPOS" -name '*.eunomia-*.tmp' -type f | wc -l)
  assert_eq "$LEFTOVER_TMPS" "0" "confirm walk: no §9.5 temp file was left (no write was torn)"
  # The hand-written files keep their bytes (the run's writes never
  # started) and the stamps keep their NULLs.
  i=1
  while ((i <= N)); do
    FIRST=$(file_first_line "$SMOKE_REPOS/p$i")
    assert_eq "$FIRST" "hand-written line 00000000" "confirm walk: p$i's hand-written file is unmoved"
    STAMP=$(db_scalar "SELECT last_synced_at IS NOT NULL FROM projects WHERE id='${PROJECT_IDS[$((i - 1))]}';")
    assert_eq "$STAMP" "0" "confirm walk: p$i's stamp never moved (OUT-020)"
    i=$((i + 1))
  done
  echo "[s7confirm] launch 1 PASS: the cancel bracket, the confirmed exit (the ask, the app's own code 0, the corpse row)"
  exit 0
fi

# ======================= launch 2: the next-startup recovery ================

echo "[s7confirm] launch 2, step 0: the app's own exit code + the focus step + the cold frame"
# The launcher recorded the first launch's natural exit (the §9.4
# confirmed exit's own code — a clean 0, never a kill's 143).
EXIT_CODE=$(cat "$SMOKE_LOGS/app-exit-1.txt" 2>/dev/null || true)
if [[ "$EXIT_CODE" != "0" ]]; then
  echo "FAIL: the first launch did not exit on its own with code 0 (got [${EXIT_CODE:-<no record>}])" >&2
  exit 1
fi
echo "  ok: the first launch exited on its own with code 0 (the §9.4 confirmed exit)"
# The rows gate first (the same settle as launch 1: the webview's load
# must publish the matrix before the lesson-8 focus step can find
# the grid's label — under load the publication can lag the
# readiness frame by more than the settle sleep).
if ! a11y_wait "Select row: Big 1" 240; then
  echo "FAIL: the matrix body rows never appeared at the cold start" >&2
  exit 1
fi
focus_grid

echo "[s7confirm] launch 2, step 1: the crash-recovery sweep (§9.4's recovery paragraph)"
CONFIRM_ID=$(newest_run)
ROW=$(newest_status)
assert_eq "$ROW" "interrupted|" "recovery: the corpse run row is marked interrupted at the next startup"
INTERRUPTED=$(db_scalar "SELECT COUNT(*) FROM action_log WHERE action='sync.run_interrupted' AND sync_run_id='$CONFIRM_ID' AND level='info' AND result='skipped';")
assert_eq "$INTERRUPTED" "1" "recovery: the sweep journaled its sync.run_interrupted entry (info/skipped)"
FINISHED=$(db_scalar "SELECT finished_at IS NOT NULL FROM sync_runs WHERE id='$CONFIRM_ID';")
assert_eq "$FINISHED" "1" "recovery: the interrupted row carries the marking moment's finish stamp"
APP_LOG=$(ls "$SMOKE_APP_DATA"/logs/eunomiasync."$(date -u +%F)".log 2>/dev/null | head -n 1 || true)
if [[ -z "$APP_LOG" ]]; then
  echo "FAIL: no app log for today under $SMOKE_APP_DATA/logs/" >&2
  exit 1
fi
assert_file_contains "$APP_LOG" "were marked interrupted" \
  "recovery: the sweep's log line names the marked runs"
# The per-project rows and the stamps stay exactly as the exit left
# them (§9.4: "the project status already reflects what was written")
# — the exit preceded the writes, so every row is `not_started` and
# every stamp is unset.
NOT_STARTED=$(db_scalar "SELECT COUNT(*) FROM sync_run_projects WHERE sync_run_id='$CONFIRM_ID' AND status='not_started';")
assert_eq "$NOT_STARTED" "$N" "recovery: every row keeps its not_started verdict (the sweep touches no project row)"
i=1
while ((i <= N)); do
  STAMP=$(db_scalar "SELECT last_synced_at IS NOT NULL FROM projects WHERE id='${PROJECT_IDS[$((i - 1))]}';")
  assert_eq "$STAMP" "0" "recovery: p$i's stamp is still unset (as the exit left it)"
  FIRST=$(file_first_line "$SMOKE_REPOS/p$i")
  assert_eq "$FIRST" "hand-written line 00000000" "recovery: p$i's hand-written file survived the restart unmoved"
  i=$((i + 1))
done
echo "  ok: the per-project rows and files survived the restart exactly as the exit left them"

echo "[s7confirm] launch 2, step 2: the cold panel facts (the pill's nonzero form)"
# The panel's cold read (sync_status over the interrupted attempt):
# the never-synced projects keep the pill at its nonzero form. The
# startup recalc settles it (the launch-2 form of the settle gate).
if ! wait_until 600 3 pill_nonzero; then
  echo "FAIL: the pill never left its zero form (the startup recalc never settled)" >&2
  exit 1
fi
echo "  ok: the startup recalc settled (the pill left its zero form)"
shot 07-launch2-cold
a11y_dump >"$SMOKE_SHOTS/07-launch2-cold-tree.txt"
DUMP=$(cat "$SMOKE_SHOTS/07-launch2-cold-tree.txt")
if grep -q "no projects with unsynced changes" <<<"$DUMP"; then
  echo "FAIL: the pill read the zero form while the never-synced projects are dirty" >&2
  exit 1
fi
if ! grep -qE "[0-9]+ projects with unsynced changes" <<<"$DUMP"; then
  echo "FAIL: the pill's cold wording is not the nonzero form" >&2
  exit 1
fi
echo "  ok: the pill's cold wording is the nonzero form (the never-synced projects are dirty)"

echo "[s7confirm] launch 2, step 3: the recovery re-run (the ask's own 'run the sync again' road)"
click_exact "Run sync"
if ! wait_until 900 1 sync_terminal_runs 3; then
  echo "FAIL: the recovery run never finished" >&2
  exit 1
fi
# The finish's own act (MAIN-024, the D-409 gate's arm): the summary
# opens from the answer's fold. The wait's budget is the BIG-tree
# one: a tree find over this world's matrix costs seconds (the walk
# is D-Bus-bound), and the webview's own post-run reactivity adds
# its latency — 30s has been observed to be too tight here.
if ! a11y_wait "Sync summary" 150; then
  echo "FAIL: the recovery run's finish did not open the summary window (MAIN-024)" >&2
  exit 1
fi
shot 08-recovery-summary
click_exact "Close"
ROW=$(newest_status)
assert_eq "$ROW" "success|" "recovery: the re-run completed (the world converges, §10's idempotence)"
# The corpse run's writes never started, so every project is written
# now (the first real write of each hand-written file).
RECOVERY_ID=$(db_scalar "SELECT id FROM sync_runs ORDER BY rowid DESC LIMIT 1;")
i=1
while ((i <= N)); do
  ROW=$(db_scalar "SELECT status FROM sync_run_projects WHERE sync_run_id='$RECOVERY_ID' AND project_id='${PROJECT_IDS[$((i - 1))]}';")
  assert_eq "$ROW" "written" "recovery: p$i's verdict is written (the corpse left nothing written)"
  i=$((i + 1))
done
echo "  ok: every project was written ($N of $N — the corpse left nothing written)"
i=1
while ((i <= N)); do
  if ! tail -n 1 "$SMOKE_REPOS/p$i/AGENTS.md" | grep -qE "$CREATION_RE"; then
    echo "FAIL: recovery: p$i's file does not end with the ALG-032 creation marker line" >&2
    exit 1
  fi
  FIRST=$(file_first_line "$SMOKE_REPOS/p$i")
  assert_eq "$FIRST" "big line 00000000" "recovery: p$i's file carries the built content"
  STAMP=$(db_scalar "SELECT last_synced_at IS NOT NULL FROM projects WHERE id='${PROJECT_IDS[$((i - 1))]}';")
  assert_eq "$STAMP" "1" "recovery: p$i's stamp moved (OUT-020)"
  i=$((i + 1))
done
echo "  ok: every project's file carries the built content and its stamp"
sleep 2
DUMP=$(a11y_dump)
if ! grep -q "no projects with unsynced changes" <<<"$DUMP"; then
  echo "FAIL: the pill did not settle on its zero form after the recovery" >&2
  exit 1
fi
echo "  ok: the pill settled on the zero form after the recovery (MAIN-026)"
shot 09-launch2-recovered
echo "[s7confirm] PASS: the cancel bracket, the confirmed exit (the ask, the app's own code 0, the corpse row), the interrupted marking at the next startup, the recovery re-run"
