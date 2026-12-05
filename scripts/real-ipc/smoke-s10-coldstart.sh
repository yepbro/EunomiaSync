#!/usr/bin/env bash
# S10's cold-start arm, walked in the real desktop app (T-551; the
# scenario runs INSIDE the session launcher scripts/real-ipc-session.sh
# — the T-538 form, D-472 — over the launcher's TWO-LAUNCH session,
# D-495: the stage declares "2" launches, the first leaves the world
# the cold start reads (the aborted E_BACKUP_FAILED run — the row
# sync_last_result serves), the launcher ends that launch by its kill,
# and the second launch is the COLD START over the same disk state —
# the database, the repos, the files: the whole carry-over of a real
# restart.
#
# The card's pending half (docs/manual-smoke.md, S10's entry): the
# cold-start reading of `sync_last_result`. THE HONEST SCOPE, recorded
# in D-495: the summary WINDOW's own no-write line has no cold-start
# opener in the real app — the window opens only on a §9.4 phase-4
# finish (the D-409 gate; an aborted run never opens it), and the DEV
# gallery's sync-summary screen stages a RUN over the real backend
# (not a clean cold open) — so this walk observes the read at its
# machine oracle and at the panel's cold render, and names the
# window's line as the half that stays open on an opener (a follow-up
# for the owner):
#   - the machine oracle: the newest TERMINAL run row — the exact row
#     the command answers (its own query, sync_runs.rs's
#     `last_attempt`: `WHERE status != 'running' ORDER BY started_at
#     DESC, id DESC LIMIT 1`, eunomia-store/src/sync_runs.rs:1188) —
#     is the aborted E_BACKUP_FAILED run, its per-project rows still
#     `not_started`, and the sweep's zero-case holds (a terminal row
#     is never re-marked: the row still reads `aborted` after the
#     restart);
#   - the panel's cold render (the sync_status read): the stamp slot
#     keeps the prepare sync's success time (an abort touches no
#     state — MAIN-027/§9.4 phase 4 step 4) and the pill counts the
#     three still-dirty projects (the edited text was never written);
#   - the carry-over: the three target files' bytes survived the
#     restart unmoved;
#   - the recovery: with the rights restored the re-sync completes
#     over the restarted world — the run the blocked folder refused
#     now writes all three (§10's idempotence), the summary window
#     opens at the finish (the D-409 gate's own arm), and the files
#     finally carry the edited text.
#
# The world (stage): the smoke-s10 world verbatim — "Shared probe"
# shared by p1/p2/p3 (sort order 1/2/3 — the copy loop walks
# sort_order, so the failure lands mid-batch: the second of three,
# T-F1's shape). The first launch re-stages the abort MINIMALLY (the
# two prepare syncs, the chmod a-w, the blocked run): the D-475 walk
# owns the alert's full BKP-005 field set — this scenario asserts the
# abort's machine rows and moves on to the cold start.
#
# The driving is accessibility-based (the app's aria labels); the
# oracles: the live database (the run row, the per-project rows, the
# backup records, the journal), the files on disk, the app's own file
# log, and the frame grabs and tree dumps in SMOKE_SHOTS. The stamp
# slot is span text the bridge names not at all (D-475 lesson 7) —
# its cold wording is read from the frames by OCR (the automated read
# of the visual evidence); the pill is a button and reads in the tree.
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

SHARED="019a0000-0000-7000-8000-0000000000i1"
V_SHARED="019a0000-0000-7000-8000-0000000000v1"
P1="019a0000-0000-7000-8000-0000000000p1"
P2="019a0000-0000-7000-8000-0000000000p2"
P3="019a0000-0000-7000-8000-0000000000p3"

if [[ "${1:-}" == "stage" ]]; then
  # --- The world: Shared probe on p1/p2/p3 (the smoke-s10 shape) ----
  source "$SMOKE_REAL_IPC/seed.sh"
  # A prior run's blocked backup subfolder (chmod a-w) must be
  # writable again before the wipe — the scratch's own restore step.
  chmod -R u+w "$SMOKE_DATA" 2>/dev/null || true
  stage_dirs
  make_repo "$SMOKE_REPOS/p1"
  make_repo "$SMOKE_REPOS/p2"
  make_repo "$SMOKE_REPOS/p3"
  apply_migrations
  seed_sql "
    INSERT INTO library_items (id, kind, position, heading_level, title, state, created_at, updated_at)
    VALUES ('$SHARED', 'instruction', 1, NULL, 'Shared probe', 'active', '$TS', '$TS');
    INSERT INTO instruction_variants (id, instruction_id, name, content, is_main, state, created_at, updated_at)
    VALUES ('$V_SHARED', '$SHARED', 'Main', 'Shared text v1.', 1, 'active', '$TS', '$TS');
    INSERT INTO projects (id, path, path_key, name, label, color, description, state, added_via, sort_order,
                          scheme, base_name, extra_local_enabled, extra_local_position,
                          extra_project_enabled, extra_project_position, last_synced_at, last_synced_hash,
                          created_at, updated_at, archived_at)
    VALUES ('$P1', '$SMOKE_REPOS/p1', '$SMOKE_REPOS/p1', 'p1', 'P1', 'red', '',
            'active', 'manual', 1, 'A', 'AGENTS.md', 0, 'end', 0, 'end', NULL, NULL, '$TS', '$TS', NULL),
           ('$P2', '$SMOKE_REPOS/p2', '$SMOKE_REPOS/p2', 'p2', 'P2', 'green', '',
            'active', 'manual', 2, 'A', 'AGENTS.md', 0, 'end', 0, 'end', NULL, NULL, '$TS', '$TS', NULL),
           ('$P3', '$SMOKE_REPOS/p3', '$SMOKE_REPOS/p3', 'p3', 'P3', 'blue', '',
            'active', 'manual', 3, 'A', 'AGENTS.md', 0, 'end', 0, 'end', NULL, NULL, '$TS', '$TS', NULL);
    INSERT INTO project_instructions (project_id, instruction_id, variant_id, custom_text, created_at, updated_at)
    VALUES ('$P1', '$SHARED', '$V_SHARED', NULL, '$TS', '$TS'),
           ('$P2', '$SHARED', '$V_SHARED', NULL, '$TS', '$TS'),
           ('$P3', '$SHARED', '$V_SHARED', NULL, '$TS', '$TS');
  "
  # The two-launch declaration (the launcher's T-551 contract): the
  # first launch leaves the aborted row; the second reads it cold.
  printf '2\n' >"$SMOKE_SCRATCH/launches"
  echo "[s10cold] stage complete: Shared probe shared by p1/p2/p3 (the smoke-s10 world)"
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
  # launch, or the launcher would run one launch and exit 0 over an
  # unwalked cold-start branch.
  if [[ "$(cat "$SMOKE_SCRATCH/launches" 2>/dev/null || true)" != "2" ]]; then
    echo "FAIL: the stage did not declare the two-launch session" >&2
    exit 1
  fi
fi

sync_terminal_runs() { # count -> 0 when that many runs finished terminal
  [[ "$(db_scalar "SELECT COUNT(*) FROM sync_runs WHERE status != 'running';")" == "$1" ]]
}

newest_status() { # -> "status|error_code" of the newest run row
  db_scalar "SELECT status || '|' || COALESCE(error_code, '') FROM sync_runs ORDER BY rowid DESC LIMIT 1;"
}

newest_copy() { # project-id -> the newest ok backup copy's path
  db_scalar "SELECT backup_path FROM backup_records WHERE project_id='$1' AND status='ok' ORDER BY id DESC LIMIT 1;"
}

# The lesson-8 focus step (D-475/D-490): the focus call on the grid's
# own aria label runs before this launch's first frame read (the
# grid's paint). The driver's own verdict decides the step.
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

sleep 2

if [[ "$LAUNCH" == "1" ]]; then
  # ============= launch 1: leave the row the cold start reads =============

  echo "[s10cold] launch 1, step 0: the focus step, the initial frame + the served tree"
  focus_grid
  shot 01-launch1-initial
  a11y_dump >"$SMOKE_SHOTS/01-launch1-tree.txt"

  echo "[s10cold] launch 1, step 1: prepare — the files, then one copy per project"
  click_exact "Run sync"
  if ! wait_until 30 1 sync_terminal_runs 1; then
    echo "FAIL: prepare sync 1 never finished" >&2
    exit 1
  fi
  a11y_wait "Close" 15
  click_exact "Close"
  COPIES=$(db_scalar "SELECT COUNT(*) FROM backup_records;")
  assert_eq "$COPIES" "0" "prepare: the first sync created no backup (phase 2 copies existing files only)"
  assert_contains "$(cat "$SMOKE_REPOS/p1/AGENTS.md")" "Shared text v1." "prepare: p1's file was written"
  click_name "Edit instruction: Shared probe"
  sleep 1
  fill_field "Variant text" "Shared text v2." 15
  click_name "Save"
  sleep 1
  click_exact "Run sync"
  if ! wait_until 30 1 sync_terminal_runs 2; then
    echo "FAIL: prepare sync 2 never finished" >&2
    exit 1
  fi
  a11y_wait "Close" 15
  click_exact "Close"
  COPIES=$(db_scalar "SELECT COUNT(*) FROM backup_records WHERE status='ok' AND sync_run_id=(SELECT id FROM sync_runs ORDER BY rowid DESC LIMIT 1);")
  assert_eq "$COPIES" "3" "prepare: the second sync created one copy per project"
  for P in "$P1" "$P2" "$P3"; do
    FILE=$(db_scalar "SELECT path FROM projects WHERE id='$P';")
    COPY=$(newest_copy "$P")
    FILE_SHA=$(sha256sum "$FILE/AGENTS.md" | cut -d' ' -f1)
    COPY_SHA=$(sha256sum "$SMOKE_APP_DATA/$COPY" | cut -d' ' -f1)
    if [[ "$FILE_SHA" == "$COPY_SHA" ]]; then
      echo "FAIL: prepare: project $P's file equals its copy — BKP-010's dedup would blur the abort" >&2
      exit 1
    fi
  done
  echo "  ok: prepare: each project's file differs from its copy (BKP-010's guard)"

  echo "[s10cold] launch 1, step 2: the block and the abort (the row the cold start reads)"
  BK2=""
  for d in "$SMOKE_APP_DATA/backups/${P2}"__*; do
    if [[ -d "$d" ]]; then BK2="$d"; break; fi
  done
  if [[ -z "$BK2" ]]; then
    echo "FAIL: no backup subfolder found for $P2" >&2
    exit 1
  fi
  chmod a-w "$BK2"
  if [[ -w "$BK2" ]]; then
    echo "FAIL: the chmod a-w did not take on $BK2" >&2
    exit 1
  fi
  echo "  [s10cold] blocked: $BK2"
  P1_STAMP=$(db_scalar "SELECT last_synced_at FROM projects WHERE id='$P1';")
  P2_STAMP=$(db_scalar "SELECT last_synced_at FROM projects WHERE id='$P2';")
  P3_STAMP=$(db_scalar "SELECT last_synced_at FROM projects WHERE id='$P3';")
  F1=$(sha256sum "$SMOKE_REPOS/p1/AGENTS.md" | cut -d' ' -f1)
  F2=$(sha256sum "$SMOKE_REPOS/p2/AGENTS.md" | cut -d' ' -f1)
  F3=$(sha256sum "$SMOKE_REPOS/p3/AGENTS.md" | cut -d' ' -f1)
  click_name "Edit instruction: Shared probe"
  sleep 1
  fill_field "Variant text" "Shared text v3." 15
  click_name "Save"
  sleep 1
  click_exact "Run sync"
  if ! wait_until 60 1 sync_terminal_runs 3; then
    echo "FAIL: the blocked run never finished" >&2
    exit 1
  fi
  sleep 1.5
  shot 02-launch1-aborted
  ABORT_ID=$(db_scalar "SELECT id FROM sync_runs ORDER BY rowid DESC LIMIT 1;")
  ROW=$(newest_status)
  assert_eq "$ROW" "aborted|E_BACKUP_FAILED" "the blocked run aborted with E_BACKUP_FAILED (§10)"
  NOT_STARTED=$(db_scalar "SELECT COUNT(*) FROM sync_run_projects WHERE sync_run_id='$ABORT_ID' AND status='not_started';")
  assert_eq "$NOT_STARTED" "3" "every project's row reads not_started"
  ABORT_LOG=$(db_scalar "SELECT COUNT(*) FROM action_log WHERE action='sync.run_aborted' AND sync_run_id='$ABORT_ID' AND level='error' AND result='error';")
  assert_eq "$ABORT_LOG" "1" "the journal carries the run's abort entry (error/error)"
  ABORT_PROJECT=$(db_scalar "SELECT project_id FROM action_log WHERE action='sync.run_aborted' AND sync_run_id='$ABORT_ID';")
  assert_eq "$ABORT_PROJECT" "$P2" "the abort entry names the failing project"
  STAMP=$(db_scalar "SELECT last_synced_at FROM projects WHERE id='$P1';")
  assert_eq "$STAMP" "$P1_STAMP" "no last-sync time moved (p1)"
  STAMP=$(db_scalar "SELECT last_synced_at FROM projects WHERE id='$P2';")
  assert_eq "$STAMP" "$P2_STAMP" "no last-sync time moved (p2)"
  STAMP=$(db_scalar "SELECT last_synced_at FROM projects WHERE id='$P3';")
  assert_eq "$STAMP" "$P3_STAMP" "no last-sync time moved (p3)"
  AFTER=$(sha256sum "$SMOKE_REPOS/p1/AGENTS.md" | cut -d' ' -f1)
  assert_eq "$AFTER" "$F1" "p1's target file kept its pre-run bytes"
  AFTER=$(sha256sum "$SMOKE_REPOS/p2/AGENTS.md" | cut -d' ' -f1)
  assert_eq "$AFTER" "$F2" "p2's target file kept its pre-run bytes"
  AFTER=$(sha256sum "$SMOKE_REPOS/p3/AGENTS.md" | cut -d' ' -f1)
  assert_eq "$AFTER" "$F3" "p3's target file kept its pre-run bytes"
  # The files' bytes and stamps, frozen here, are the carry-over the
  # cold start re-asserts (the restart's own honesty); the newest
  # SUCCESS run's finished_at is frozen beside them — it is the value
  # the panel's stamp slot renders (MAIN-027's derived time), and the
  # cold read must serve the same one (an abort moves it never).
  printf '%s\n%s\n%s\n' "$F1" "$F2" "$F3" >"$SMOKE_LOGS/pre-restart-shas.txt"
  printf '%s\n%s\n%s\n' "$P1_STAMP" "$P2_STAMP" "$P3_STAMP" >"$SMOKE_LOGS/pre-restart-stamps.txt"
  db_scalar "SELECT finished_at FROM sync_runs WHERE status='success' ORDER BY started_at DESC, id DESC LIMIT 1;" \
    >"$SMOKE_LOGS/pre-restart-success.txt"
  echo "[s10cold] launch 1 PASS: the world holds the aborted row the cold start reads (the folder stays blocked for launch 2)"
  exit 0
fi

# ==================== launch 2: the cold start =============================

echo "[s10cold] launch 2, step 0: the focus step + the cold frame"
focus_grid
# The pill's wording appears only once the panel's cold read settles —
# waiting for it gates the frame the stamp slot's OCR reads.
if ! a11y_wait "projects with unsynced changes" 20; then
  echo "FAIL: the pill's cold wording never appeared (the panel's cold read never settled)" >&2
  exit 1
fi
shot 03-launch2-cold
a11y_dump >"$SMOKE_SHOTS/03-launch2-cold-tree.txt"
read -r F1 F2 F3 <<<"$(tr '\n' ' ' <"$SMOKE_LOGS/pre-restart-shas.txt")"
read -r P1_STAMP P2_STAMP P3_STAMP <<<"$(tr '\n' ' ' <"$SMOKE_LOGS/pre-restart-stamps.txt")"

echo "[s10cold] launch 2, step 1: the sweep's zero-case (a terminal row is never re-marked)"
ROW=$(newest_status)
assert_eq "$ROW" "aborted|E_BACKUP_FAILED" "the aborted row survived the restart (the sweep marks only running corpses)"

echo "[s10cold] launch 2, step 2: the cold-start read's machine oracle (the row sync_last_result answers)"
# The command's own query (eunomia-store/src/sync_runs.rs:1188 —
# `last_attempt`): the newest TERMINAL row, started_at DESC, id DESC.
# This is the row `sync_last_result` answers at the cold start — the
# panel's load reads it before anything else moves.
COLD_ROW=$(db_scalar "SELECT status || '|' || COALESCE(error_code, '') FROM sync_runs
                      WHERE status != 'running' ORDER BY started_at DESC, id DESC LIMIT 1;")
assert_eq "$COLD_ROW" "aborted|E_BACKUP_FAILED" "the cold-start read answers the aborted row (the newest terminal attempt, OUT-009/MAIN-031)"
ABORT_ID=$(db_scalar "SELECT id FROM sync_runs WHERE status != 'running' ORDER BY started_at DESC, id DESC LIMIT 1;")
NOT_STARTED=$(db_scalar "SELECT COUNT(*) FROM sync_run_projects WHERE sync_run_id='$ABORT_ID' AND status='not_started';")
assert_eq "$NOT_STARTED" "3" "the cold row's per-project rows still read not_started"
NO_NEW_RUNS=$(db_scalar "SELECT COUNT(*) FROM sync_runs;")
assert_eq "$NO_NEW_RUNS" "3" "no new run row exists at the cold start (the read's world is the aborted attempt's)"

echo "[s10cold] launch 2, step 3: the panel's cold render (the sync_status read)"
# The stamp slot keeps the prepare sync's success time — an abort
# touches no state (MAIN-027: the aborted verdict moves the derived
# time never). The slot is span text — the OCR read of the frame.
STAMP_BAND=$(ocr_region "$SMOKE_SHOTS/03-launch2-cold.png" 740 60)
echo "  [ocr] $STAMP_BAND"
assert_contains "$STAMP_BAND" "Last successful sync:" "the stamp slot keeps the success time (the abort moved it never)"
assert_not_contains "$STAMP_BAND" "Last attempt" "the stamp slot reads no attempt note (the aborted verdict is not partial)"
# The rendered value's own source: the newest success run's
# finished_at (MAIN-027's derived member) is the SAME one the
# first launch froze — the cold read serves the prepare sync's time,
# not a moved one.
SUCCESS_BEFORE=$(cat "$SMOKE_LOGS/pre-restart-success.txt")
SUCCESS_AFTER=$(db_scalar "SELECT finished_at FROM sync_runs WHERE status='success' ORDER BY started_at DESC, id DESC LIMIT 1;")
assert_eq "$SUCCESS_AFTER" "$SUCCESS_BEFORE" "the cold read's success time is the prepare sync's (the abort and the restart moved it never)"
# The pill counts the three still-dirty projects (the v3 edit was
# never written): the counter is a button — the tree reads its
# wording.
DUMP=$(cat "$SMOKE_SHOTS/03-launch2-cold-tree.txt")
if ! grep -q "3 projects with unsynced changes" <<<"$DUMP"; then
  echo "FAIL: the pill's cold wording does not count the three dirty projects" >&2
  exit 1
fi
echo "  ok: the pill's cold wording counts the three still-dirty projects (MAIN-024/026)"

echo "[s10cold] launch 2, step 4: the carry-over (the files' bytes survived the restart)"
AFTER=$(sha256sum "$SMOKE_REPOS/p1/AGENTS.md" | cut -d' ' -f1)
assert_eq "$AFTER" "$F1" "p1's file survived the restart byte for byte"
AFTER=$(sha256sum "$SMOKE_REPOS/p2/AGENTS.md" | cut -d' ' -f1)
assert_eq "$AFTER" "$F2" "p2's file survived the restart byte for byte"
AFTER=$(sha256sum "$SMOKE_REPOS/p3/AGENTS.md" | cut -d' ' -f1)
assert_eq "$AFTER" "$F3" "p3's file survived the restart byte for byte"
STAMP=$(db_scalar "SELECT last_synced_at FROM projects WHERE id='$P1';")
assert_eq "$STAMP" "$P1_STAMP" "p1's stamp survived the restart"
STAMP=$(db_scalar "SELECT last_synced_at FROM projects WHERE id='$P2';")
assert_eq "$STAMP" "$P2_STAMP" "p2's stamp survived the restart"
STAMP=$(db_scalar "SELECT last_synced_at FROM projects WHERE id='$P3';")
assert_eq "$STAMP" "$P3_STAMP" "p3's stamp survived the restart"

echo "[s10cold] launch 2, step 5: the recovery re-sync over the restarted world"
# The blocked folder is re-discovered here: the two launches are
# separate processes, and only the DISK state (the chmod a-w) carried.
BK2=""
for d in "$SMOKE_APP_DATA/backups/${P2}"__*; do
  if [[ -d "$d" ]]; then BK2="$d"; break; fi
done
if [[ -z "$BK2" ]]; then
  echo "FAIL: no backup subfolder found for $P2 at the cold start" >&2
  exit 1
fi
chmod u+w "$BK2"
if [[ ! -w "$BK2" ]]; then
  echo "FAIL: the rights restore did not take on $BK2" >&2
  exit 1
fi
click_exact "Run sync"
if ! wait_until 60 1 sync_terminal_runs 4; then
  echo "FAIL: the recovery run never finished" >&2
  exit 1
fi
if ! a11y_wait "Sync summary" 15; then
  echo "FAIL: the recovery run's finish did not open the summary window (the D-409 gate's own arm)" >&2
  exit 1
fi
click_exact "Close"
RUN4=$(db_scalar "SELECT id FROM sync_runs ORDER BY rowid DESC LIMIT 1;")
ROW=$(newest_status)
assert_eq "$ROW" "success|" "the recovery re-sync completed over the restarted world"
WRITTEN=$(db_scalar "SELECT COUNT(*) FROM sync_run_projects WHERE sync_run_id='$RUN4' AND status='written';")
assert_eq "$WRITTEN" "3" "all three projects were written"
NEW_COPIES=$(db_scalar "SELECT COUNT(*) FROM backup_records WHERE sync_run_id='$RUN4' AND status='ok';")
assert_eq "$NEW_COPIES" "3" "one new copy per project (BKP-001)"
assert_contains "$(cat "$SMOKE_REPOS/p2/AGENTS.md")" "Shared text v3." "p2's file finally carries the edited text"
assert_contains "$(cat "$SMOKE_REPOS/p1/AGENTS.md")" "Shared text v3." "p1's file finally carries the edited text"
assert_contains "$(cat "$SMOKE_REPOS/p3/AGENTS.md")" "Shared text v3." "p3's file finally carries the edited text"
shot 04-launch2-recovered
echo "[s10cold] PASS: the cold-start read answered the aborted row (the newest terminal attempt), the panel's cold facts, the carry-over, the recovery re-sync"
