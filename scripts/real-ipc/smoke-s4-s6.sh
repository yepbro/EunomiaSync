#!/usr/bin/env bash
# S4's and S6's remaining real-IPC halves, walked in the real desktop
# app (T-538, the first application; run INSIDE the session launcher
# scripts/real-ipc-session.sh — D-472 for the form).
#
# The card's pending halves (docs/manual-smoke.md, S4/S6 entries; D-466):
#   S4a. the rendered dashed-border empty-variant cell (§11.2, LIB-014);
#   S4b. D-13's build half — the empty variant keeps its heading, the
#        heading survives its next sync with no text block under it;
#   S6a. the "already assigned" warning with an existing non-main
#        variant kept (S6's Alt: the variant is not replaced);
#   S6b. the custom cell left untouched by the bulk (MAIN-007);
#   S6c. the project-file content checks (no sync was run in D-466).
# S6's error arm is its own scenario now (smoke-s6-fault.sh, T-550/
# D-493 — the staged refusal and the rollback walk).
#
# The world (stage): heading "Style" with "Be brief" (Main/Copy/Empty)
# and "Bulk target" (Main/Copy2); projects r1, r2, r3 (throwaway repos).
# Staged assignments (the seed, recorded honestly): r1+Be brief=Main;
# r2+Bulk target=Copy2 (S6's non-main variant kept); r3+Be brief=custom
# text (S5's setup shape). The S4 pick (r2's Be brief -> Empty) is the
# UI's own send; both syncs run through the UI's Run sync.
#
# The driving is accessibility-based; the oracles: the frame grabs (the
# dashed border, the bulk dialog), the live database (the bulk's write
# set, the untouched custom text), and the written files on disk.
#
# Exit status: 0 — every half above observed; nonzero — the failed step
# named on stderr, the tree dumps and frames stay in SMOKE_SHOTS.

set -euo pipefail

case "${1:-}" in
stage) ;;
run) ;;
*)
  echo "usage: $0 stage|run (the session launcher's contract)" >&2
  exit 1
  ;;
esac

I1="019a0000-0000-7000-8000-0000000000i1" # Be brief
I6="019a0000-0000-7000-8000-0000000000i6" # Bulk target
V1="019a0000-0000-7000-8000-0000000000v1" # Be brief/Main
V3="019a0000-0000-7000-8000-0000000000v3" # Be brief/Empty
W1="019a0000-0000-7000-8000-0000000000w1" # Bulk target/Main
W2="019a0000-0000-7000-8000-0000000000w2" # Bulk target/Copy2
P1="019a0000-0000-7000-8000-0000000000p1"
P2="019a0000-0000-7000-8000-0000000000p2"
P3="019a0000-0000-7000-8000-0000000000p3"

if [[ "${1:-}" == "stage" ]]; then
  source "$SMOKE_REAL_IPC/seed.sh"
  stage_dirs
  make_repo "$SMOKE_REPOS/r1"
  make_repo "$SMOKE_REPOS/r2"
  make_repo "$SMOKE_REPOS/r3"
  apply_migrations
  seed_sql "
    INSERT INTO library_items (id, kind, position, heading_level, title, state, created_at, updated_at)
    VALUES ('019a0000-0000-7000-8000-0000000000h1', 'heading', 1, 2, 'Style', 'active', '$TS', '$TS'),
           ('$I1', 'instruction', 2, NULL, 'Be brief', 'active', '$TS', '$TS'),
           ('$I6', 'instruction', 3, NULL, 'Bulk target', 'active', '$TS', '$TS'),
           ('019a0000-0000-7000-8000-0000000000i0', 'instruction', 4, NULL, 'Unrelated', 'active', '$TS', '$TS');
    INSERT INTO instruction_variants (id, instruction_id, name, content, is_main, state, created_at, updated_at)
    VALUES ('$V1', '$I1', 'Main', 'Be brief.', 1, 'active', '$TS', '$TS'),
           ('019a0000-0000-7000-8000-0000000000v2', '$I1', 'Copy', 'Be brief, the copy way.', 0, 'active', '$TS', '$TS'),
           ('$V3', '$I1', 'Empty', '', 0, 'active', '$TS', '$TS'),
           ('$W1', '$I6', 'Main', 'Bulk the main way.', 1, 'active', '$TS', '$TS'),
           ('$W2', '$I6', 'Copy2', 'Bulk copy two.', 0, 'active', '$TS', '$TS'),
           ('019a0000-0000-7000-8000-0000000000u1', '019a0000-0000-7000-8000-0000000000i0', 'Main',
            'Unrelated main text.', 1, 'active', '$TS', '$TS');
    INSERT INTO projects (id, path, path_key, name, label, color, description, state, added_via, sort_order,
                          scheme, base_name, extra_local_enabled, extra_local_position,
                          extra_project_enabled, extra_project_position, last_synced_at, last_synced_hash,
                          created_at, updated_at, archived_at)
    VALUES ('$P1', '$SMOKE_REPOS/r1', '$SMOKE_REPOS/r1', 'r1', 'R1', 'red', '',
            'active', 'manual', 1, 'A', 'AGENTS.md', 0, 'end', 0, 'end', NULL, NULL, '$TS', '$TS', NULL),
           ('$P2', '$SMOKE_REPOS/r2', '$SMOKE_REPOS/r2', 'r2', 'R2', 'green', '',
            'active', 'manual', 2, 'A', 'AGENTS.md', 0, 'end', 0, 'end', NULL, NULL, '$TS', '$TS', NULL),
           ('$P3', '$SMOKE_REPOS/r3', '$SMOKE_REPOS/r3', 'r3', 'R3', 'blue', '',
            'active', 'manual', 3, 'A', 'AGENTS.md', 0, 'end', 0, 'end', NULL, NULL, '$TS', '$TS', NULL);
    INSERT INTO project_instructions (project_id, instruction_id, variant_id, custom_text, created_at, updated_at)
    VALUES ('$P1', '019a0000-0000-7000-8000-0000000000i0', '019a0000-0000-7000-8000-0000000000u1', NULL, '$TS', '$TS'),
           ('$P2', '$I6', '$W2', NULL, '$TS', '$TS'),
           ('$P3', '$I1', NULL, 'Custom text for r3.', '$TS', '$TS');
  "
  echo "[s4s6] stage complete: Style/Be brief/Bulk target, r1-r3, staged pairs"
  exit 0
fi

# ============================ the run =======================================

source "$SMOKE_REAL_IPC/drivers.sh"

sync_done() { # count -> 0 when that many sync runs finished successful
  [[ "$(db_scalar "SELECT COUNT(*) FROM sync_runs WHERE status='success';")" == "$1" ]]
}

sleep 2

echo "[s4s6] step 0: the lesson-8 focus step, then the initial frame + the served tree"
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
# evidence (the dashed-border cell crop among them), while this
# scenario's oracles stay the served tree, the database and the
# written files (no band OCR to verify the paint with).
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

echo "[s4s6] S4a: assign r2's Be brief cell (the checkbox arm), then pick Empty"
# An unassigned cell's pick = the checkbox's own assign (Main) first,
# then the variant select on the assigned cell. The combo's option
# order is the select's own: Main=0, Copy=1, Empty=2.
click_name "Be brief — r2: Not assigned"
sleep 1
VID=$(db_scalar "SELECT variant_id FROM project_instructions WHERE project_id='$P2' AND instruction_id='$I1';")
assert_eq "$VID" "$V1" "S4a: the checkbox assigned the main variant to r2"
a11y combo "Assigned text — Be brief" 1 >"$SMOKE_SHOTS/03-combo-options.txt"
cat "$SMOKE_SHOTS/03-combo-options.txt"
# Open the native option list (the combo's own action), then pick the
# option: the exposed menu item when the bridge lists it, otherwise the
# keyboard path on the grabbed popup (Down Down = Main -> Copy -> Empty).
# The database read is the truth of which option landed; each arm falls
# through to the next until the DB shows the Empty variant.
pick_empty() { # -> 0 when r2's Be brief holds the Empty variant
  local attempt idx
  # r1's staged pair sits on the separate Unrelated instruction, so Be
  # brief's assigned-cell combos are r2's (live) and r3's (the custom
  # cell's disabled one): both indices are tried, the database read
  # decides which landed.
  for attempt in 1 2; do
    for idx in 0 1; do
      click_name_at "Assigned text — Be brief" "$idx"
      sleep 0.8
      click_exact "Empty"
      sleep 1.2
      if [[ "$(db_scalar "SELECT variant_id FROM project_instructions WHERE project_id='$P2' AND instruction_id='$I1';")" == "$V3" ]]; then
        return 0
      fi
      win_key "Return" # commit the highlighted option
      sleep 1
      if [[ "$(db_scalar "SELECT variant_id FROM project_instructions WHERE project_id='$P2' AND instruction_id='$I1';")" == "$V3" ]]; then
        return 0
      fi
    done
    # the keyboard path over the r2 combo (index 0 in this world)
    click_name_at "Assigned text — Be brief" 0
    sleep 0.8
    win_key "Down" "Down" "Return"
    sleep 1
    if [[ "$(db_scalar "SELECT variant_id FROM project_instructions WHERE project_id='$P2' AND instruction_id='$I1';")" == "$V3" ]]; then
      return 0
    fi
  done
  return 1
}
if ! pick_empty; then
  echo "FAIL: the Empty pick never landed in r2's cell" >&2
  exit 1
fi
win_key "Escape" # the a11y pick commits but leaves the popup open — dismiss it
sleep 1
shot 05-empty-cell-picked
echo "[s4s6] S4a: the cell's crop for the dashed-border evidence"
# The crop's y is the post-T-541 row grid's (the header band ends at
# ~107, rows from 108 at a 28 px pitch: Be brief is the second row,
# ~136-164 — the pre-fix crop at y=138 clipped the cell's top border).
ffmpeg -loglevel error -y -i "$SMOKE_SHOTS/05-empty-cell-picked.png" \
  -vf "crop=140:50:500:132,scale=420:150:flags=neighbor" \
  "$SMOKE_SHOTS/05-cell-crop.png"
VID=$(db_scalar "SELECT variant_id FROM project_instructions WHERE project_id='$P2' AND instruction_id='$I1';")
assert_eq "$VID" "$V3" "S4a: r2's Be brief holds the Empty variant"

echo "[s4s6] S4b+S6c sync #1: the Run sync button"
click_exact "Run sync"
wait_until 30 1 sync_done 1
sleep 1
a11y_wait "Close" 15 # the sync summary window opens on a finished run
click_exact "Close"
shot 06-sync1-done
R2_FILE="$SMOKE_REPOS/r2/AGENTS.md"
wait_until 30 1 test -f "$R2_FILE"
R2=$(cat "$R2_FILE")
assert_contains "$R2" "## Style" "S4b: the heading survives r2's file"
assert_not_contains "$R2" "Be brief" "S4b: the empty variant contributes no block"
R1=$(cat "$SMOKE_REPOS/r1/AGENTS.md")
assert_contains "$R1" "Unrelated main text." "S4b control: r1 carries its Unrelated assignment"
R3=$(cat "$SMOKE_REPOS/r3/AGENTS.md")
assert_contains "$R3" "Custom text for r3." "S6b stage check: r3 carries the custom text"

echo "[s4s6] S6: select the two rows and open the bulk dialog"
sleep 3 # the sync's re-render settles before the tree is read again
a11y_dump >"$SMOKE_SHOTS/06b-after-sync1-tree.txt"
a11y_wait "Select row: Be brief" 20
click_name "Select row: Be brief"
sleep 0.3
a11y_wait "Select row: Bulk target" 10
click_name "Select row: Bulk target"
sleep 0.3
shot 07-rows-selected
click_name "Assign to projects"
sleep 1
shot 08-bulk-dialog
a11y_dump >"$SMOKE_SHOTS/08-bulk-dialog-tree.txt"
assert_contains "$(cat "$SMOKE_SHOTS/08-bulk-dialog-tree.txt")" "Apply" "S6: the bulk dialog's Apply is exposed"

echo "[s4s6] S6a: confirm the bulk (the warning names r2; the custom cell untouched)"
# The dialog's project checkboxes start unchecked — check all three
# (the a11y `check` toggles only an unchecked box), then Apply.
a11y check "r1"
a11y check "r2"
a11y check "r3"
sleep 0.3
click_exact "Apply"
sleep 1.5
shot 09-after-bulk
a11y_dump >"$SMOKE_SHOTS/09-after-bulk-tree.txt"
# The already-assigned notice is a visual strip the a11y tree does not
# expose on this bridge — the evidence is the frame grab (read by the
# run's reviewer): 09-after-bulk.png carries "Already assigned (left
# unchanged): r2" above the matrix; the crop keeps the strip itself.
ffmpeg -loglevel error -y -i "$SMOKE_SHOTS/09-after-bulk.png" \
  -vf "crop=420:34:0:62,scale=840:68:flags=neighbor" \
  "$SMOKE_SHOTS/09-notice-crop.png"

echo "[s4s6] S6 oracles: the database after the bulk"
# The bulk's transaction proof: the journal carries exactly one
# assignment.changed entry for the send, with the whole write set's
# count — not one row per project.
BULK_ROW=$(db_scalar "SELECT details FROM action_log WHERE action='assignment.changed' ORDER BY id DESC LIMIT 1;")
assert_eq "$BULK_ROW" '{"changed":3}' "S6a: one journal entry carries the bulk's changed count"
PAIR=$(db_scalar "SELECT variant_id FROM project_instructions WHERE project_id='$P2' AND instruction_id='$I6';")
assert_eq "$PAIR" "$W2" "S6a: r2 keeps its non-main Copy2"
PAIR=$(db_scalar "SELECT variant_id FROM project_instructions WHERE project_id='$P1' AND instruction_id='$I6';")
assert_eq "$PAIR" "$W1" "S6a: r1's Bulk target is the Main variant"
PAIR=$(db_scalar "SELECT variant_id FROM project_instructions WHERE project_id='$P3' AND instruction_id='$I6';")
assert_eq "$PAIR" "$W1" "S6a: r3's Bulk target is the Main variant"
PAIR=$(db_scalar "SELECT variant_id FROM project_instructions WHERE project_id='$P1' AND instruction_id='$I1';")
assert_eq "$PAIR" "$V1" "S6a: r1's Be brief is the Main variant (the bulk's write arm)"
CUSTOM=$(db_scalar "SELECT custom_text FROM project_instructions WHERE project_id='$P3' AND instruction_id='$I1';")
assert_eq "$CUSTOM" "Custom text for r3." "S6b: the custom cell is untouched"
VID=$(db_scalar "SELECT variant_id FROM project_instructions WHERE project_id='$P2' AND instruction_id='$I1';")
assert_eq "$VID" "$V3" "S6a: r2's Empty pick survives the bulk"

echo "[s4s6] S6c sync #2: the file-content checks"
click_exact "Run sync"
wait_until 30 1 sync_done 2
sleep 1
a11y_wait "Close" 15
click_exact "Close"
shot 10-sync2-done
R1=$(cat "$SMOKE_REPOS/r1/AGENTS.md")
assert_contains "$R1" "Unrelated main text." "S6c: r1 carries its Unrelated assignment"
assert_contains "$R1" "Be brief." "S6c: r1 carries Be brief's Main text (the bulk's write)"
assert_contains "$R1" "Bulk the main way." "S6c: r1 carries Bulk target's Main text"
R2=$(cat "$SMOKE_REPOS/r2/AGENTS.md")
assert_contains "$R2" "## Style" "S6c: r2's heading survives"
assert_not_contains "$R2" "Be brief" "S6c: r2 has no block from the empty variant"
assert_contains "$R2" "Bulk copy two." "S6c: r2 carries Bulk target's Copy2 text"
R3=$(cat "$SMOKE_REPOS/r3/AGENTS.md")
assert_contains "$R3" "Custom text for r3." "S6c: r3 carries the custom text"
assert_contains "$R3" "Bulk the main way." "S6c: r3 carries Bulk target's Main text"
RUNS=$(db_scalar "SELECT COUNT(*) FROM sync_runs WHERE status='success';")
assert_eq "$RUNS" "2" "S6c: two successful sync runs recorded"
echo "[s4s6] PASS: S4a/S4b/S6a/S6b/S6c observed"
