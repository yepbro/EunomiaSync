#!/usr/bin/env bash
# S6's fault-injection error arm, walked in the real desktop app (T-550;
# the scenario runs INSIDE the session launcher scripts/real-ipc-session.sh
# — the T-538 form, D-472). The card's pending half (docs/manual-smoke.md,
# S6's entry): "The applied bulk is one transaction — no partially applied
# state is visible after the confirm (§7.4's AC: on an error nothing is
# applied)" — the error half the entry called fault-injection territory,
# not a manual check.
#
# THE READING (D-493): the D-099/D-101 fault arm cannot reach this path —
# its points live in the fs layer (backup copy, atomic replace, free
# space, pauses), armed THREAD-LOCALLY by in-process Rust tests, and no
# point exists on the store transaction the bulk rides; an out-of-process
# arm would need new production Rust code and a production feature edge
# src-tauri's Cargo.toml documents as deliberately absent. The refusal is
# therefore STAGED BY THE ENVIRONMENT, the S10 chmod-a-w class (D-475):
# the seed installs a BEFORE INSERT trigger on project_instructions that
# refuses the product's LAST pair (RAISE(ABORT)). The refusal itself
# is a REAL backend error: SQLite's constraint abort surfaces through the
# real Db::run transaction (the rollback, D-037/NFR-008), the real mapper
# belt (E_VALIDATION, db.rs's base classifier) and the real region alert
# (D-439) — only the fault's provenance is environmental, exactly the
# S10 posture.
#
# The mid-transaction proof: the bulk's own loop order (assignments.rs —
# instructions outer, projects inner) writes the three earlier pairs
# BEFORE the trigger fires on (Fault B, r2), so INSERTs had landed in the
# open transaction when the refusal arrived — under ANY column order at
# least Fault A's two pairs stay ahead of the refused one (the refused
# pair is the last of Fault B's, and the instruction loop is outer with
# Fault A selected first). If the one-transaction discipline broke, those
# pairs would survive the failure and the count assert below reddens.
#
# The recovery (the S10 chmod-u+w posture): the trigger is dropped over
# the live WAL database, the SAME bulk is re-sent through the UI, and the
# full write set lands — four pairs, one journal entry.
#
# The world (stage): heading "Staging" with "Fault A"/"Fault B" (the bulk's
# rows, unassigned everywhere) and "Control row" (pre-assigned to r1 — the
# count queries' discriminator: the table is not empty, and the world
# staying unmoved is its own assert); projects r1, r2 (throwaway repos).
# The seeded schema is the app's own (D-472 reading 5) plus the one staged
# trigger — recorded honestly here; nothing else in the world is staged.
#
# The driving is accessibility-based (the app's aria labels); the oracles:
# the live database (the pairs, the journal), the app's own file log (the
# typed refusal line, the S3b precedent — "nothing changed" alone would
# also hold for a press that never landed), and the frame grabs in
# SMOKE_SHOTS. The region alert's text is plain <p>/<dt>/<dd> content the
# bridge does not name (D-485's lesson 7), so the alert's observation is
# the OCR read of its frame band (the automated read of the visual
# evidence, D-475's posture); every OCR-named fact is cross-checked by the
# machine rows.
#
# Exit status: 0 — the refused bulk applied nothing, the alert rendered,
# and the re-sent bulk applied the whole set; nonzero — the failed step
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

IA="019a0000-0000-7000-8000-0000000000i1" # Fault A
IB="019a0000-0000-7000-8000-0000000000i2" # Fault B
IC="019a0000-0000-7000-8000-0000000000i3" # Control row
VA="019a0000-0000-7000-8000-0000000000v1" # Fault A/Main
VB="019a0000-0000-7000-8000-0000000000v2" # Fault B/Main
VC="019a0000-0000-7000-8000-0000000000v3" # Control row/Main
P1="019a0000-0000-7000-8000-0000000000p1"
P2="019a0000-0000-7000-8000-0000000000p2"
TRIGGER="smoke_s6_fault_refusal"

if [[ "${1:-}" == "stage" ]]; then
  source "$SMOKE_REAL_IPC/seed.sh"
  stage_dirs
  make_repo "$SMOKE_REPOS/r1"
  make_repo "$SMOKE_REPOS/r2"
  apply_migrations
  seed_sql "
    INSERT INTO library_items (id, kind, position, heading_level, title, state, created_at, updated_at)
    VALUES ('019a0000-0000-7000-8000-0000000000h1', 'heading', 1, 2, 'Staging', 'active', '$TS', '$TS'),
           ('$IA', 'instruction', 2, NULL, 'Fault A', 'active', '$TS', '$TS'),
           ('$IB', 'instruction', 3, NULL, 'Fault B', 'active', '$TS', '$TS'),
           ('$IC', 'instruction', 4, NULL, 'Control row', 'active', '$TS', '$TS');
    INSERT INTO instruction_variants (id, instruction_id, name, content, is_main, state, created_at, updated_at)
    VALUES ('$VA', '$IA', 'Main', 'Fault A main text.', 1, 'active', '$TS', '$TS'),
           ('$VB', '$IB', 'Main', 'Fault B main text.', 1, 'active', '$TS', '$TS'),
           ('$VC', '$IC', 'Main', 'Control row main text.', 1, 'active', '$TS', '$TS');
    INSERT INTO projects (id, path, path_key, name, label, color, description, state, added_via, sort_order,
                          scheme, base_name, extra_local_enabled, extra_local_position,
                          extra_project_enabled, extra_project_position, last_synced_at, last_synced_hash,
                          created_at, updated_at, archived_at)
    VALUES ('$P1', '$SMOKE_REPOS/r1', '$SMOKE_REPOS/r1', 'r1', 'R1', 'red', '',
            'active', 'manual', 1, 'A', 'AGENTS.md', 0, 'end', 0, 'end', NULL, NULL, '$TS', '$TS', NULL),
           ('$P2', '$SMOKE_REPOS/r2', '$SMOKE_REPOS/r2', 'r2', 'R2', 'green', '',
            'active', 'manual', 2, 'A', 'AGENTS.md', 0, 'end', 0, 'end', NULL, NULL, '$TS', '$TS', NULL);
    INSERT INTO project_instructions (project_id, instruction_id, variant_id, custom_text, created_at, updated_at)
    VALUES ('$P1', '$IC', '$VC', NULL, '$TS', '$TS');
  "
  # The staged fault itself (the S10 chmod-a-w class): the LAST pair of
  # the product — (Fault B, r2) — refuses its INSERT mid-transaction, so
  # the three earlier pairs have landed in the open transaction when the
  # refusal arrives (any column order leaves at least (Fault A, r1) and
  # (Fault A, r2) ahead of it: the instruction loop is outer and Fault A
  # is selected first). Created AFTER the data seed, so the seed's own
  # inserts never meet it.
  seed_sql "
    CREATE TRIGGER $TRIGGER
    BEFORE INSERT ON project_instructions
    WHEN NEW.project_id = '$P2' AND NEW.instruction_id = '$IB'
    BEGIN
      SELECT RAISE(ABORT, 'smoke: the bulk write is refused mid-transaction');
    END;
  "
  echo "[s6fault] stage complete: Staging/Fault A/Fault B/Control row, r1-r2, the staged insert refusal"
  exit 0
fi

# ============================ the run =======================================

source "$SMOKE_REAL_IPC/drivers.sh"

target_pairs() { # -> the count of the bulk's own pairs (Fault A/B on r1/r2)
  db_scalar "SELECT COUNT(*) FROM project_instructions
             WHERE instruction_id IN ('$IA', '$IB') AND project_id IN ('$P1', '$P2');"
}

journal_count() { # -> the count of assignment.changed journal rows
  db_scalar "SELECT COUNT(*) FROM action_log WHERE action='assignment.changed';"
}

sleep 2

echo "[s6fault] step 0: the lesson-8 focus step, then the initial frame + the served tree"
# Lesson 8 (D-475): the grid body sometimes paints NOTHING until the
# first a11y-focus interaction — non-blank is not "rendered" — and
# this scenario's first frame read (the shot below) ran before any
# a11y call before this step existed (the fork's first arm), so the
# grid's focus STEP is inserted before that read, in the T-541-proven
# form (D-479), local like S9's (the T-554 precedent, D-490): the
# a11y focus call on the grid's own aria label. On this bridge the ATK
# grab_focus answer for the grid's node is False (observed in every
# walk) — the focus itself does not land, and the outcome the step is
# used for is the PAINT: the alert-band OCR reads below anchor their
# liveness on the grid's own last row (the "Cont" fragment), so an
# unpainted grid would redden them. The oracles here are the served
# tree, the database, the journal, the file log and the alert-band
# OCR reads themselves (asserted fragments, the grid's row their
# liveness anchor).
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
PAIRS=$(target_pairs)
assert_eq "$PAIRS" "0" "step 0: the bulk's own pairs are unassigned (the world is fresh)"
CONTROL=$(db_scalar "SELECT COUNT(*) FROM project_instructions WHERE project_id='$P1' AND instruction_id='$IC';")
assert_eq "$CONTROL" "1" "step 0: the control pair stands (the count queries' discriminator)"
JOURNAL=$(journal_count)
assert_eq "$JOURNAL" "0" "step 0: no assignment.changed rows yet"

echo "[s6fault] step 1: select the two rows and open the bulk dialog"
a11y_wait "Select row: Fault A" 20
click_name "Select row: Fault A"
sleep 0.3
a11y_wait "Select row: Fault B" 10
click_name "Select row: Fault B"
sleep 0.3
shot 02-rows-selected
click_name "Assign to projects"
sleep 1
shot 03-bulk-dialog
a11y_dump >"$SMOKE_SHOTS/03-bulk-dialog-tree.txt"
assert_contains "$(cat "$SMOKE_SHOTS/03-bulk-dialog-tree.txt")" "Apply" "step 1: the bulk dialog's Apply is exposed"

echo "[s6fault] step 2: the refused bulk (the trigger fires on the last pair)"
# The project checkboxes start unchecked — check both, then Apply. The
# plan's order is the columns' own, so the first three pairs insert and
# (Fault B, r2) meets the staged refusal last.
a11y check "r1"
a11y check "r2"
sleep 0.3
click_exact "Apply"
sleep 2
shot 04-refused
a11y_dump >"$SMOKE_SHOTS/04-refused-tree.txt"

echo "[s6fault] step 2 oracles: nothing applied (the rollback)"
# The one-transaction proof: the three earlier pairs HAD inserted before
# the refusal arrived (the loop's own order — the in-flight state is not
# externally observable, but any column ordering leaves at least Fault
# A's two pairs ahead of the refused one); a broken discipline would
# leave them here.
PAIRS=$(target_pairs)
assert_eq "$PAIRS" "0" "S6 error arm: the refused bulk applied NOTHING (the earlier pairs' inserts rolled back)"
CONTROL=$(db_scalar "SELECT COUNT(*) FROM project_instructions WHERE project_id='$P1' AND instruction_id='$IC';")
assert_eq "$CONTROL" "1" "S6 error arm: the control pair stands (the world unmoved)"
JOURNAL=$(journal_count)
assert_eq "$JOURNAL" "0" "S6 error arm: no assignment.changed row (the journal write never landed)"
# The press's own proof (the S3b posture): the backend recorded the typed
# refusal — a silent no-op would pass the count asserts above.
APP_LOG=$(ls "$SMOKE_APP_DATA"/logs/eunomiasync."$(date -u +%F)".log 2>/dev/null | head -n 1)
assert_file_contains "$APP_LOG" 'changing a bulk assignment set failed code="E_VALIDATION"' \
  "S6 error arm: the backend recorded the typed refusal (E_VALIDATION)"
assert_file_contains "$APP_LOG" 'os_kind=Some("ConstraintViolation")' \
  "S6 error arm: the refusal's class is the constraint abort (the staged trigger's shape)"

echo "[s6fault] step 2 observation: the region alert's band (the OCR read)"
# The alert's band (THIS world's measured layout): the world's four rows
# end at ~y 220 and the alert mounts right below the grid — the y=195
# h=140 band (x 0-1000, the alert's 60ch box) holds the grid's own last
# row AND the alert's whole cluster: the context line, the title, the
# Why row, the action row. The dev run's measured read: "A matrix
# action / A field or value failed validation / Why E_VALIDATION —
# ConstraintViolation / What to do Fix the invalid field, then save
# again." The presence asserts are their own liveness check (a dead
# crop reads nothing and reddens them).
ALERT=$(ocr_region "$SMOKE_SHOTS/04-refused.png" 195 140 0 1000)
assert_contains "$ALERT" "A matrix action" \
  "S6 error arm: the alert's context line names the matrix write (D-439)"
assert_contains "$ALERT" "A field or value failed validation" \
  "S6 error arm: the alert's title is the E_VALIDATION message text"
assert_contains "$ALERT" "VALIDATION" \
  "S6 error arm: the alert's Why row carries the code"
assert_contains "$ALERT" "Constraint" \
  "S6 error arm: the alert's Why row carries the constraint class (the staged refusal's shape)"
assert_contains "$ALERT" "Fix the invalid field" \
  "S6 error arm: the alert's action row is E_VALIDATION's own remedy"

echo "[s6fault] step 3: drop the staged refusal (the chmod-u+w posture)"
# Over the live WAL database (the app holds no write transaction between
# commands; the CLI's own busy timeout absorbs a collision).
sqlite3 "$SMOKE_DB" ".timeout 5000" "DROP TRIGGER $TRIGGER;"
LEFT=$(db_scalar "SELECT COUNT(*) FROM sqlite_master WHERE type='trigger' AND name='$TRIGGER';")
assert_eq "$LEFT" "0" "step 3: the staged trigger is gone"

echo "[s6fault] step 4: re-send the SAME bulk through the UI"
# The row selection survived the refused send (the flow folds nothing on a
# refusal — the quiet posture, D-314 P2-5), so the toolbar entry re-opens
# the dialog over the same two rows.
click_name "Assign to projects"
sleep 1
a11y check "r1"
a11y check "r2"
sleep 0.3
click_exact "Apply"
sleep 2
shot 05-applied

echo "[s6fault] step 4 oracles: the whole write set landed"
PAIRS=$(target_pairs)
assert_eq "$PAIRS" "4" "recovery: the re-sent bulk applied all four pairs"
PAIR=$(db_scalar "SELECT variant_id FROM project_instructions WHERE project_id='$P1' AND instruction_id='$IA';")
assert_eq "$PAIR" "$VA" "recovery: (Fault A, r1) holds Fault A's main"
PAIR=$(db_scalar "SELECT variant_id FROM project_instructions WHERE project_id='$P2' AND instruction_id='$IA';")
assert_eq "$PAIR" "$VA" "recovery: (Fault A, r2) holds Fault A's main (an insert the rollback had undone)"
PAIR=$(db_scalar "SELECT variant_id FROM project_instructions WHERE project_id='$P1' AND instruction_id='$IB';")
assert_eq "$PAIR" "$VB" "recovery: (Fault B, r1) holds Fault B's main"
PAIR=$(db_scalar "SELECT variant_id FROM project_instructions WHERE project_id='$P2' AND instruction_id='$IB';")
assert_eq "$PAIR" "$VB" "recovery: (Fault B, r2) holds Fault B's main (the formerly refused pair)"
JOURNAL=$(journal_count)
assert_eq "$JOURNAL" "1" "recovery: exactly one assignment.changed row (the one-transaction journal)"
BULK_ROW=$(db_scalar "SELECT details FROM action_log WHERE action='assignment.changed' ORDER BY id DESC LIMIT 1;")
assert_eq "$BULK_ROW" '{"changed":4}' "recovery: the journal entry carries the bulk's changed count"
CONTROL=$(db_scalar "SELECT COUNT(*) FROM project_instructions WHERE project_id='$P1' AND instruction_id='$IC';")
assert_eq "$CONTROL" "1" "recovery: the control pair stands (the bulk never touched it)"

echo "[s6fault] step 4 observation: the alert left with the recovery (the D-360 rule)"
# The SAME band as the refusal's read: the grid's last row is the
# liveness anchor (its "Cont" fragment must still read — a dead crop
# cannot pass the absence check as "gone", the D-475 P2-2 lesson), and
# the alert's text is absent — the next send's start cleared the
# store's writeError (the D-360 rule) and the alert unmounted with it.
GONE=$(ocr_region "$SMOKE_SHOTS/05-applied.png" 195 140 0 1000)
assert_contains "$GONE" "Cont" \
  "recovery: the band still reads the grid's own row (the crop is live)"
assert_not_contains "$GONE" "validation" \
  "recovery: the alert left with the writeError clear (the D-360 rule)"

echo "[s6fault] PASS: the refused bulk applied nothing (E_VALIDATION, the rollback), the re-sent bulk applied the set"
