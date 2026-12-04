#!/usr/bin/env bash
# S5's real-IPC pass, walked in the real desktop app (T-540; the
# scenario runs INSIDE the session launcher scripts/real-ipc-session.sh
# — the T-538 form, D-472). The card's deviation to close: D-472's run
# seeded r3's custom text straight into the database (S5's surface —
# the seed staged the Prepare state, never the flow); this walk stages
# the custom text through the CELL'S OWN "+" flow, the only road the
# checklist names (§8 S5 step 2).
#
# The card's steps (docs/manual-smoke.md, S5's entry):
#   1. "Edit" from the library: change the main variant's text; save.
#   2. In project 2's cell, press "+": write per-project custom text
#      (different from the variant text); save.
#   3. Open the library editor again and read the variant text.
#   4. From project 2's column menu, run "Clear column"; watch the
#      custom cell.
#   + the pass tail: after a sync, project 2's file carries the custom
#     text and project 1's the variant text (§9.2); deleting the custom
#     text is its own confirmation (UI-010) and assigns the main
#     variant back.
# The prefills are observed as the app serves them: a FRESH "+"
# cell's replace draft opens as the base variant's copy (the
# prototype's opening, landed by the variant_get fetch), which the
# step-2 text replaces wholesale; an EXISTING custom cell's field
# opens empty (T-357's own read — the store serves no custom text).
#
# The world (stage): "Custom probe" (the checklist's one instruction)
# and "Clear probe" (the deviation below), projects r1/r2; r1 and r2
# both assigned Custom probe=Main (the checklist's prepare), r2 also
# Clear probe=Main. The seeded schema is the app's own (D-472
# reading 5). The baseline sync ("one sync done — a clean baseline")
# is WALKED through the Run sync button, never seeded.
#
# A deviation, recorded honestly: the checklist's world is one
# instruction; with only the custom cell in r2's column, "Clear
# column" has no affected cell and sends nothing — a no-op whose press
# cannot be proven to have landed (the LIB-026 lesson, D-472). The
# world adds "Clear probe" (a variant-backed pair in r2's column) so
# the clear's write arm is falsifiable: the pair must vanish while the
# custom cell's pair stands.
#
# The driving is accessibility-based (the app's aria labels); the
# oracles: the live database (the variant's content, the assignment
# rows, the journal), the written files on disk, and the frame grabs
# and tree dumps in SMOKE_SHOTS. A WebKitGTK bridge lesson this walk
# adds to D-472's list: while a modal is open the a11y tree exposes
# ONLY the dialog (the document beneath collapses into one empty
# node), and a dialog mounted at a GRID-CELL fragment (the custom
# delete confirm) is not exposed at all — such confirms are driven by
# KEYBOARD (the focus lands on Cancel; one Tab reaches the confirm;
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

PROBE="019a0000-0000-7000-8000-0000000000i1" # Custom probe
CLEAR="019a0000-0000-7000-8000-0000000000i2" # Clear probe (the deviation)
VPROBE="019a0000-0000-7000-8000-0000000000v1" # Custom probe/Main
VCLEAR="019a0000-0000-7000-8000-0000000000v2" # Clear probe/Main
P1="019a0000-0000-7000-8000-0000000000p1"
P2="019a0000-0000-7000-8000-0000000000p2"

if [[ "${1:-}" == "stage" ]]; then
  # --- The world: Custom probe + Clear probe, r1/r2 -----------------------
  source "$SMOKE_REAL_IPC/seed.sh"
  stage_dirs
  make_repo "$SMOKE_REPOS/r1"
  make_repo "$SMOKE_REPOS/r2"
  apply_migrations
  seed_sql "
    INSERT INTO library_items (id, kind, position, heading_level, title, state, created_at, updated_at)
    VALUES ('$PROBE', 'instruction', 1, NULL, 'Custom probe', 'active', '$TS', '$TS'),
           ('$CLEAR', 'instruction', 2, NULL, 'Clear probe', 'active', '$TS', '$TS');
    INSERT INTO instruction_variants (id, instruction_id, name, content, is_main, state, created_at, updated_at)
    VALUES ('$VPROBE', '$PROBE', 'Main', 'Main text.', 1, 'active', '$TS', '$TS'),
           ('$VCLEAR', '$CLEAR', 'Main', 'Clear probe text.', 1, 'active', '$TS', '$TS');
    INSERT INTO projects (id, path, path_key, name, label, color, description, state, added_via, sort_order,
                          scheme, base_name, extra_local_enabled, extra_local_position,
                          extra_project_enabled, extra_project_position, last_synced_at, last_synced_hash,
                          created_at, updated_at, archived_at)
    VALUES ('$P1', '$SMOKE_REPOS/r1', '$SMOKE_REPOS/r1', 'r1', 'R1', 'red', '',
            'active', 'manual', 1, 'A', 'AGENTS.md', 0, 'end', 0, 'end', NULL, NULL, '$TS', '$TS', NULL),
           ('$P2', '$SMOKE_REPOS/r2', '$SMOKE_REPOS/r2', 'r2', 'R2', 'green', '',
            'active', 'manual', 2, 'A', 'AGENTS.md', 0, 'end', 0, 'end', NULL, NULL, '$TS', '$TS', NULL);
    INSERT INTO project_instructions (project_id, instruction_id, variant_id, custom_text, created_at, updated_at)
    VALUES ('$P1', '$PROBE', '$VPROBE', NULL, '$TS', '$TS'),
           ('$P2', '$PROBE', '$VPROBE', NULL, '$TS', '$TS'),
           ('$P2', '$CLEAR', '$VCLEAR', NULL, '$TS', '$TS');
  "
  echo "[s5] stage complete: Custom/Clear probe, r1/r2, the checklist's prepare pairs"
  exit 0
fi

# ============================ the run =======================================

source "$SMOKE_REAL_IPC/drivers.sh"

sync_terminal() { # count -> 0 when that many runs finished terminal
  [[ "$(db_scalar "SELECT COUNT(*) FROM sync_runs WHERE status != 'running';")" == "$1" ]]
}

sleep 2

echo "[s5] step 0: the lesson-8 focus step, then the initial frame + the served tree"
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
# database and the files (no band OCR to verify the paint with). The
# driver's own verdict decides the step: NO MATCH (the label never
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

echo "[s5] baseline: the one clean sync (the checklist's prepare)"
click_exact "Run sync"
wait_until 30 1 sync_terminal 1
a11y_wait "Close" 15
click_exact "Close"
shot 02-baseline-done
assert_contains "$(cat "$SMOKE_REPOS/r1/AGENTS.md")" "Main text." "baseline: r1's file holds the variant text"
assert_contains "$(cat "$SMOKE_REPOS/r2/AGENTS.md")" "Clear probe text." "baseline: r2's file holds the clear probe text"

echo "[s5] step 1: edit the main variant's text from the library"
click_name "Edit instruction: Custom probe"
sleep 1
REVS=$(db_scalar "SELECT COUNT(*) FROM revisions WHERE entity_type='variant' AND entity_id='$VPROBE';")
fill_field "Variant text" "Main text edited." 10
click_name "Save"
sleep 1
CONTENT=$(db_scalar "SELECT content FROM instruction_variants WHERE id='$VPROBE';")
assert_eq "$CONTENT" "Main text edited." "step 1: the variant's stored text is the edited one"
REVS2=$(db_scalar "SELECT COUNT(*) FROM revisions WHERE entity_type='variant' AND entity_id='$VPROBE';")
assert_eq "$REVS2" "$((REVS + 1))" "step 1: the edit recorded its update version"
sleep 1 # the DB-022 recalc settles (150 ms)
PILL_RC=0
PILL=$(a11y find "2 projects with unsynced changes") || PILL_RC=$?
if ((PILL_RC != 0)); then
  echo "FAIL: the pill's plural wording was not found in the tree (rc $PILL_RC)" >&2
  exit 1
fi
echo "  ok: step 1: the pill reads the plural form (both projects dirty, DB-021)"
# The columns' dirty state (MAIN-028) and the cells' missing "(changed)"
# mark are SPAN text — the bridge exposes no accessible name for them
# (the T-540 probes); the columns' verdict is event-driven since
# T-542/D-478 (the header joins the sync store's state://dirty folds —
# the pre-D-478 "served by the projects read alone" claim is retired,
# and S9's scenario now asserts the live marking per column, D-490).
# The machine half of the "no assignment change" claim is the pair's
# own row.
PAIR=$(db_scalar "SELECT COALESCE(variant_id, 'NULL') || '|' || COALESCE(custom_text, 'NULL') FROM project_instructions WHERE project_id='$P1' AND instruction_id='$PROBE';")
assert_eq "$PAIR" "$VPROBE|NULL" "step 1: r1's assignment row is untouched (a variant edit is no assignment change)"
shot 03-after-edit

echo "[s5] step 2: the custom text through the cell's own + flow"
click_name "Create a custom instruction — Custom probe — r2"
a11y_wait "Custom instruction — Custom probe — r2" 10
sleep 1.5 # the fresh cell's variant_get fetch lands the base copy into the replace draft
shot 04-custom-editor
a11y_dump >"$SMOKE_SHOTS/04-custom-editor-tree.txt"
# The fresh "+" cell's replace draft IS the base variant's copy (the
# prototype's opening — the first development run proved it: a fill
# over oldlen 0 saved the typed text CONCATENATED with the copy). The
# bridge cannot read an entry's content, so the fill clears the copy
# by length (17 = "Main text edited."), robust whether or not the
# fetch has landed; the exact stored text below is the replacement's
# own proof.
fill_field "Variant text" "Per-project custom text." 17
click_name "Save"
sleep 1
PAIR=$(db_scalar "SELECT COALESCE(variant_id, 'NULL') || '|' || COALESCE(custom_text, 'NULL') FROM project_instructions WHERE project_id='$P2' AND instruction_id='$PROBE';")
assert_eq "$PAIR" "NULL|Per-project custom text." "step 2: the custom text replaced the pair (MAIN-007)"
BULK=$(db_scalar "SELECT details FROM action_log WHERE action='assignment.changed' ORDER BY id DESC LIMIT 1;")
assert_eq "$BULK" '{"changed":1}' "step 2: the journal carries the custom send"
a11y_dump >"$SMOKE_SHOTS/05-custom-cell-tree.txt"
TREE=$(cat "$SMOKE_SHOTS/05-custom-cell-tree.txt")
assert_contains "$TREE" "Custom probe — r2: Assigned, custom text" "step 2: the cell names its custom state"
assert_contains "$TREE" "Edit the custom instruction — Custom probe — r2" "step 2: the edit icon appeared"
assert_contains "$TREE" "Delete the custom instruction — Custom probe — r2" "step 2: the delete icon appeared"
shot 05-custom-cell

echo "[s5] step 3: reopen the library editor — the shared variant is untouched"
click_name "Edit instruction: Custom probe"
sleep 1.5 # the editor's own variant_get read settles into the draft
shot 06-editor-variant
a11y_dump >"$SMOKE_SHOTS/06-editor-variant-tree.txt"
# The field's served text is frame evidence (06-editor-variant.png —
# the bridge reads no entry content); the stored fact is the machine
# oracle:
CONTENT=$(db_scalar "SELECT content FROM instruction_variants WHERE id='$VPROBE';")
assert_eq "$CONTENT" "Main text edited." "step 3: the stored variant text is unchanged by step 2"
win_key "Escape" # a clean draft closes with no guard
a11y_wait_gone "Instruction name" 10

echo "[s5] step 4: Clear column on r2 — the custom cell must stand (MAIN-007)"
click_name "Column actions — r2"
a11y_wait "Clear column" 10
shot 06-column-menu
click_name "Clear column"
sleep 1.5
GONE=$(db_scalar "SELECT COUNT(*) FROM project_instructions WHERE project_id='$P2' AND instruction_id='$CLEAR';")
assert_eq "$GONE" "0" "step 4: the clear removed the variant-backed pair (the write arm)"
PAIR=$(db_scalar "SELECT COALESCE(variant_id, 'NULL') || '|' || COALESCE(custom_text, 'NULL') FROM project_instructions WHERE project_id='$P2' AND instruction_id='$PROBE';")
assert_eq "$PAIR" "NULL|Per-project custom text." "step 4: the custom cell is untouched by the bulk (MAIN-007)"
shot 07-after-clear

echo "[s5] the file half: after a sync r2's file carries the custom text, r1's the variant text"
click_exact "Run sync"
wait_until 30 1 sync_terminal 2
a11y_wait "Close" 15
click_exact "Close"
shot 08-sync-done
R1=$(cat "$SMOKE_REPOS/r1/AGENTS.md")
assert_contains "$R1" "Main text edited." "file half: r1's file carries the edited variant text"
R2=$(cat "$SMOKE_REPOS/r2/AGENTS.md")
assert_contains "$R2" "Per-project custom text." "file half: r2's file carries the custom text (§9.2)"
assert_not_contains "$R2" "Main text edited." "file half: the custom text fully replaces the variant (mode replace)"
assert_not_contains "$R2" "Clear probe text." "file half: the cleared pair contributes no block"

echo "[s5] T-357's read: an existing custom cell's field opens empty — the stored text is never served"
click_name "Edit the custom instruction — Custom probe — r2"
a11y_wait "Custom instruction — Custom probe — r2" 10
sleep 1.5 # any fetch settles; the stored text has no read command
# The field's emptiness is proven by the WRITE: Home + the new text
# over a field that HELD the stored text would save the new text
# concatenated with it; the exact replacement below reddens under
# any prefill. The typing rides the KEYBOARD path directly (focus,
# Home, the text — no EditableText SetValue attempt): a SetValue
# that succeeded would replace the content wholesale and mask a
# prefill, so the proof must not depend on that branch.
OUT=$(a11y focus "Variant text")
assert_contains "$OUT" "-> True" "T-357: the field took the focus"
sleep 0.3
xte "key Home"
sleep 0.15
xte "str Second custom text."
sleep 0.5
click_name "Save"
sleep 1
STORED=$(db_scalar "SELECT custom_text FROM project_instructions WHERE project_id='$P2' AND instruction_id='$PROBE';")
assert_eq "$STORED" "Second custom text." \
  "T-357: the existing cell's field held nothing (the stored text is never served)"

echo "[s5] the tail: the confirmed custom deletion assigns the main variant back (UI-010)"
# A WebKitGTK a11y lesson this walk adds to D-472's list: a top-layer
# native dialog mounted at a GRID-CELL fragment collapses the whole
# web accessibility tree while it is open (one empty node — the
# probes reproduced it; the tree recovers on close). The confirm is
# therefore driven by KEYBOARD alone: the modal's focus lands on the
# first focusable (Cancel), one Tab reaches the confirm, Return
# submits it — and the database is the oracle.
click_name "Delete the custom instruction — Custom probe — r2"
sleep 1 # the dialog opens; the tree collapses meanwhile
win_key "Tab" # focus: Cancel -> Delete
sleep 0.3
win_key "Return" # submit the confirm
sleep 1
PAIR=$(db_scalar "SELECT COALESCE(variant_id, 'NULL') || '|' || COALESCE(custom_text, 'NULL') FROM project_instructions WHERE project_id='$P2' AND instruction_id='$PROBE';")
assert_eq "$PAIR" "$VPROBE|NULL" "the confirmed deletion returned the active main variant"
a11y_wait "Run sync" 10 # the tree recovered after the dialog closed
click_exact "Run sync"
wait_until 30 1 sync_terminal 3
a11y_wait "Close" 15
click_exact "Close"
R2=$(cat "$SMOKE_REPOS/r2/AGENTS.md")
assert_contains "$R2" "Main text edited." "the closing sync writes the main back into r2's file"
assert_not_contains "$R2" "Per-project custom text." "the custom text is gone from r2's file"
assert_not_contains "$R2" "Second custom text." "the replaced custom text is gone from r2's file"
shot 10-final
echo "[s5] PASS: the + flow, the untouched shared variant, MAIN-007's clear, the file half, the confirmed deletion"
