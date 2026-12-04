#!/usr/bin/env bash
# S9's real-IPC pass, walked in the real desktop app (T-540; the
# scenario runs INSIDE the session launcher scripts/real-ipc-session.sh
# — the T-538 form, D-472). The card's steps (docs/manual-smoke.md,
# S9's entry): the pill's MAIN-026 wordings, the live "Unsynced
# changes" dialog with one row per dirty project (the target file
# fetched per row), the "Run sync" start FROM the dialog, the
# one-project-dirty state, and the DB-021/DB-023 cross-checks.
#
# The world (stage): "Sync probe" assigned Main to both r1 and r2
# (the checklist's prepare), "Solo probe" with NO assignment (its
# assignment lands through the UI in step 3, the checklist's own
# move), and the unassigned "Hide probe" — the DB-021 hide's target.
# The seeded schema is the app's own (D-472 reading 5); the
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
# visual evidence), never a state oracle. The columns' dirty marking
# (the live dot, T-542/D-478) is in the same cell-text class: the
# column header's a11y NAME is its tooltip sentence — identical for ok
# and dirty by the catalog's own shape (D-478), the sub-line is a
# bare span (D-485's lesson 7) and the dot itself is aria-hidden — so
# the marking's observation is the PER-COLUMN OCR read of the header
# band, cross-checked by the pill's tree wording and the DB rows (one
# DirtyState cache behind pill, dialog and dots, D-478). A WebKitGTK
# bridge lesson this walk adds to D-472's list: while a modal is open
# the a11y tree exposes ONLY the dialog (the document beneath
# collapses into one empty node), so the one "Run sync" the open
# dialog's tree holds is the dialog's own start — and a confirm
# mounted at a ROW fragment (the hide ask) is not exposed at all:
# such confirms ride the KEYBOARD (focus lands on Cancel; one Tab
# reaches the confirm; Return submits), with the database as the
# oracle.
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
  # --- The world: Sync probe (both projects) + Solo + Hide probes ----
  source "$SMOKE_REAL_IPC/seed.sh"
  stage_dirs
  make_repo "$SMOKE_REPOS/r1"
  make_repo "$SMOKE_REPOS/r2"
  apply_migrations
  seed_sql "
    INSERT INTO library_items (id, kind, position, heading_level, title, state, created_at, updated_at)
    VALUES ('$SYNC_PROBE', 'instruction', 1, NULL, 'Sync probe', 'active', '$TS', '$TS'),
           ('$SOLO_PROBE', 'instruction', 2, NULL, 'Solo probe', 'active', '$TS', '$TS'),
           ('019a0000-0000-7000-8000-0000000000f1', 'instruction', 3, NULL, 'Hide probe', 'active', '$TS', '$TS');
    INSERT INTO instruction_variants (id, instruction_id, name, content, is_main, state, created_at, updated_at)
    VALUES ('$V_SYNC', '$SYNC_PROBE', 'Main', 'Sync probe text.', 1, 'active', '$TS', '$TS'),
           ('$V_SOLO', '$SOLO_PROBE', 'Main', 'Solo probe text.', 1, 'active', '$TS', '$TS'),
           ('019a0000-0000-7000-8000-0000000000g1', '019a0000-0000-7000-8000-0000000000f1', 'Main',
            'Hide probe text.', 1, 'active', '$TS', '$TS');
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
  echo "[s9] stage complete: Sync probe on r1/r2 + Solo and Hide probes unassigned"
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

# The matrix columns' sub-line band (THIS world's layout, measured on
# the runs): the project columns' sub-lines paint at y 94-105 — the
# y=80 h=30 band holds them (14 px above, 5 below; the body row's top
# sits just past the band's bottom edge, so the crop stays the
# sub-lines' own) — and the two columns sit at x 320-480 (r1) and
# x 480-630 (r2); the band is scoped per column so the read names
# WHICH column carries the marking (the full-width band would only
# count). The dirty marking renders the dot glyph beside the fixed
# "unsynced changes" text (one v-else-if branch), the clean one the
# short last-sync stamp.
column_band() { # image column -> that column's sub-line band text
  local x w
  case "$2" in
    r1) x=320 w=160 ;;
    r2) x=480 w=150 ;;
    *)
      echo "FAIL: unknown column [$2]" >&2
      return 1
      ;;
  esac
  ocr_region "$SMOKE_SHOTS/$1.png" 80 30 "$x" "$w"
}

# The clean column's positive: the band must read the short stamp
# (day-month-time, "Dec 4, 7:26 AM" shape) — the liveness check that
# the crop landed on the column's sub-line, so a dead read cannot pass
# the not-unsynced checks above as "clean".
assert_clean_subline() { # text what
  if ! [[ "$1" =~ [A-Z][a-z]{2}\ [0-9]{1,2},\ [0-9]{1,2}:[0-9]{2} ]]; then
    echo "FAIL: $2: the clean sub-line read no stamp: [$1]" >&2
    return 1
  fi
  echo "  ok: $2"
}

sleep 2

echo "[s9] step 0: the focus step, then the initial frame + the served tree"
# Lesson 8 (D-475): the grid body sometimes paints NOTHING until the
# first a11y-focus interaction — in this world the frame right after
# the readiness preflight is the toolbar-only ~6 KB one (non-blank is
# not "rendered"), so the grid's focus STEP runs BEFORE the first
# frame read, in the T-541-proven form (D-479): the a11y focus call
# on the grid's own aria label. On this bridge the ATK grab_focus
# answer for the grid's node is False (observed in every walk) — the
# focus itself does not land, and the outcome this step is used for
# is the PAINT: the band reads below verify it (an unpainted grid
# reddens them). The driver's own verdict decides the step: NO MATCH
# (the label never appeared) and any non-transient driver error fail
# loudly; rc 2 (found, the focus press refused) and a bridge still
# transient after the a11y wrapper's retries are tolerated with the
# paint check as the verdict.
FOCUS_OUT="" FOCUS_RC=0
FOCUS_OUT=$(a11y focus "Assignment matrix: instructions by project") || FOCUS_RC=$?
echo "  [a11y] $FOCUS_OUT"
if ((FOCUS_RC == 0)); then
  :
elif ((FOCUS_RC == 2)); then
  echo "  [a11y] the focus press was refused (rc 2, tolerated; the band reads below verify the paint)"
elif ((FOCUS_RC == 3)); then
  echo "  [a11y] the focus step's bridge stayed transient (rc 3, tolerated; the band reads below verify the paint)"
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
# The prepare world's own marking (read-derived — a never-synced
# project with assignments IS dirty, DB-021): both columns carry the
# dot before the prepare's one sync; the machine oracles are the
# pill's startup wording (the count, in the tree dump above) and the
# never-synced rows (the cause), the effect the file that sync
# writes.
pill_reads "2 projects with unsynced changes"
NEVER_SYNCED=$(db_scalar "SELECT COUNT(*) FROM projects WHERE last_synced_at IS NULL;")
assert_eq "$NEVER_SYNCED" "2" "step 0: both projects are never-synced (the read-derived dirty cause)"
assert_contains "$(column_band 01-initial r1)" "unsynced changes" \
  "step 0: r1's column carries the prepare world's dirty marking"
assert_contains "$(column_band 01-initial r2)" "unsynced changes" \
  "step 0: r2's column carries the prepare world's dirty marking"

echo "[s9] the prepare's one sync (the pill empties, MAIN-026's zero form)"
click_exact "Run sync"
wait_until 30 1 sync_terminal 1
a11y_wait "Close" 15
click_exact "Close"
# The post-run projects read is fire-and-forget, and the clean stamp
# (the never-synced note's replacement) only renders once it lands —
# the columnheader's a11y NAME is that read's own marker (the
# tooltip's "no successful sync yet." gives way to "last successful
# sync:"), so the tree is waited on BEFORE the frame is grabbed (a
# frozen PNG cannot be re-read into a later state).
a11y_wait "last successful sync" 15
shot 02-baseline-done
pill_reads "no projects with unsynced changes"
assert_contains "$(cat "$SMOKE_REPOS/r1/AGENTS.md")" "Sync probe text." "baseline: r1's file holds the probe text"
# The settled clean state after the prepare sync: the bands read the
# clean stamps, no "unsynced" — the END STATE (the run's post-run
# read also re-derives the set, so the live-clear direction itself —
# the fold clearing the dot without a read — is D-478's shell pin
# 2's proof, not this frame's).
C_R1=$(column_band 02-baseline-done r1)
assert_not_contains "$C_R1" "unsynced" "baseline: the prepare sync left r1's column clean"
assert_clean_subline "$C_R1" "baseline: r1's clean sub-line reads the last-sync stamp"
C_R2=$(column_band 02-baseline-done r2)
assert_not_contains "$C_R2" "unsynced" "baseline: the prepare sync left r2's column clean"
assert_clean_subline "$C_R2" "baseline: r2's clean sub-line reads the last-sync stamp"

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
# The columns' LIVE dirty dots (MAIN-028; T-542/D-478: the header joins
# the sync store's state://dirty folds by the served column id — the
# same one DirtyState cache the pill reads). No re-read sits between
# the edit and this observation (the no-re-read mechanism itself is
# the shell pins' proof, D-478; this walk observes the real chain's
# outcome). The bridge names no cell text and the dot is aria-hidden,
# so the marking's observation is the per-column OCR read of the
# header band (the automated read of the visual evidence); the machine
# oracles are the pill's tree wording above and the assignment rows
# below — the one-cache agreement D-478 pins at the component level,
# observed live here.
DIRTY_CAUSE=$(db_scalar "SELECT COUNT(*) FROM project_instructions WHERE variant_id='$V_SYNC';")
assert_eq "$DIRTY_CAUSE" "2" "step 1: both projects carry the edited variant's pair (the dirty cause)"
shot 03-two-dirty
assert_contains "$(column_band 03-two-dirty r1)" "unsynced changes" \
  "step 1: r1's column dot is live (the marking followed the edit)"
assert_contains "$(column_band 03-two-dirty r2)" "unsynced changes" \
  "step 1: r2's column dot is live (the marking followed the edit)"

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
# One project dirty: r1's column carries the marking, r2's stays at
# its clean stamp — the per-column read discriminates WHICH column
# (the pill counts; the dots name the column). The DB cause: the solo
# pair landed on r1 alone (the PAIR assert above) and only that one
# variant's text changed.
SOLO_CAUSE=$(db_scalar "SELECT COUNT(*) FROM project_instructions WHERE variant_id='$V_SOLO';")
assert_eq "$SOLO_CAUSE" "1" "step 3: the edited solo variant holds one pair (the dirty cause)"
assert_contains "$(column_band 06-one-dirty r1)" "unsynced changes" \
  "step 3: r1's column dot is live (the solo assignment's edit dirtied it)"
C_R2=$(column_band 06-one-dirty r2)
assert_not_contains "$C_R2" "unsynced" "step 3: r2's column stays clean (its pair did not change)"
assert_clean_subline "$C_R2" "step 3: r2's clean sub-line reads the last-sync stamp"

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
click_name "Hide instruction: Hide probe"
sleep 1 # the dialog opens; the tree collapses meanwhile
win_key "Tab" # focus: Cancel -> Hide
sleep 0.3
win_key "Return" # submit the confirm
sleep 2 # the hide lands and the DB-022 recalc settles
STATE=$(db_scalar "SELECT state FROM library_items WHERE title='Hide probe';")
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
# DB-023's column half: the pill counts r2 dirty (the base-name change
# dirtied its build), but r2's column shows the WARNING marking — the
# new target file does not exist yet, and the read's deleted verdict
# outranks the live dirty one (D-478's precedence: a dirty event never
# promotes a column the read shows deleted). The dot is legitimately
# invisible here; the sync below writes the new target and restores
# the clean marking.
C_R1=$(column_band 10-dirty-filename r1)
assert_not_contains "$C_R1" "unsynced" "DB-023: r1's column stays clean"
assert_clean_subline "$C_R1" "DB-023: r1's clean sub-line reads the last-sync stamp"
assert_contains "$(column_band 10-dirty-filename r2)" "target deleted" \
  "DB-023: r2's column carries the deleted warning (the precedence over the live dot)"
# The deleted verdict's own machine cause (round-2 P3-1): the new
# target does not exist yet at this moment — the fs fact the warning
# names (a spurious warning for any dirty column would lose its
# cause here).
if [[ -e "$SMOKE_REPOS/r2/CLAUDE.md" ]]; then
  echo "FAIL: DB-023: the new target file already exists before the sync wrote it" >&2
  exit 1
fi
echo "  ok: DB-023: the new target is absent before the sync (the deleted verdict's cause)"
click_exact "Run sync"
wait_until 30 1 sync_terminal 4
a11y_wait "Close" 15
click_exact "Close"
# The deleted-to-ok flip needs the post-run projects read (round-2
# P2-1 — the same race the prepare sync's wait closes): r2's own
# name is the marker — the r2-prefixed, lowercase "last successful
# sync" (the deleted sentence carries capital "Last", so only the
# ok title matches; a generic fragment would pass on r1's name
# alone). The frame is grabbed only after the tree flipped.
a11y_wait "r2 — last successful sync" 15
shot 11-after-filename-sync
# The settled clean state after the filename run: the new target was
# written, so r2's warning marking gives way to the stamp — the END
# STATE again (the post-run read re-derives the set; the live-clear
# direction is D-478's shell pin 2's proof), and the pill's zero form
# above is the count oracle.
C_R1=$(column_band 11-after-filename-sync r1)
assert_not_contains "$C_R1" "unsynced" "DB-023: r1's column stays clean after the filename sync"
assert_clean_subline "$C_R1" "DB-023: r1's clean sub-line reads the last-sync stamp"
C_R2=$(column_band 11-after-filename-sync r2)
assert_not_contains "$C_R2" "unsynced" "DB-023: the filename sync left r2's column clean (the new target written)"
assert_clean_subline "$C_R2" "DB-023: r2's clean sub-line reads the last-sync stamp"
assert_contains "$(cat "$SMOKE_REPOS/r2/CLAUDE.md")" "Sync probe text edited." \
  "DB-023: the sync wrote r2's file under the NEW name"
R2_NEW=$(sha256sum "$SMOKE_REPOS/r2/AGENTS.md" | cut -d' ' -f1)
assert_eq "$R2_NEW" "$R2_OLD" "DB-023: the old file under the previous name was not deleted (bytes unmoved)"
pill_reads "no projects with unsynced changes"
echo "[s9] PASS: the pill's forms, the dialog's rows, the dialog-started runs, the columns' live dots, DB-021 and DB-023"
