#!/usr/bin/env bash
# S7's real-IPC pass, walked in the real desktop app (T-540; the
# scenario runs INSIDE the session launcher scripts/real-ipc-session.sh
# — the T-538 form, D-472). The card's steps (docs/manual-smoke.md,
# S7's entry): three full runs over the landed surfaces —
#   1. First sync, everything healthy: the announced resting state of
#      the Run button, the live "k of N" region, the summary at the
#      finish.
#   2. Break things: edit (a)'s variant text, delete (b)'s closing
#      marker, rename (c)'s folder; run again — one status per
#      project, the partial stamp.
#   3. Repair without editing content; run again — every project
#      unchanged, no new backups, the files' bytes unmoved.
#   + §9.4's close-confirmation, the CANCEL arm: close the window
#     mid-run — the interception asks, the dialog appears, Cancel
#     keeps the window and the run finishes.
# The per-column state icons and any mid-run Cancel control stay
# pending (the entry's own pending line; rule 11). The §9.4 CONFIRM
# arm stays pending too: it exits the app, and the interrupted-at-
# next-startup half needs a second launch the one-session smoke form
# cannot stage.
#
# The world (stage): the checklist's four projects, each with an
# instruction of its own (shared instructions would couple their dirty
# states): r-a healthy scheme A, r-b scheme B with the marker pair and
# a hand-written title line above, r-c healthy (to be made
# unavailable), r-d healthy (never touched — the unchanged half).
# (a), (c) and (d) carry hand-written AGENTS.md files so run 1 has
# something to back up for every project (OUT-005).
#
# A deviation, recorded honestly: the §9.4 mid-run window needs a run
# long enough to close into, and the checklist's "any line of text"
# prepare cannot buy one — (a)'s hand-written file is a generated
# ~400 MB of ASCII lines instead (the checklist's own "or a large
# project" road). Only run 1 walks the large file: (a)'s post-run
# content is the small built text, so runs 2 and 3 keep their normal
# speed, and (a)'s variant text itself stays small (the run-2 edit
# rides the keyboard fill path).
#
# The driving is accessibility-based (the app's aria labels; the
# window close is the WM_DELETE_WINDOW protocol message itself —
# scripts/real-ipc/wm-close.py, the only synthetic X11 event GTK
# honors by contract). The oracles: the live database (the run row,
# the per-project rows, the backup records, the per-project stamps),
# the files on disk (bytes, markers, the creation-marker line), and
# the frame grabs and tree dumps in SMOKE_SHOTS. The "k of N" region,
# the summary's rows and reason chips, and the partial stamp are SPAN
# or table text the WebKitGTK bridge names not at all (the T-540
# probes; only interactive elements and headings carry names, and an
# open modal hides the whole document beneath it) — their observation
# is the OCR read of the frames (the automated read of the visual
# evidence); every status they name is cross-checked by the machine
# rows. The Run button's announced resting look is frame evidence
# alone (the dimmed state, never the native disabled).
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

IA="019a0000-0000-7000-8000-0000000000i1" # Alpha   (r-a)
IB="019a0000-0000-7000-8000-0000000000i2" # Bravo   (r-b)
IC="019a0000-0000-7000-8000-0000000000i3" # Charlie (r-c)
ID="019a0000-0000-7000-8000-0000000000i4" # Delta   (r-d)
VA="019a0000-0000-7000-8000-0000000000v1"
VB="019a0000-0000-7000-8000-0000000000v2"
VC="019a0000-0000-7000-8000-0000000000v3"
VD="019a0000-0000-7000-8000-0000000000v4"
PA="019a0000-0000-7000-8000-0000000000p1"
PB="019a0000-0000-7000-8000-0000000000p2"
PC="019a0000-0000-7000-8000-0000000000p3"
PD="019a0000-0000-7000-8000-0000000000p4"

if [[ "${1:-}" == "stage" ]]; then
  # --- The world: the four own-instruction projects -----------------------
  source "$SMOKE_REAL_IPC/seed.sh"
  stage_dirs
  make_repo "$SMOKE_REPOS/r-a"
  make_repo "$SMOKE_REPOS/r-b"
  make_repo "$SMOKE_REPOS/r-c"
  make_repo "$SMOKE_REPOS/r-d"
  apply_migrations
  seed_sql "
    INSERT INTO library_items (id, kind, position, heading_level, title, state, created_at, updated_at)
    VALUES ('$IA', 'instruction', 1, NULL, 'Alpha', 'active', '$TS', '$TS'),
           ('$IB', 'instruction', 2, NULL, 'Bravo', 'active', '$TS', '$TS'),
           ('$IC', 'instruction', 3, NULL, 'Charlie', 'active', '$TS', '$TS'),
           ('$ID', 'instruction', 4, NULL, 'Delta', 'active', '$TS', '$TS');
    INSERT INTO instruction_variants (id, instruction_id, name, content, is_main, state, created_at, updated_at)
    VALUES ('$VA', '$IA', 'Main', 'Alpha main text.', 1, 'active', '$TS', '$TS'),
           ('$VB', '$IB', 'Main', 'Bravo main text.', 1, 'active', '$TS', '$TS'),
           ('$VC', '$IC', 'Main', 'Charlie main text.', 1, 'active', '$TS', '$TS'),
           ('$VD', '$ID', 'Main', 'Delta main text.', 1, 'active', '$TS', '$TS');
    INSERT INTO projects (id, path, path_key, name, label, color, description, state, added_via, sort_order,
                          scheme, base_name, extra_local_enabled, extra_local_position,
                          extra_project_enabled, extra_project_position, last_synced_at, last_synced_hash,
                          created_at, updated_at, archived_at)
    VALUES ('$PA', '$SMOKE_REPOS/r-a', '$SMOKE_REPOS/r-a', 'r-a', 'RA', 'red', '',
            'active', 'manual', 1, 'A', 'AGENTS.md', 0, 'end', 0, 'end', NULL, NULL, '$TS', '$TS', NULL),
           ('$PB', '$SMOKE_REPOS/r-b', '$SMOKE_REPOS/r-b', 'r-b', 'RB', 'green', '',
            'active', 'manual', 2, 'B', 'AGENTS.md', 0, 'end', 0, 'end', NULL, NULL, '$TS', '$TS', NULL),
           ('$PC', '$SMOKE_REPOS/r-c', '$SMOKE_REPOS/r-c', 'r-c', 'RC', 'blue', '',
            'active', 'manual', 3, 'A', 'AGENTS.md', 0, 'end', 0, 'end', NULL, NULL, '$TS', '$TS', NULL),
           ('$PD', '$SMOKE_REPOS/r-d', '$SMOKE_REPOS/r-d', 'r-d', 'RD', 'purple', '',
            'active', 'manual', 4, 'A', 'AGENTS.md', 0, 'end', 0, 'end', NULL, NULL, '$TS', '$TS', NULL);
    INSERT INTO project_instructions (project_id, instruction_id, variant_id, custom_text, created_at, updated_at)
    VALUES ('$PA', '$IA', '$VA', NULL, '$TS', '$TS'),
           ('$PB', '$IB', '$VB', NULL, '$TS', '$TS'),
           ('$PC', '$IC', '$VC', NULL, '$TS', '$TS'),
           ('$PD', '$ID', '$VD', NULL, '$TS', '$TS');
  "
  # The hand-written pre-run files (the checklist's prepare). (b) has
  # the marker pair with a title line above (the app never creates the
  # markers, §7.5 scheme B); (a), (c) and (d) plain text — (a)'s is
  # the large file (the recorded deviation: the §9.4 mid-run window).
  printf 'Hand-written title for r-b.\n<!-- EUNOMIASYNC:BEGIN -->\n<!-- EUNOMIASYNC:END -->\n' \
    >"$SMOKE_REPOS/r-b/AGENTS.md"
  printf 'Hand-written line for r-c.\n' >"$SMOKE_REPOS/r-c/AGENTS.md"
  printf 'Hand-written line for r-d.\n' >"$SMOKE_REPOS/r-d/AGENTS.md"
  python3 - "$SMOKE_REPOS/r-a/AGENTS.md" <<'PYEOF'
import sys

# The large hand-written file (the §9.4 mid-run window): ~400 MB of
# ASCII lines, valid UTF-8 by construction, no marker lines.
target = 400 * 1024 * 1024
written = 0
with open(sys.argv[1], "w", encoding="ascii") as handle:
    n = 0
    while written < target:
        line = f"hand-written line {n:08d} for r-a\n"
        handle.write(line)
        written += len(line)
        n += 1
PYEOF
  BIG=$(stat -c%s "$SMOKE_REPOS/r-a/AGENTS.md")
  echo "[s7] stage complete: r-a/r-b/r-c/r-d (r-a's hand-written file is $BIG bytes)"
  exit 0
fi

# ============================ the run =======================================

source "$SMOKE_REAL_IPC/drivers.sh"

sync_terminal() { # count -> 0 when that many runs finished terminal
  [[ "$(db_scalar "SELECT COUNT(*) FROM sync_runs WHERE status != 'running';")" == "$1" ]]
}

sync_running() { # -> 0 while a run holds the flag
  [[ "$(db_scalar "SELECT COUNT(*) FROM sync_runs WHERE status = 'running';")" != "0" ]]
}

project_row() { # project-id -> "status|error_code" of the newest run's row
  db_scalar "SELECT status || '|' || COALESCE(error_code, '') FROM sync_run_projects
             WHERE project_id='$1' AND sync_run_id=(SELECT id FROM sync_runs ORDER BY rowid DESC LIMIT 1);"
}

app_window() { # -> the EunomiaSync top-level window id
  xwininfo -root -tree 2>/dev/null |
    grep '"EunomiaSync"' | grep -oE '\b0x[0-9a-f]+' | head -n 1
}

CREATION_MARKER='<!-- Created by EunomiaSync'

sleep 2

echo "[s7] step 0: the lesson-8 focus step, then the initial frame + the served tree"
# Lesson 8 (D-475): the grid body sometimes paints NOTHING until the
# first a11y-focus interaction — non-blank is not "rendered" — and
# this scenario's first frame read (the shot below) ran before any
# a11y call before this step existed (the fork's first arm), so the
# grid's focus STEP is inserted before that read, in the T-541-proven
# form (D-479), local like S9's (the T-554 precedent, D-490): the
# a11y focus call on the grid's own aria label. On this bridge the ATK
# grab_focus answer for the grid's node is False (observed in every
# walk) — the focus itself does not land, and the outcome the step is
# used for is the PAINT: the walk's own OCR reads below (the k-of-N
# band, the summary's rows, the stamp slot) read rendered surfaces,
# and the frames are the visual evidence. The driver's own verdict
# decides the step: NO MATCH (the label never appeared) and any
# non-transient driver error fail loudly; rc 2 (found, the focus press
# refused) and a bridge still transient after the a11y wrapper's
# retries are tolerated.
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

echo "[s7] run 1: the healthy sync, the k of N region, the mid-run close, the summary"
click_exact "Run sync"
wait_until 10 0.25 sync_running
# The k of N region is SPAN text — the bridge exposes no accessible
# name for it (the T-540 probes), so the live region is read from the
# frames by OCR (the automated read of the visual evidence). The
# region's own claim is "{done} of {total}": the accept needs a done
# value strictly BELOW the total (a mid-run frame, never a completed
# run's final "4 of 4" or a post-run leftover) AND the run still
# holding the flag at the moment the frame matched — both re-checked
# at the acceptance, so a stale or terminal label cannot satisfy it.
# (The OCR reads the digit 0 as "o"/"O" and the "of" separator as
# "of"/"0f": normalizing O/o to 0 turns "0 of 4" into "<done>0f4",
# with the trailing 0 the separator's o.)
KOFN="$SMOKE_SHOTS/02-k-of-n.txt"
: >"$KOFN"
kofn_done=""
deadline=$((SECONDS + 30))
while ((SECONDS < deadline)); do
  grab=$(shot 02-k-of-n-live)
  TEXT=$(ocr_region "$SMOKE_SHOTS/02-k-of-n-live.png" 740 60)
  NORM=$(tr -d ' ' <<<"$TEXT" | tr 'Oo' '00')
  if [[ "$NORM" =~ ([0-9]+)0f4 ]] && sync_running; then
    DONE=$((10#${BASH_REMATCH[1]})) # base-10: no octal surprises
    if ((DONE < 4)); then
      printf '%s\n' "$TEXT" >>"$KOFN"
      kofn_done="$DONE"
      break
    fi
  fi
  if ! sync_running; then break; fi
done
if [[ -z "$kofn_done" ]]; then
  echo "FAIL: the k-of-N region never showed a mid-run done count in the frames (last OCR read: $(cat "$KOFN"))" >&2
  exit 1
fi
echo "  ok: the k-of-N region read [${kofn_done} of 4] live mid-run ($(head -n 1 "$KOFN"))"
mv "$SMOKE_SHOTS/02-k-of-n-live.png" "$SMOKE_SHOTS/02-k-of-n.png"
# §9.4, the CANCEL arm: close the window mid-run — the interception
# asks, the dialog appears, Cancel keeps the window and the run.
# The window probe's pipeline answers grep's rc when no window
# matches; `|| true` keeps that reachable named FAIL alive under
# set -e (the launcher's own idiom for its scenario probe).
WID=$(app_window || true)
if [[ -z "$WID" ]]; then
  echo "FAIL: no EunomiaSync window found for the close" >&2
  exit 1
fi
python3 "$SMOKE_REAL_IPC/wm-close.py" "$WID"
a11y_wait "Exit while the sync is running" 15
shot 03-close-confirmation
a11y_dump >"$SMOKE_SHOTS/03-close-confirmation-tree.txt"
TREE=$(cat "$SMOKE_SHOTS/03-close-confirmation-tree.txt")
assert_contains "$TREE" "Exit while the sync is running" "the ask's title (§9.4)"
assert_contains "$TREE" "Finish the write and exit" "the ask's confirm arm is exposed"
assert_contains "$TREE" "Cancel" "the ask's cancel arm is exposed"
click_exact "Cancel"
sleep 0.5
wait_until 120 1 sync_terminal 1
a11y_wait "Close" 15
shot 04-run1-summary
a11y_dump >"$SMOKE_SHOTS/04-run1-summary-tree.txt"
SUMMARY=$(cat "$SMOKE_SHOTS/04-run1-summary-tree.txt")
assert_contains "$SUMMARY" "Sync summary" "run 1: the summary window opened at the finish (MAIN-024)"
# The verdict badge is a chip the OCR does not read stably (the
# probes); the frame 04-run1-summary.png is its visual evidence and
# the run row's status below the machine truth.
click_exact "Close"
shot 05-run1-done

echo "[s7] run 1's oracles"
STATUS=$(db_scalar "SELECT status FROM sync_runs ORDER BY rowid DESC LIMIT 1;")
assert_eq "$STATUS" "success" "run 1: the run row reads success"
WRITTEN=$(db_scalar "SELECT COUNT(*) FROM sync_run_projects WHERE status='written' AND sync_run_id=(SELECT id FROM sync_runs ORDER BY rowid DESC LIMIT 1);")
assert_eq "$WRITTEN" "4" "run 1: every project was written"
COPIES=$(db_scalar "SELECT COUNT(*) FROM backup_records WHERE status='ok' AND sync_run_id=(SELECT id FROM sync_runs ORDER BY rowid DESC LIMIT 1);")
assert_eq "$COPIES" "4" "run 1: one backup copy per written project (BKP-001, OUT-005)"
for R in r-a r-c r-d; do
  if ! tail -n 1 "$SMOKE_REPOS/$R/AGENTS.md" | grep -qE '^<!-- Created by EunomiaSync [0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2} [^ ]+ [+-][0-9]{2}:[0-9]{2} -->$'; then
    echo "FAIL: run 1: $R's file does not end with the ALG-032 creation marker line" >&2
    exit 1
  fi
  echo "  ok: run 1: $R's file ends with the creation marker line (ALG-032)"
done
# ALG-032's own time clause: "the time is taken once per run and is
# the same in all projects of the run" — (b)'s marker lives inside its
# managed block, the scheme-A files end with theirs.
MARKER_STAMP=$(grep -oE 'Created by EunomiaSync [0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}' "$SMOKE_REPOS/r-a/AGENTS.md" | head -n 1)
for R in r-b r-c r-d; do
  STAMP=$(grep -oE 'Created by EunomiaSync [0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}' "$SMOKE_REPOS/$R/AGENTS.md" | head -n 1)
  assert_eq "$STAMP" "$MARKER_STAMP" "run 1: $R's marker stamp is r-a's (one time per run, ALG-032)"
done
B_FILE=$(cat "$SMOKE_REPOS/r-b/AGENTS.md")
assert_contains "$B_FILE" "Hand-written title for r-b." "run 1: (b)'s outside-marker title survived byte for byte"
assert_contains "$B_FILE" "Bravo main text." "run 1: (b)'s managed block landed between the markers"
if ! grep -q '^<!-- EUNOMIASYNC:BEGIN -->$' "$SMOKE_REPOS/r-b/AGENTS.md" \
  || ! grep -q '^<!-- EUNOMIASYNC:END -->$' "$SMOKE_REPOS/r-b/AGENTS.md"; then
  echo "FAIL: run 1: (b)'s marker pair is not intact" >&2
  exit 1
fi
echo "  ok: run 1: (b)'s marker pair is intact (ALG-031)"
if ! head -n 1 "$SMOKE_REPOS/r-b/AGENTS.md" | grep -qx 'Hand-written title for r-b.'; then
  echo "FAIL: run 1: (b)'s first line moved" >&2
  exit 1
fi
B_STAMP_B=$(db_scalar "SELECT last_synced_at FROM projects WHERE id='$PB';")
B_STAMP_C=$(db_scalar "SELECT last_synced_at FROM projects WHERE id='$PC';")

echo "[s7] run 2: break things — (a) edited, (b)'s closing marker gone, (c) unavailable"
cp "$SMOKE_REPOS/r-b/AGENTS.md" "$SMOKE_REPOS/r-b/AGENTS.md.prebreak"
click_name "Edit instruction: Alpha"
sleep 1
fill_field "Variant text" "Alpha main text edited." 16
click_name "Save"
sleep 1
CONTENT=$(db_scalar "SELECT content FROM instruction_variants WHERE id='$VA';")
assert_eq "$CONTENT" "Alpha main text edited." "run 2's break: (a)'s variant text is the edited one"
grep -v 'EUNOMIASYNC:END' "$SMOKE_REPOS/r-b/AGENTS.md.prebreak" >"$SMOKE_REPOS/r-b/AGENTS.md"
mv "$SMOKE_REPOS/r-c" "$SMOKE_REPOS/r-c-away"
shot 06-broken
click_exact "Run sync"
wait_until 30 1 sync_terminal 2
a11y_wait "Close" 15
shot 07-run2-summary
a11y_dump >"$SMOKE_SHOTS/07-run2-summary-tree.txt"
# The summary's rows and reason chips are table text — the bridge
# names none of it, so the window's own rendering is read from the
# frame by OCR; the per-project statuses are cross-checked by the
# machine rows below (one status per project, OUT-009).
SUMMARY_OCR=$(ocr_region "$SMOKE_SHOTS/07-run2-summary.png" 30 430)
SUMMARY_CODE=$(tr -d ' _' <<<"$SUMMARY_OCR")
assert_contains "$SUMMARY_CODE" "EMARKERSINVALID" "run 2: the summary names (b)'s refusal (UI-011)"
assert_contains "$SUMMARY_CODE" "EPROJECTUNAVAILABLE" "run 2: the summary names (c)'s refusal"
click_exact "Close"
shot 08-run2-done
PARTIAL=$(ocr_region "$SMOKE_SHOTS/08-run2-done.png" 740 60)
assert_contains "$PARTIAL" "attempt" "run 2: the panel's stamp slot names the partial attempt (§9.4 phase 4)"
assert_contains "$PARTIAL" "partial" "run 2: the stamp slot reads the partial note"

echo "[s7] run 2's oracles — exactly one status per project (OUT-009)"
STATUS=$(db_scalar "SELECT status FROM sync_runs ORDER BY rowid DESC LIMIT 1;")
assert_eq "$STATUS" "partial" "run 2: the run row reads partial"
ROW=$(project_row "$PA")
assert_eq "$ROW" "written|" "run 2: (a) written"
ROW=$(project_row "$PB")
assert_eq "$ROW" "skipped|E_MARKERS_INVALID" "run 2: (b) skipped with E_MARKERS_INVALID (UI-011's hint is the summary's)"
ROW=$(project_row "$PC")
assert_eq "$ROW" "skipped|E_PROJECT_UNAVAILABLE" "run 2: (c) skipped with E_PROJECT_UNAVAILABLE"
ROW=$(project_row "$PD")
assert_eq "$ROW" "unchanged|" "run 2: (d) unchanged"
NEW_COPIES=$(db_scalar "SELECT COUNT(*) FROM backup_records WHERE sync_run_id=(SELECT id FROM sync_runs ORDER BY rowid DESC LIMIT 1);")
assert_eq "$NEW_COPIES" "1" "run 2: only (a) gained a new backup copy (skip_identical, D-24)"
STAMP=$(db_scalar "SELECT last_synced_at FROM projects WHERE id='$PB';")
assert_eq "$STAMP" "$B_STAMP_B" "run 2: (b) keeps its run-1 time (OUT-020/DB-024)"
STAMP=$(db_scalar "SELECT last_synced_at FROM projects WHERE id='$PC';")
assert_eq "$STAMP" "$B_STAMP_C" "run 2: (c) keeps its run-1 time (OUT-020/DB-024)"

echo "[s7] run 3: repair without editing content — every project unchanged"
mv "$SMOKE_REPOS/r-c-away" "$SMOKE_REPOS/r-c"
cp "$SMOKE_REPOS/r-b/AGENTS.md.prebreak" "$SMOKE_REPOS/r-b/AGENTS.md"
FA=$(sha256sum "$SMOKE_REPOS/r-a/AGENTS.md" | cut -d' ' -f1)
FB=$(sha256sum "$SMOKE_REPOS/r-b/AGENTS.md" | cut -d' ' -f1)
FC=$(sha256sum "$SMOKE_REPOS/r-c/AGENTS.md" | cut -d' ' -f1)
FD=$(sha256sum "$SMOKE_REPOS/r-d/AGENTS.md" | cut -d' ' -f1)
BACKUPS_BEFORE=$(find "$SMOKE_APP_DATA/backups" -name '*.bak' -type f | wc -l)
click_exact "Run sync"
wait_until 30 1 sync_terminal 3
a11y_wait "Close" 15
shot 09-run3-summary
click_exact "Close"
shot 10-run3-done

echo "[s7] run 3's oracles — the repair is safe to re-run (§10, ALG-033)"
STATUS=$(db_scalar "SELECT status FROM sync_runs ORDER BY rowid DESC LIMIT 1;")
assert_eq "$STATUS" "success" "run 3: the run row reads success"
UNCHANGED=$(db_scalar "SELECT COUNT(*) FROM sync_run_projects WHERE status='unchanged' AND sync_run_id=(SELECT id FROM sync_runs ORDER BY rowid DESC LIMIT 1);")
assert_eq "$UNCHANGED" "4" "run 3: every project unchanged"
BACKUPS_AFTER=$(find "$SMOKE_APP_DATA/backups" -name '*.bak' -type f | wc -l)
assert_eq "$BACKUPS_AFTER" "$BACKUPS_BEFORE" "run 3: no new backup anywhere (D-24, skip_identical)"
AFTER=$(sha256sum "$SMOKE_REPOS/r-a/AGENTS.md" | cut -d' ' -f1)
assert_eq "$AFTER" "$FA" "run 3: (a)'s bytes unmoved"
AFTER=$(sha256sum "$SMOKE_REPOS/r-b/AGENTS.md" | cut -d' ' -f1)
assert_eq "$AFTER" "$FB" "run 3: (b)'s bytes unmoved (the byte-identical repair matched, ALG-033)"
AFTER=$(sha256sum "$SMOKE_REPOS/r-c/AGENTS.md" | cut -d' ' -f1)
assert_eq "$AFTER" "$FC" "run 3: (c)'s bytes unmoved"
AFTER=$(sha256sum "$SMOKE_REPOS/r-d/AGENTS.md" | cut -d' ' -f1)
assert_eq "$AFTER" "$FD" "run 3: (d)'s bytes unmoved"
rm -f "$SMOKE_REPOS/r-b/AGENTS.md.prebreak"
echo "[s7] PASS: three runs, the k of N region, the summary at every finish, the §9.4 cancel arm"
