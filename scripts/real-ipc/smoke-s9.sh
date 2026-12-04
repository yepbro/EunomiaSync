#!/usr/bin/env bash
# S9's real-IPC pass, walked in the real desktop app (T-540; the
# scenario runs INSIDE the session launcher scripts/real-ipc-session.sh
# — the T-538 form, D-472). The card's steps (docs/manual-smoke.md,
# S9's entry): the pill's MAIN-026 wordings, the live "Unsynced
# changes" dialog with one row per dirty project (the target file
# fetched per row), the "Run sync" start FROM the dialog, the
# one-project-dirty state, and the DB-021/DB-023 cross-checks.
#
# The world (stage): two filler instructions on top (the WebKitGTK
# paint quirk keeps the first two body rows under the sticky header —
# D-472's run notes), "Sync probe" assigned Main to both r1 and r2
# (the checklist's prepare), "Solo probe" with NO assignment (its
# assignment lands through the UI in step 3, the checklist's own
# move). The seeded schema is the app's own (D-472 reading 5); the
# prepare's "one sync done" is WALKED through the Run sync button,
# never seeded.
#
# The driving is accessibility-based (the app's aria labels); the
# oracles: the live database (the assignment rows, the variant
# content, the sync rows, the stored settings), the written files on
# disk, and the frame grabs and tree dumps in SMOKE_SHOTS. The pill's
# WORDINGS are the surface under test — their observation is the a11y
# tree read (a read, not an interaction; D-472 lesson 2's line), and
# every count the tree claims is corroborated by its cause (the DB
# rows) and its effect (the files the following sync writes). The
# dialog's table rows are cell text the bridge does not name — their
# observation is the OCR read of the frame (the automated read of the
# visual evidence), never a state oracle. A WebKitGTK bridge lesson
# this walk adds to D-472's list: while a modal is open the a11y tree
# exposes ONLY the dialog (the document beneath collapses into one
# empty node), so the one "Run sync" the open dialog's tree holds is
# the dialog's own start — and a confirm mounted at a ROW fragment
# (the hide ask) is not exposed at all: such confirms ride the
# KEYBOARD (focus lands on Cancel; one Tab reaches the confirm;
# Return submits), with the database as the oracle.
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

SYNC_PROBE="019a0000-0000-7000-8000-0000000000i1"
SOLO_PROBE="019a0000-0000-7000-8000-0000000000i2"
V_SYNC="019a0000-0000-7000-8000-0000000000v1" # Sync probe/Main
V_SOLO="019a0000-0000-7000-8000-0000000000v2" # Solo probe/Main
P1="019a0000-0000-7000-8000-0000000000p1"
P2="019a0000-0000-7000-8000-0000000000p2"

if [[ "${1:-}" == "stage" ]]; then
  # --- The world: fillers + Sync probe (both projects) + Solo probe --
  source "$SMOKE_REAL_IPC/seed.sh"
  stage_dirs
  make_repo "$SMOKE_REPOS/r1"
  make_repo "$SMOKE_REPOS/r2"
  apply_migrations
  seed_sql "
    INSERT INTO library_items (id, kind, position, heading_level, title, state, created_at, updated_at)
    VALUES ('019a0000-0000-7000-8000-0000000000f1', 'instruction', 1, NULL, 'Filler one', 'active', '$TS', '$TS'),
           ('019a0000-0000-7000-8000-0000000000f2', 'instruction', 2, NULL, 'Filler two', 'active', '$TS', '$TS'),
           ('$SYNC_PROBE', 'instruction', 3, NULL, 'Sync probe', 'active', '$TS', '$TS'),
           ('$SOLO_PROBE', 'instruction', 4, NULL, 'Solo probe', 'active', '$TS', '$TS');
    INSERT INTO instruction_variants (id, instruction_id, name, content, is_main, state, created_at, updated_at)
    VALUES ('019a0000-0000-7000-8000-0000000000g1', '019a0000-0000-7000-8000-0000000000f1', 'Main',
            'Filler one text.', 1, 'active', '$TS', '$TS'),
           ('019a0000-0000-7000-8000-0000000000g2', '019a0000-0000-7000-8000-0000000000f2', 'Main',
            'Filler two text.', 1, 'active', '$TS', '$TS'),
           ('$V_SYNC', '$SYNC_PROBE', 'Main', 'Sync probe text.', 1, 'active', '$TS', '$TS'),
           ('$V_SOLO', '$SOLO_PROBE', 'Main', 'Solo probe text.', 1, 'active', '$TS', '$TS');
    INSERT INTO projects (id, path, path_key, name, label, color, description, state, added_via, sort_order,
                          scheme, base_name, extra_local_enabled, extra_local_position,
                          extra_project_enabled, extra_project_position, last_synced_at, last_synced_hash,
                          created_at, updated_at, archived_at)
    VALUES ('$P1', '$SMOKE_REPOS/r1', '$SMOKE_REPOS/r1', 'r1', 'R1', 'red', '',
            'active', 'manual', 1, 'A', 'AGENTS.md', 0, 'end', 0, 'end', NULL, NULL, '$TS', '$TS', NULL),
           ('$P2', '$SMOKE_REPOS/r2', '$SMOKE_REPOS/r2', 'r2', 'R2', 'green', '',
            'active', 'manual', 2, 'A', 'AGENTS.md', 0, 'end', 0, 'end', NULL, NULL, '$TS', '$TS', NULL);
    INSERT INTO project_instructions (project_id, instruction_id, variant_id, custom_text, created_at, updated_at)
    VALUES ('$P1', '$SYNC_PROBE', '$V_SYNC', NULL, '$TS', '$TS'),
           ('$P2', '$SYNC_PROBE', '$V_SYNC', NULL, '$TS', '$TS');
  "
  echo "[s9] stage complete: fillers + Sync probe on r1/r2 + Solo probe unassigned"
  exit 0
fi

# ============================ the run =======================================

source "$SMOKE_REAL_IPC/drivers.sh"

sync_terminal() { # count -> 0 when that many runs finished terminal
  [[ "$(db_scalar "SELECT COUNT(*) FROM sync_runs WHERE status != 'running';")" == "$1" ]]
}

pill_reads() { # fragment -> 0 when the pill's wording is in the tree
  local out rc=0
  out=$(a11y find "$1") || rc=$?
  if ((rc != 0)); then
    echo "FAIL: the pill's wording [$1] was not found in the tree (rc $rc)" >&2
    return 1
  fi
  echo "  ok: the pill reads [$1]"
}

sleep 2

echo "[s9] step 0: the initial frame + the served tree"
shot 01-initial
a11y_dump >"$SMOKE_SHOTS/01-tree.txt"

echo "[s9] the prepare's one sync (the pill empties, MAIN-026's zero form)"
click_exact "Run sync"
wait_until 30 1 sync_terminal 1
a11y_wait "Close" 15
click_exact "Close"
shot 02-baseline-done
pill_reads "no projects with unsynced changes"
assert_contains "$(cat "$SMOKE_REPOS/r1/AGENTS.md")" "Sync probe text." "baseline: r1's file holds the probe text"

echo "[s9] step 1: edit the shared variant — both projects dirty (DB-021)"
click_name "Edit instruction: Sync probe"
sleep 1
fill_field "Variant text" "Sync probe text edited." 16
click_name "Save"
sleep 1
CONTENT=$(db_scalar "SELECT content FROM instruction_variants WHERE id='$V_SYNC';")
assert_eq "$CONTENT" "Sync probe text edited." "step 1: the variant's stored text is the edited one"
sleep 1 # the DB-022 recalc settles (150 ms)
pill_reads "2 projects with unsynced changes"
# The column headers' "unsynced changes" state (MAIN-028) is SPAN
# text the bridge names not, AND the columns' dirty flags are served
# by the projects read alone — not event-driven (D-470's recorded
# matrix-side follow-up) — so the state's frame evidence is the
# STARTUP frame (01-initial.png, the never-synced prepare world, the
# initial projects read); the live column update after an edit stays
# pending with that follow-up. The pill's wording above is the tree
# fact; the DB rows the machine cause.
shot 03-two-dirty

echo "[s9] step 2: the pill's dialog — one row per dirty project"
click_name "2 projects with unsynced changes"
a11y_wait "Unsynced changes" 10
sleep 1 # the per-row target-file reads land
shot 04-dialog
a11y_dump >"$SMOKE_SHOTS/04-dialog-tree.txt"
# The rows are table-cell text — the bridge exposes no accessible
# name for them (the T-540 probes), so the dialog's own list is read
# from the frame by OCR (the automated read of the visual evidence);
# the counts the rows must equal are the pill's tree fact and the
# database's pairs.
DIALOG=$(ocr_region "$SMOKE_SHOTS/04-dialog.png" 100 110)
assert_contains "$DIALOG" "repos/r1/AGENTS.md" "step 2: r1's row carries its target file"
assert_contains "$DIALOG" "repos/r2/AGENTS.md" "step 2: r2's row carries its target file"

echo "[s9] step 3: run the sync FROM the dialog's Run sync button"
# While a modal is open the WebKitGTK a11y tree exposes ONLY the
# dialog (the document beneath collapses into one empty node — the
# T-540 probes), so the ONE "Run sync" the tree holds is the dialog's
# own start: the checklist's exact arm, proven by the dialog closing
# (reading 4) and the run that follows.
click_exact "Run sync"
a11y_wait_gone "Unsynced changes" 15
wait_until 30 1 sync_terminal 2
a11y_wait "Close" 15
click_exact "Close"
shot 05-run-from-dialog
R1=$(cat "$SMOKE_REPOS/r1/AGENTS.md")
assert_contains "$R1" "Sync probe text edited." "step 3: the dialog-started sync wrote r1's new text"
R2=$(cat "$SMOKE_REPOS/r2/AGENTS.md")
assert_contains "$R2" "Sync probe text edited." "step 3: the dialog-started sync wrote r2's new text"
pill_reads "no projects with unsynced changes"

echo "[s9] step 3's second half: dirty ONE project only"
click_name "Solo probe — r1: Not assigned"
sleep 1
PAIR=$(db_scalar "SELECT variant_id FROM project_instructions WHERE project_id='$P1' AND instruction_id='$SOLO_PROBE';")
assert_eq "$PAIR" "$V_SOLO" "the checkbox assigned Solo probe's main variant to r1 alone"
click_name "Edit instruction: Solo probe"
sleep 1
fill_field "Variant text" "Solo probe text edited." 16
click_name "Save"
sleep 2 # the recalc settles
pill_reads "1 project with unsynced changes"
shot 06-one-dirty

echo "[s9] step 4: open the pill's dialog again and run the sync from it"
click_name "1 project with unsynced changes"
a11y_wait "Unsynced changes" 10
sleep 1
shot 07-dialog-one
a11y_dump >"$SMOKE_SHOTS/07-dialog-one-tree.txt"
DIALOG=$(ocr_region "$SMOKE_SHOTS/07-dialog-one.png" 100 110)
assert_contains "$DIALOG" "repos/r1/AGENTS.md" "step 4: r1's row carries its target file"
assert_not_contains "$DIALOG" "repos/r2/AGENTS.md" "step 4: r2's clean row is absent"
click_exact "Run sync" # the dialog's own start — the only one the open modal exposes
a11y_wait_gone "Unsynced changes" 15
wait_until 30 1 sync_terminal 3
a11y_wait "Close" 15
click_exact "Close"
R1=$(cat "$SMOKE_REPOS/r1/AGENTS.md")
assert_contains "$R1" "Solo probe text edited." "step 4: the sync wrote the solo assignment's text"
pill_reads "no projects with unsynced changes"

echo "[s9] the DB-021 cross-check: hiding an assignment-free instruction adds nothing"
# The hide confirm is a ROW-fragment dialog: while it is open the
# WebKitGTK a11y tree collapses (the T-540 lesson — one empty node,
# recovered on close), so the confirm rides the keyboard: focus lands
# on Cancel, one Tab reaches Hide, Return submits. The database is
# the oracle; the pill's wording after is the tree fact.
click_name "Hide instruction: Filler two"
sleep 1 # the dialog opens; the tree collapses meanwhile
win_key "Tab" # focus: Cancel -> Hide
sleep 0.3
win_key "Return" # submit the confirm
sleep 2 # the hide lands and the DB-022 recalc settles
STATE=$(db_scalar "SELECT state FROM library_items WHERE title='Filler two';")
assert_eq "$STATE" "hidden" "DB-021: the hide landed (the instruction is hidden)"
pill_reads "no projects with unsynced changes"
a11y_wait "Run sync" 10 # the tree recovered after the dialog closed

echo "[s9] the DB-023 cross-check: a file-name change dirties; the old file stays"
R2_OLD=$(sha256sum "$SMOKE_REPOS/r2/AGENTS.md" | cut -d' ' -f1)
click_name "Edit project — r2"
a11y_wait "Project settings" 10
shot 09-settings
# The base-file pick, the s4-s6 keyboard path: the select's click
# opens the native option list (the options are exposed — as table
# cells whose FIRST a11y action is 'expand or contract', a press that
# does not commit), one Down moves the highlight onto CLAUDE.md, and
# Return commits it into the dialog's draft. The settings' select
# commits only the DRAFT (the Save is the send), so the pick's proof
# is the post-Save database read — a pick that never landed reddens
# exactly there.
click_name "Base file name"
sleep 0.8
win_key "Down" # the highlight: AGENTS.md -> CLAUDE.md
sleep 0.3
win_key "Return" # commit the highlighted option
sleep 1
POPUP=$(a11y find "CLAUDE.md" 2>/dev/null) || true
if grep -q "FOUND" <<<"$POPUP"; then
  win_key "Escape" # the popup stayed open — dismiss it, not the dialog
  sleep 0.5
fi
click_exact "Save"
a11y_wait_gone "Project settings" 15
BASE=$(db_scalar "SELECT base_name FROM projects WHERE id='$P2';")
assert_eq "$BASE" "CLAUDE.md" "DB-023: the settings save changed r2's base file name"
sleep 2
pill_reads "1 project with unsynced changes"
shot 10-dirty-filename
click_exact "Run sync"
wait_until 30 1 sync_terminal 4
a11y_wait "Close" 15
click_exact "Close"
shot 11-after-filename-sync
assert_contains "$(cat "$SMOKE_REPOS/r2/CLAUDE.md")" "Sync probe text edited." \
  "DB-023: the sync wrote r2's file under the NEW name"
R2_NEW=$(sha256sum "$SMOKE_REPOS/r2/AGENTS.md" | cut -d' ' -f1)
assert_eq "$R2_NEW" "$R2_OLD" "DB-023: the old file under the previous name was not deleted (bytes unmoved)"
pill_reads "no projects with unsynced changes"
echo "[s9] PASS: the pill's forms, the dialog's rows, the dialog-started runs, DB-021 and DB-023"
