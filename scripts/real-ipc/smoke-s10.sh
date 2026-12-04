#!/usr/bin/env bash
# S10's real-IPC pass, walked in the real desktop app (T-540; the
# scenario runs INSIDE the session launcher scripts/real-ipc-session.sh
# — the T-538 form, D-472). The card's steps (docs/manual-smoke.md,
# S10's entry): three scheme-A projects sharing one assigned
# instruction, two walked syncs (the target files created, then one
# backup copy per project — each file differing from its copy so
# BKP-010's dedup cannot blur the abort), the SECOND project's backup
# subfolder blocked (chmod a-w), the failing run, the alert, the
# sweep, the rights restored and the re-sync.
#
# The world (stage): "Shared probe" (the checklist's one shared
# instruction), projects p1/p2/p3 (sort order 1/2/3 — the copy loop
# walks sort_order, so the failure lands mid-batch: the second of
# three, T-F1's shape), all three assigned the Main variant. The
# seeded schema is the app's own (D-472 reading 5); every sync and
# every variant edit is WALKED through the UI, never seeded.
#
# The driving is accessibility-based (the app's aria labels); the
# oracles: the live database (the run row, the per-project rows, the
# backup records, the journal), the files and backup folders on disk,
# the app's own file log, and the frame grabs and tree dumps in
# SMOKE_SHOTS. The BKP-005 alert's rows are paragraph/dt-dd text the
# WebKitGTK bridge names not at all (the T-540 probes) — their
# observation is the OCR read of the frame (the automated read of the
# visual evidence), and every field the OCR names is cross-checked
# against the machine rows (the run row, the journal entry, the log
# line — the same wire envelope the alert renders).
#
# The summary window deliberately does NOT open on the aborted run
# (the D-409 phase-4-verdict gate: aborted never opens it) — the
# scenario asserts its absence from the tree at the refusal, and the
# cold-start arm (the summary's no-write line via sync_last_result)
# stays pending: the one-session smoke form cannot stage a second
# launch.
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
  # --- The world: Shared probe on p1/p2/p3 ----------------------------
  source "$SMOKE_REAL_IPC/seed.sh"
  # A prior run's blocked backup subfolder (chmod a-w) must be
  # writable again before the wipe — the checklist's own restore step
  # is the run's, this is the scratch's.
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
  echo "[s10] stage complete: Shared probe shared by p1/p2/p3"
  exit 0
fi

# ============================ the run =======================================

source "$SMOKE_REAL_IPC/drivers.sh"

sync_terminal() { # count -> 0 when that many runs finished terminal
  [[ "$(db_scalar "SELECT COUNT(*) FROM sync_runs WHERE status != 'running';")" == "$1" ]]
}

newest_copy() { # project-id -> the newest ok backup copy's path
  db_scalar "SELECT backup_path FROM backup_records WHERE project_id='$1' AND status='ok' ORDER BY id DESC LIMIT 1;"
}

backup_files() { # subfolder -> the count of copy files it holds
  find "$1" -maxdepth 1 -name '*.bak' -type f | wc -l
}

sleep 2

echo "[s10] step 0: the lesson-8 focus step, then the initial frame + the served tree"
# Lesson 8 (D-475): the grid body sometimes paints NOTHING until the
# first a11y-focus interaction — non-blank is not "rendered" — and
# this scenario's first frame read (the shot below) ran before any
# a11y call before this step existed (the fork's first arm), so the
# grid's focus STEP is inserted before that read, in the T-541-proven
# form (D-479), local like S9's (the T-554 precedent, D-490): the
# a11y focus call on the grid's own aria label. On this bridge the ATK
# grab_focus answer for the grid's node is False (observed in every
# walk) — the focus itself does not land, and the outcome the step is
# used for is the PAINT: the walk's own OCR read below (the BKP-005
# alert) reads a rendered surface, and the frames are the visual
# evidence. The driver's own verdict decides the step: NO MATCH (the
# label never appeared) and any non-transient driver error fail
# loudly; rc 2 (found, the focus press refused) and a bridge still
# transient after the a11y wrapper's retries are tolerated.
FOCUS_OUT="" FOCUS_RC=0
FOCUS_OUT=$(a11y focus "Assignment matrix: instructions by project") || FOCUS_RC=$?
echo "  [a11y] $FOCUS_OUT"
if ((FOCUS_RC == 0)); then
  :
elif ((FOCUS_RC == 2)); then
  echo "  [a11y] the focus press was refused (rc 2, tolerated; the paint shows in the frames below)"
elif ((FOCUS_RC == 3)); then
  echo "  [a11y] the focus step's bridge stayed transient (rc 3, tolerated; the paint shows in the frames below)"
else
  if grep -q "NO MATCH" <<<"$FOCUS_OUT"; then
    echo "FAIL: the grid's label never appeared in the tree (the lesson-8 focus step)" >&2
  else
    echo "FAIL: the focus step's driver failed (rc $FOCUS_RC): $FOCUS_OUT" >&2
  fi
  exit 1
fi
shot 01-initial
a11y_dump >"$SMOKE_SHOTS/01-tree.txt"

echo "[s10] prepare, sync 1: the target files are created (no backups exist yet)"
click_exact "Run sync"
wait_until 30 1 sync_terminal 1
a11y_wait "Close" 15
click_exact "Close"
shot 02-run1-done
COPIES=$(db_scalar "SELECT COUNT(*) FROM backup_records;")
assert_eq "$COPIES" "0" "prepare: the first sync created no backup (phase 2 copies existing files only)"
assert_contains "$(cat "$SMOKE_REPOS/p1/AGENTS.md")" "Shared text v1." "prepare: p1's file was written"

echo "[s10] prepare, sync 2: one backup copy per project, each file differs from its copy"
click_name "Edit instruction: Shared probe"
sleep 1
fill_field "Variant text" "Shared text v2." 15
click_name "Save"
sleep 1
click_exact "Run sync"
wait_until 30 1 sync_terminal 2
a11y_wait "Close" 15
click_exact "Close"
shot 03-run2-done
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
  echo "  ok: prepare: project $P's file differs from its copy (BKP-010's guard)"
done

echo "[s10] the block: chmod a-w on the second project's backup subfolder"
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
echo "  [s10] blocked: $BK2"

echo "[s10] step 1+2: edit the shared text (all three dirty) and run into the refusal"
P1_STAMP=$(db_scalar "SELECT last_synced_at FROM projects WHERE id='$P1';")
P2_STAMP=$(db_scalar "SELECT last_synced_at FROM projects WHERE id='$P2';")
P3_STAMP=$(db_scalar "SELECT last_synced_at FROM projects WHERE id='$P3';")
F1=$(sha256sum "$SMOKE_REPOS/p1/AGENTS.md" | cut -d' ' -f1)
F2=$(sha256sum "$SMOKE_REPOS/p2/AGENTS.md" | cut -d' ' -f1)
F3=$(sha256sum "$SMOKE_REPOS/p3/AGENTS.md" | cut -d' ' -f1)
P1_FILES=$(backup_files "$SMOKE_APP_DATA/backups/${P1}"__*)
click_name "Edit instruction: Shared probe"
sleep 1
fill_field "Variant text" "Shared text v3." 15
click_name "Save"
sleep 1
click_exact "Run sync"
wait_until 60 1 sync_terminal 3
sleep 1.5 # the refusal renders the panel's error alert
shot 04-backup-failure-alert
a11y_dump >"$SMOKE_SHOTS/04-alert-tree.txt"
# The alert's rows are paragraph/dt-dd text — the bridge exposes no
# accessible name for them (the T-540 probes), so the alert's own
# BKP-005 fields are read from the frame by OCR; every field the OCR
# names is cross-checked against the machine rows below (the run row,
# the journal entry, the log line — the same wire envelope).
ALERT=$(ocr_region "$SMOKE_SHOTS/04-backup-failure-alert.png" 190 500)
echo "  [ocr] $ALERT"
ALERT_CODE=$(tr -d ' _' <<<"$ALERT") # the code chip's spacing varies between renders (spaces or underscores)
assert_contains "$ALERT" "A backup could not be created or verified" "the alert's title (What happened)"
assert_contains "$ALERT" "Where p2" "the alert's Where row names the project (BKP-005)"
assert_contains "$ALERT" "repos/p2/AGENTS.md" "the alert's rows name the source file"
assert_contains "$ALERT" "Why" "the alert's Why row is present"
assert_contains "$ALERT_CODE" "EBACKUPFAILED" "the alert's Why row carries the code"
assert_contains "$ALERT" "error 13" "the alert's Why row carries the OS error (BKP-005)"
assert_contains "$ALERT" "Cause" "the alert carries the visible Cause row (D-363)"
assert_contains "$ALERT" "backing up" "the Cause row names the failed copy"
assert_contains "$ALERT" "p2__p2" "the Cause row names the backups folder path"
assert_contains "$ALERT" "Fix the cause described in the error" "the alert's What-to-do row carries the recommendation"
assert_contains "$ALERT" "No project file was changed" "the alert states S10's success fact (BKP-005's no forced write)"
# The summary window's ABSENCE is a real negative tree check: an open
# modal's dialog heading IS exposed (the T-540 probes), so a found
# "Sync summary" heading would mean the aborted run opened one. The
# expected absence is the driver's OWN "NO MATCH" verdict (rc 1 from
# the find command) — the driver also answers 1 for hard internal
# errors (a11y-drive.py's catch-all), and a dead oracle must never
# read as absence: only rc 1 WITH the NO MATCH line passes, every
# other combination fails loudly.
SUMMARY_RC=0
SUMMARY=$(a11y find "Sync summary" 2>/dev/null) || SUMMARY_RC=$?
if ((SUMMARY_RC == 0)) && grep -q "FOUND" <<<"$SUMMARY"; then
  echo "FAIL: the aborted run opened the summary window (the D-409 gate forbids it)" >&2
  exit 1
fi
if ! { ((SUMMARY_RC == 1)) && grep -qF "NO MATCH" <<<"$SUMMARY"; }; then
  echo "FAIL: the a11y oracle failed (rc $SUMMARY_RC) reading for the summary's absence" >&2
  exit 1
fi
echo "  ok: the aborted run opened no summary window (the D-409 phase-4 gate)"

echo "[s10] step 3: the abort's machine oracles"
ABORT_ID=$(db_scalar "SELECT id FROM sync_runs ORDER BY rowid DESC LIMIT 1;")
STATUS=$(db_scalar "SELECT status FROM sync_runs WHERE id='$ABORT_ID';")
assert_eq "$STATUS" "aborted" "the run aborted (E_BACKUP_FAILED, §10)"
CODE=$(db_scalar "SELECT error_code FROM sync_runs WHERE id='$ABORT_ID';")
assert_eq "$CODE" "E_BACKUP_FAILED" "the run row carries the §10 code"
NOT_STARTED=$(db_scalar "SELECT COUNT(*) FROM sync_run_projects WHERE sync_run_id='$ABORT_ID' AND status='not_started';")
assert_eq "$NOT_STARTED" "3" "every project's row reads not_started (no written, no unchanged)"
DISCARDED=$(db_scalar "SELECT COUNT(*) FROM backup_records WHERE sync_run_id='$ABORT_ID' AND status='discarded';")
assert_eq "$DISCARDED" "1" "the sweep recorded p1's born-deleted copy as discarded"
OK_COPIES=$(db_scalar "SELECT COUNT(*) FROM backup_records WHERE sync_run_id='$ABORT_ID' AND status='ok';")
assert_eq "$OK_COPIES" "0" "no copy of the aborted run survived"
ABORT_LOG=$(db_scalar "SELECT COUNT(*) FROM action_log WHERE action='sync.run_aborted' AND sync_run_id='$ABORT_ID' AND level='error' AND result='error';")
assert_eq "$ABORT_LOG" "1" "the journal carries the run's abort entry (error/error)"
STARTED_LOG=$(db_scalar "SELECT COUNT(*) FROM action_log WHERE action='sync.run_started' AND sync_run_id='$ABORT_ID' AND level='info' AND result='ok';")
assert_eq "$STARTED_LOG" "1" "the journal carries the run's start entry (info/ok)"
ABORT_PROJECT=$(db_scalar "SELECT project_id FROM action_log WHERE action='sync.run_aborted' AND sync_run_id='$ABORT_ID';")
assert_eq "$ABORT_PROJECT" "$P2" "the abort entry names the failing project"
ABORT_DETAILS=$(db_scalar "SELECT details FROM action_log WHERE action='sync.run_aborted' AND sync_run_id='$ABORT_ID';")
assert_contains "$ABORT_DETAILS" "E_BACKUP_FAILED" "the abort entry's details carry the code"
assert_contains "$ABORT_DETAILS" '"os_code":13' "the abort entry's details carry the OS code"
assert_contains "$ABORT_DETAILS" "$SMOKE_REPOS/p2/AGENTS.md" "the abort entry's details carry the failed copy's source path"
CREATED=$(db_scalar "SELECT COUNT(*) FROM action_log WHERE action='backup.created' AND sync_run_id='$ABORT_ID';")
assert_eq "$CREATED" "0" "no backup.created entry for the aborted run (a born-deleted copy claims nothing)"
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
assert_eq "$AFTER" "$F3" "p3's target file kept its pre-run bytes (never attempted)"
P1_FILES_AFTER=$(backup_files "$SMOKE_APP_DATA/backups/${P1}"__*)
assert_eq "$P1_FILES_AFTER" "$P1_FILES" "p1's subfolder holds exactly what it held before the run"
P3_FILES_AFTER=$(backup_files "$SMOKE_APP_DATA/backups/${P3}"__*)
assert_eq "$P3_FILES_AFTER" "1" "p3's subfolder is unmoved (its one pre-run copy)"
APP_LOG=$(ls "$SMOKE_APP_DATA"/logs/eunomiasync."$(date -u +%F)".log 2>/dev/null | head -n 1 || true)
if [[ -z "$APP_LOG" ]]; then
  echo "FAIL: no app log for today under $SMOKE_APP_DATA/logs/" >&2
  exit 1
fi
assert_file_contains "$APP_LOG" 'running a sync failed code="E_BACKUP_FAILED"' \
  "the file log carries the failure with its code (§10)"
assert_file_contains "$APP_LOG" '"project": "p2"' \
  "the log line carries the failing project in its params (§10's field list)"
assert_file_contains "$APP_LOG" 'os_code=Some(13)' \
  "the log line carries the OS code (§10's field list)"

echo "[s10] step 4: restore the rights and sync again"
chmod u+w "$BK2"
if [[ ! -w "$BK2" ]]; then
  echo "FAIL: the rights restore did not take on $BK2" >&2
  exit 1
fi
click_exact "Run sync"
wait_until 60 1 sync_terminal 4
a11y_wait "Close" 15
click_exact "Close"
shot 05-run4-done
RUN4=$(db_scalar "SELECT id FROM sync_runs ORDER BY rowid DESC LIMIT 1;")
STATUS=$(db_scalar "SELECT status FROM sync_runs WHERE id='$RUN4';")
assert_eq "$STATUS" "success" "the re-sync completed"
WRITTEN=$(db_scalar "SELECT COUNT(*) FROM sync_run_projects WHERE sync_run_id='$RUN4' AND status='written';")
assert_eq "$WRITTEN" "3" "all three projects were written"
NEW_COPIES=$(db_scalar "SELECT COUNT(*) FROM backup_records WHERE sync_run_id='$RUN4' AND status='ok';")
assert_eq "$NEW_COPIES" "3" "one new copy per project (BKP-001)"
for P in "$P1" "$P2" "$P3"; do
  NEWEST=$(newest_copy "$P")
  NAME=$(basename "$NEWEST")
  if ! grep -qE '^AGENTS\.md\.[0-9]{8}T[0-9]{9}Z\.[0-9a-f]{8}\.bak$' <<<"$NAME"; then
    echo "FAIL: the new copy's name is not the BKP-001 shape: $NAME" >&2
    exit 1
  fi
  echo "  ok: the new copy's name is the BKP-001 shape ($NAME)"
done
assert_contains "$(cat "$SMOKE_REPOS/p2/AGENTS.md")" "Shared text v3." "p2's file finally carries the edited text"
echo "[s10] PASS: the blocked backup aborted the run, the alert's BKP-005 fields, the sweep, the re-sync"
