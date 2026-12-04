#!/usr/bin/env bash
# S3b's remaining real-IPC halves, walked in the real desktop app
# (T-538, the first application; the scenario runs INSIDE the session
# launcher scripts/real-ipc-session.sh — see D-472 for the form).
#
# The card's pending halves (docs/manual-smoke.md, S3b's entry; D-466):
#   1. step 4's colliding restore refusal — the confirm lands, the
#      panel's error region answers, and nothing changes;
#   2. LIB-026's no-change-save version count — a save with no change
#      records no new revision.
# D-466 closed steps 1-3's list/restore halves; this scenario re-visits
# the History panel and step 3's restore, and the Prepare history is
# re-staged through the UI (each edit its own revision) because step 4's
# refusal needs the exact state the Prepare leaves behind.
#
# The world (stage): one project column r1, then "History probe" with
# the variants Main and Second. The seeded schema is the app's own (D-472
# reading 5); every version the checklist needs is created by the UI's
# own sends, never by the seed.
#
# The editor closes on every Save (the dialog hides with the 'save'
# verdict), so each edit cycle is reopen -> edit -> Save; the row's
# title for the next reopen always comes from the database.
#
# The driving is accessibility-based (the app's aria labels); the
# oracle: the revisions table over the live database, the variant
# states, and the frame grabs in SMOKE_SHOTS.
#
# Exit status: 0 — both halves observed; nonzero — the failed step named
# on stderr, the tree dumps and frames stay in SMOKE_SHOTS.

set -euo pipefail

case "${1:-}" in
stage) ;;
run) ;;
*)
  echo "usage: $0 stage|run (the session launcher's contract)" >&2
  exit 1
  ;;
esac

INSTRUCTION_ID="019a0000-0000-7000-8000-0000000000a1"
SECOND_ID="019a0000-0000-7000-8000-0000000000b2"

if [[ "${1:-}" == "stage" ]]; then
  # --- The world: r1 + History probe (Main, Second) -----------------------
  source "$SMOKE_REAL_IPC/seed.sh"
  stage_dirs
  make_repo "$SMOKE_REPOS/r1"
  apply_migrations
  seed_sql "
    INSERT INTO projects (id, path, path_key, name, label, color, description, state, added_via, sort_order,
                          scheme, base_name, extra_local_enabled, extra_local_position,
                          extra_project_enabled, extra_project_position, last_synced_at, last_synced_hash,
                          created_at, updated_at, archived_at)
    VALUES ('019a0000-0000-7000-8000-0000000000p1', '$SMOKE_REPOS/r1', '$SMOKE_REPOS/r1', 'r1', 'R1', 'red', '',
            'active', 'manual', 1, 'A', 'AGENTS.md', 0, 'end', 0, 'end', NULL, NULL, '$TS', '$TS', NULL);
    INSERT INTO library_items (id, kind, position, heading_level, title, state, created_at, updated_at)
    VALUES ('$INSTRUCTION_ID', 'instruction', 1, NULL, 'History probe', 'active', '$TS', '$TS');
    INSERT INTO instruction_variants (id, instruction_id, name, content, is_main, state, created_at, updated_at)
    VALUES ('019a0000-0000-7000-8000-0000000000b1', '$INSTRUCTION_ID', 'Main',
            'History main text.', 1, 'active', '$TS', '$TS'),
           ('$SECOND_ID', '$INSTRUCTION_ID', 'Second',
            'Second variant text.', 0, 'active', '$TS', '$TS');
  "
  echo "[s3b] stage complete: r1 + History probe (Main, Second)"
  exit 0
fi

# ============================ the run =======================================

source "$SMOKE_REAL_IPC/drivers.sh"

sleep 2 # let the first render settle after the launcher's readiness

echo "[s3b] step 0: the lesson-8 focus step, then the initial frame + the served tree"
# Lesson 8 (D-475): the grid body sometimes paints NOTHING until the
# first a11y-focus interaction — non-blank is not "rendered" — and
# this scenario's first frame read (the shot below) ran before any
# a11y call before this step existed (the fork's first arm), so the
# grid's focus STEP is inserted before that read, in the T-541-proven
# form (D-479), local like S9's (the T-554 precedent, D-490): the
# a11y focus call on the grid's own aria label. On this bridge the ATK
# grab_focus answer for the grid's node is False (observed in every
# walk) — the focus itself does not land, and the outcome the step is
# used for is the PAINT: the frames below are the walk's visual
# evidence, while this scenario's oracles stay the served tree, the
# database and the file log (no band OCR to verify the paint with).
# The driver's own verdict decides the step: NO MATCH (the label never
# appeared) and any non-transient driver error fail loudly; rc 2
# (found, the focus press refused) and a bridge still transient after
# the a11y wrapper's retries are tolerated.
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

echo "[s3b] step 2: rename the instruction (a change -> an update version)"
click_name "Edit instruction: History probe"
sleep 1
shot 02-editor-open
BEFORE=$(db_scalar "SELECT COUNT(*) FROM revisions;")
fill_field "Instruction name" "History probe v2" 13
click_name "Save"
sleep 1
AFTER=$(db_scalar "SELECT COUNT(*) FROM revisions;")
assert_eq "$AFTER" "$((BEFORE + 1))" "step 2: the rename recorded its update version"
TITLE=$(db_scalar "SELECT title FROM library_items WHERE id='$INSTRUCTION_ID';")
assert_eq "$TITLE" "History probe v2" "step 2: the stored title is the renamed one"

echo "[s3b] step 3: edit Main's text (the second update version)"
click_name "Edit instruction: $TITLE"
sleep 1
fill_field "Variant text" "History main text, edited." 18
click_name "Save"
sleep 1
AFTER=$(db_scalar "SELECT COUNT(*) FROM revisions;")
assert_eq "$AFTER" "$((BEFORE + 2))" "step 3: the text edit recorded its update version"

echo "[s3b] step 4: soft-delete Second (the delete version)"
click_name "Edit instruction: $TITLE"
sleep 1
click_name "Delete variant — Second"
sleep 0.5
shot 03-delete-confirm
a11y_dump >"$SMOKE_SHOTS/03-delete-tree.txt"
click_exact "Delete"
sleep 1
STATE=$(db_scalar "SELECT state FROM instruction_variants WHERE id='$SECOND_ID';")
assert_eq "$STATE" deleted "step 4: the seed's Second variant is soft-deleted"
AFTER=$(db_scalar "SELECT COUNT(*) FROM revisions;")
assert_eq "$AFTER" "$((BEFORE + 3))" "step 4: the delete recorded its version"
win_key "Escape" # the editor stays open past the confirm — close it clean
sleep 0.5

echo "[s3b] step 5+6: reopen, open the History panel, restore from the delete row"
click_name "Edit instruction: $TITLE"
sleep 1
click_exact "History"
sleep 1
shot 04-history-open
a11y_dump >"$SMOKE_SHOTS/04-history-tree.txt"
click_name "Restore variant"
sleep 0.5
shot 05-restore-confirm
a11y_dump >"$SMOKE_SHOTS/05-restore-tree.txt"
click_exact "Restore"
sleep 1
STATE=$(db_scalar "SELECT state FROM instruction_variants WHERE id='$SECOND_ID';")
assert_eq "$STATE" active "step 6: the restored variant is active again"
REVS=$(db_scalar "SELECT GROUP_CONCAT(op, ',') FROM (SELECT op FROM revisions WHERE entity_type='variant' AND entity_id='$SECOND_ID' ORDER BY rev_no);")
assert_contains "$REVS" restore "step 6: the restore recorded its own version"
shot 06-after-restore

echo "[s3b] step 7: delete Second again (checklist step 4's first half)"
win_key "Escape" # close the History panel; the editor stays beneath
sleep 0.5
click_name "Delete variant — Second"
sleep 0.5
shot 07-second-delete-confirm
click_exact "Delete"
sleep 1
STATE=$(db_scalar "SELECT state FROM instruction_variants WHERE id='$SECOND_ID';")
assert_eq "$STATE" deleted "step 7: Second is soft-deleted again"

echo "[s3b] step 8: create the active name twin 'Second'"
click_name "Copy of main"
sleep 0.5
shot 08-add-variant
a11y_dump >"$SMOKE_SHOTS/08-add-variant-tree.txt"
fill_field "Variant name" "Second" 12
click_name "Save"
sleep 1
STATE=$(db_scalar "SELECT state FROM instruction_variants WHERE name='Second' AND instruction_id='$INSTRUCTION_ID' AND state='active';")
assert_eq "$STATE" active "step 8: the active name twin exists"
AFTER=$(db_scalar "SELECT COUNT(*) FROM revisions;")

echo "[s3b] step 9 = LIB-026: a no-change save adds no version"
click_name "Edit instruction: $TITLE"
sleep 1
a11y_dump >"$SMOKE_SHOTS/09-step9-editor-tree.txt"
# A clean draft's Save is NOT dirty-gated: the press lands, closes the
# editor and sends nothing (the dirty gate reads the fields before the
# send). The observability: the editor must CLOSE (its fields leave
# the tree) — that proves the press landed; the version count is the
# no-version criterion.
click_name "Save"
a11y_wait_gone "Instruction name" 15
sleep 1
COUNT2=$(db_scalar "SELECT COUNT(*) FROM revisions;")
assert_eq "$COUNT2" "$AFTER" "LIB-026: the clean-draft save closed the editor and recorded no version"

echo "[s3b] step 10 = the colliding restore refusal (checklist step 4)"
click_name "Edit instruction: $TITLE"
sleep 1
a11y_wait "History" 15
click_exact "History"
sleep 1
shot 09-history-before-collision
# The OLDER delete row's restore command: the panel lists its rows
# newest-first and only the DELETE rows carry a Restore button — the
# second match is the older delete (the frame at step 11 confirms the
# older row was the focused one).
click_name_at "Restore variant" 1
sleep 0.5
shot 10-collision-confirm
a11y_dump >"$SMOKE_SHOTS/10-collision-tree.txt"
click_exact "Restore"
sleep 1
shot 11-collision-refusal
# The refusal's machine oracle: the backend's own journal names the
# typed refusal (the store's active-name gate, E_VALIDATION naming
# variant_name) — "nothing changed" alone would also hold for a press
# that never landed.
APP_LOG=$(ls "$SMOKE_APP_DATA"/logs/eunomiasync."$(date -u +%F)".log 2>/dev/null | head -n 1)
assert_file_contains "$APP_LOG" 'restoring a variant failed code="E_VALIDATION"' "step 10: the backend recorded the typed refusal"
STATE=$(db_scalar "SELECT state FROM instruction_variants WHERE id='$SECOND_ID';")
assert_eq "$STATE" deleted "the refused restore changed nothing (still deleted)"
COUNT3=$(db_scalar "SELECT COUNT(*) FROM revisions;")
assert_eq "$COUNT3" "$AFTER" "the refused restore recorded no version"
echo "[s3b] PASS: the colliding restore refusal + LIB-026's no-change-save count"
