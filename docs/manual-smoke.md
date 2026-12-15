# Manual Smoke Checklist

Checks that automation cannot prove — or proves only against a mock.
The CI legs prove compilation and unit behavior; what a real OS
refuses to let a test do — holding a locked file, denying directory
writes across a launch, watching a multi-megabyte session rotate — is
verified here, by hand, on a real machine. The scenario runs at the
bottom are the complementary half: e2e (spec §15.1) walks those
against a mocked IPC backend in a browser, and the real shell — native
folder dialogs, real file writes, window behavior — stays for the
manual run. Every item names its source (a DECISIONS.md entry, an
ARCHITECTURE.md section, or the spec sections it restates); the pass
criteria restate those sources and add nothing.

The file carries two parts. Part one: the three Windows GUI smoke
checks from D-143 (the file log's size half, T-255) — what the unit
suite cannot reach: the real clock, the production worker-thread path
of the degradation warn, and Windows' GUI stderr and file locking.
Section 4 (D-186) is the first any-OS item that joined them: the
recovery path's re-arm of the state services; section 5 joined it in
the same shape — the externally-modified display half of OUT-014 —
section 6 (T-128) rejoins the Windows family: the real editor lock of
§15.2 T-F8 inside a real sync run, and section 7 (T-140) is the
release-gate half of §12.2's startup and memory rows: the whole-app
verdict (webview included) on the reference machine, where the
automated Linux measurement ends. Part two: the scenario
runs S1–S7, S9, S10 that spec §15.5 conditions the release on (added
by T-315). Items for other OSes and other subsystems may join below.

This file is the in-repo home for manual smoke checks — it is not the
spec's release checklist itself; a release run walks both. Since T-315
it carries the release-checklist scenario runs too: §15.5 conditions
the release on "The manual checklist for scenarios S1–S7, S9, S10 is
done on each OS, and the manual smoke checks tracked in
`docs/manual-smoke.md` pass" (§15.1 explains why the scenario half
stays manual — e2e drives a mocked IPC, not the real shell). S8 and
S11 are P1 (spec §15.1's e2e row, §16's post-1.0 stage) and are not in
§15.5's manual list; they are not included here.

## Common preparation

- A Windows release build of the app, installed and launched at least
  once, so the data directory exists:
  `%LOCALAPPDATA%\pro.yepbro.eunomiasync\` (ARCHITECTURE.md, Data
  directory). The log files live in its `logs\` subdirectory.
- The config file `<data dir>\config.toml` is created with defaults on
  first run; to make a session chatty enough to rotate, set
  `log_level = "trace"` in it (values: `trace`, `debug`, `info`,
  `warn`, `error`; default `info`) and restart the app. Heavy scan and
  sync runs over a large project generate the traffic; expect several
  runs, not seconds.
- Log file names carry the **UTC** date, not the local one
  (`eunomiasync.<date>.log`) — near local midnight the two dates
  differ. This checklist writes `<date>` for that UTC stamp.
- A plain (non-elevated) PowerShell window — the lock and ACL commands
  touch only the user's own profile. In it, set the abbreviation used
  below: `$d = "$env:LOCALAPPDATA\pro.yepbro.eunomiasync"`.
- After every item, restore what was locked or denied, delete the
  seeded files if any, and set `log_level` back to `info`.

## 1. Rotation past 10 MiB — same-day parts, at most five files

Source: D-143 (T-255), ARCHITECTURE.md §Logging. The per-file cap is
10 MiB = 10,485,760 bytes; the directory holds at most five canonical
log files (`MAX_LOG_FILE_BYTES`, `MAX_LOG_FILES` in
`src-tauri/src/logging.rs`).

**Prepare.** A project large enough that trace-logged scan and sync
runs generate megabytes of log lines.

**Do.**

1. Set `log_level = "trace"`, start the app, note the UTC date.
2. Run scan and sync repeatedly. Watch `$d\logs` in Explorer.
3. Keep going after the first part appears — a full five-slot day is
   the point.

**Pass when.**

- The session logs into `logs\eunomiasync.<date>.log` — the first file
  of the day keeps the exact spec §5.5 name.
- When the current file reaches the cap, the next write rolls into a
  same-day part `eunomiasync.<date>.2.log`, then `.3.log`, … — the
  inserted number is decimal, from 2, no leading zeros.
- No file exceeds 10,485,760 bytes — a file lands at the cap exactly
  and the write after it rolls (check sizes in Explorer properties;
  the one documented exception: a single line larger than the cap
  lands alone in its part, impossible at trace-level line sizes).
- The number of canonical log files — `eunomiasync.<date>.log` and
  `eunomiasync.<date>.<N>.log` names, nothing else — never exceeds
  five. When a sixth would appear, the oldest by name (date, then
  part) is deleted. Files whose names are not the app's own grammar
  are never counted or touched — drop a `notes.txt` into `logs\` and
  confirm it survives.
- The app stays up and responsive the whole time.

## 2. A read-only `logs\` degrades without aborting

Source: D-143 (the startup variant), ARCHITECTURE.md §Logging (the
failure policy and the mid-run variant). Two variants — the policy has
a startup half and a rotation half.

### 2a. Directory blocked before launch — stderr degradation

**Prepare.** The app not running, and `logs\` holding no file for the
current UTC day — delete the parts an earlier item left
(`Remove-Item "$d\logs\eunomiasync.<today's UTC date>*.log"`). The
deny below blocks only the _creation_ of a new file; an existing day
file would be reopened in place, the file log would come up normally,
and the degradation would never fire. Then deny file creation in
`logs\`:

```powershell
icacls "$d\logs" /deny "${env:USERNAME}:(WD,AD)"
```

**Do.**

1. Launch the app from a terminal with stderr redirected to a file (a
   GUI-subsystem executable still inherits redirected file handles, so
   this is the one way to see the degradation on Windows):
   `& "<path to EunomiaSync.exe>" 2> stderr-capture.txt`
2. Use the app normally for a minute.

**Pass when.**

- The app starts and stays interactive — a broken log never aborts the
  launch. (If the launch aborts outright, the deny reached the
  data-layout step instead of the log — record the error text; that is
  a different failure than the one this item proves.)
- `logs\` gains no `eunomiasync.*.log` file during the session.
- `stderr-capture.txt` contains one `error` event naming the failing
  path ("file log unavailable; logging to stderr"). This line is the
  criterion, not decoration: with an unusable stderr the same line
  would be dropped, and the observable half would be only the missing
  file.

**Restore.** Remove the deny, restart the app, and confirm the file
log returns.

```powershell
icacls "$d\logs" /remove:d "${env:USERNAME}"
```

### 2b. Directory blocked mid-session — rotation degrades in place

**Prepare.** As item 1: `log_level = "trace"`, and sync traffic has
brought the current file near the cap. Deny creation in `logs\` while
the app is running (the already-open file keeps its handle; the deny
blocks only new files):

```powershell
icacls "$d\logs" /deny "${env:USERNAME}:(WD,AD)"
```

**Do.** Keep syncing until the current file crosses the cap, so the
writer tries to open the next part.

**Pass when.**

- The app does not abort, and no new part file appears.
- Lines keep landing in the current (over-cap) file — the cap is
  exceeded, never the launch. The current file's size grows past
  10,485,760 bytes.
- Exactly one warning appears in that file:
  "the file log could not rotate; writing continues into the current
  file", with `step=open`, the path and the OS error. One line, not
  one per write — the report fires once per degradation episode and
  retries silently.
- Remove the deny (`icacls … /remove:d …`) and trigger another
  rotation: the next part appears and the log heals by itself.

## 3. A locked log file does not crash the prune

Source: D-143, ARCHITECTURE.md §Logging. The retention prune runs at
startup and before every rotation; a locked file must not take it — or
the app — down. Lock mid-run: a prune failure at startup is silent by
design (no subscriber exists yet to report through), so only the
mid-run prune can show its verdict.

**Prepare.** With the app already running (the startup prune is the
silent one, so the seeds and the hold must exist after a launch, not
before one): `log_level = "trace"`, the current file near the cap, and
`logs\` holding more than four canonical log files (seed copies named
with older UTC dates if needed, e.g. `eunomiasync.2026-01-01.log`), so
the prune has something to delete. Open a hold on one of the oldest
files — the file the prune will try to delete:

```powershell
$h = [IO.File]::Open("$d\logs\eunomiasync.<old-date>.log",
    'Open', 'Read', 'None')
```

Share mode `None` is an exclusive hold: deletions fail while it is
open. Do not lock today's file or the part the rotation is about to
open.

**Do.** Sync until the writer rotates.

**Pass when.**

- The app does not crash; the session continues.
- The rotation still happens: the next part appears
  (`eunomiasync.<date>.<N+1>.log`, where `N` is the part the current
  file carries — part numbers continue per day, they do not restart)
  and new lines land in it.
- Exactly one warning names the locked file: "the file log could not
  rotate; writing continues into the current file", `step=prune`, the
  locked path, an OS error (a sharing violation). Once per episode.
  Grep the old part and the new one — the warn rides the async log
  queue, so it can land on either side of the switch.
- Every unlocked file beyond the retention is deleted as usual.
- Release the hold (`$h.Close()`), trigger another rotation (or
  restart the app): the previously locked file is now deleted — a
  healed disk heals the log, and the retention converges without a
  restart dedicated to it.

## 4. Recovery re-arms the state services (any OS)

Source: D-186, ARCHITECTURE.md's "Recovery mode" paragraph, spec §10's
`E_DB_CORRUPT` row. The recovery commands run the same session tail a
healthy launch runs. The IPC suite proves it over the mock runtime
(`ipc_tests.rs`, the T-322 batteries); the one thing it cannot reach is
the real `setup` hook's recovery-mode return followed by the real
screen's command — this run. The recovery screen landed (T-219): the
frontend mounts it when its startup probe answers the recorded
no-database envelope, the destructive pair confirms through the shared
renderer, and a resolved action re-probes back into the main window.
Dependency: the pass facts below are observed on the matrix, whose
rows have been served with their DB-002 ids since T-444 (D-403), whose
project COLUMNS are the projects store's served list since
T-511 (D-453), and whose CELLS are the library store's served
assignment facts since T-512 (D-458) — the assignment step in the Do
below is live, so the item is runnable end to end.

**Prepare.** App closed. A project with one assigned instruction,
synced once — its unsynced-changes dot clear, no external-change mark.
Overwrite `<data dir>\db\eunomiasync.sqlite3` with bytes that are not
a database (any text file's content). For the second run keep a
`daily-*` copy in `<data dir>\db-backups\` — every earlier launch
leaves one per UTC day.

**Do.** Launch the app and pick "Start with empty database" on the
recovery screen (then: add the project again, create an instruction,
assign it). Repeat from the preparation with a copy instead — pick
the `daily-*` copy — and skip the re-add: the restored projects are
the ones to watch. In both runs, once the matrix shows the project,
edit its target file in an editor outside the app.

**Pass when.**

- No restart in between: the project's unsynced-changes dot lights
  after the assignment by itself — no focus change, no manual refresh.
- The external-change mark appears once the editor saves the target
  file.
- The log carries the recovery's own audit lines — "recovery: the
  damaged database was preserved (renamed, not deleted)", then
  "recovery: started with an empty database …" or "recovery: the
  chosen copy replaced the database …" — and after them neither the
  "watching is disabled until the next launch" warning nor a
  "state not managed" panic.

## 5. An external target-file change is displayed and not written back (any OS)

Source: spec §5.7 SYS-007/008, §7.5 OUT-014 (its display half — the
column state, no merge, no write on a watch event), OUT-015; §7.4
MAIN-028. Not a §8 scenario: this entry was added for the follow-up
recorded at D-183's P3-5 (T-126) — the watcher suite pins the service
half of OUT-014; the display half is UI and has no automation —
written in the same entry shape as the scenario runs below. An
external edit here means a change made by anything but the app — an
editor, another tool.

Landed (T-511): the item runs against real columns. The watching
backend is landed (§5.7: the debounced watcher, the re-check,
`state://file-changed`); the header renders the state icon and text
since the T-364 skeleton (the component battery pins the states, and
since T-176 the header renders the served store's column facts), and
since T-511 the project COLUMNS are the store's served list — a real
external edit folds through the store's file-changed subscription and
flips a real project's header.

**Prepare.** One throwaway scheme-A repo (the scenario section's common
preparation: `git init` plus one commit — never a live repository),
one project added and synced once — its column is clean and shows the
short last-sync time (MAIN-028), and the target file
`<repo>/AGENTS.md` exists. An external editor.

**Do.**

1. In the editor, outside the app, add a line to `<repo>/AGENTS.md`
   and save. Watch the project's column header for a minute — the
   debounce is 300 ms (SYS-007) and the re-check follows it (SYS-008),
   so watch, don't stopwatch.
2. While the mark is showing, read the file again.
3. Restart the app without touching the file; read the column.
4. Run sync; then read the file and `<data dir>/backups/`.

**Pass when.**

- Step 1 flips the column header to the "externally modified" state
  (MAIN-028) by itself — no restart, no manual refresh, and no dialog,
  merge view or conflict prompt anywhere (OUT-014: an external edit
  flips the state without any dialog; the app never merges).
- The unsynced-changes counter does not light: the externally-modified
  state is independent of the dirty flag (SYS-008, DB-021) — a file
  edit is not a library change, and the build hash is unmoved.
- Step 2 sees the editor's bytes, unchanged by the app (OUT-014: the
  app never writes a file because of a watch event).
- Step 3 shows the mark once the matrix first renders after the launch
  — the state is computed at startup (SYS-008), not only from live
  watch events.
- Step 4 overwrites the file: the editor's line is gone (OUT-015; the
  acceptance column: content added by hand disappears after a sync),
  and `<data dir>/backups/<project_id>__<slug>/` gains one copy of the
  externally modified file (OUT-014's acceptance: a sync still
  overwrites the file and makes a backup; BKP-001). The column returns
  to clean and shows the new last-sync time (MAIN-028).

**Restore.** No rights or locks to undo; the scratch project goes with
the scenario section's common-preparation cleanup (the step-4 backup
copy stays under `<data dir>/backups/` by design).

## 6. A locked target file inside a real sync run (Windows)

Source: spec §15.2 T-F8 ("The file is locked by an editor (Windows) →
3 retries, then `E_FILE_LOCKED`; backup kept"), §9.5 step 4, §10's
`E_FILE_LOCKED` row, §9.4 phase 3 step 3; §15.3's Windows row ("locked
files"). The ladder and the run-level verdict are automated — the
retry schedule and its classification are pinned in `eunomia-fs`
(atomic.rs and `tests/fault_injection.rs`, D-099; the REAL
Windows-handle criterion runs on the CI Windows leg), and the
run-level half (the `failed` row with `E_FILE_LOCKED`, the kept
backup, the continued run) is pinned in `sync_pipeline_tests.rs`
(T-128) over the command's write seam. What no automation covers is
the composition this item walks: a REAL held-open target inside a
REAL app run — the app's own watch service, progress and finish
included.

The post-run summary opening this item waited on is landed (T-462/
D-409: the panel's run entry opens the window gated on the §9.4
phase-4 verdicts), so that dependency is gone; what keeps this item
waiting is its own Windows-only nature — a real Windows machine with
a real held-open target. The sync panel landed with T-199 — the Run
sync button and the progress region — and the backend the item
drives is landed and pinned; the window itself landed with
T-203/D-357 (the component reads the run's own answer and the cold
`sync_last_result` read, its component batteries pin the badge, the
counted cells and the E_* + hint rows).

**Prepare.** Two throwaway scheme-A repos (the scenario section's
common preparation), each added as a project and synced once, so both
target files exist and hold the build. One instruction assigned to
both projects; edit its variant text so the next sync has something to
write and back up for both. Hold `<repo1>\AGENTS.md` open WITHOUT
delete sharing — the deterministic holder, the same share-mode shape
the CI test builds, from PowerShell:

```powershell
$f = [System.IO.File]::Open("<repo1>\AGENTS.md", 'Open', 'Read', 'Read')
```

(FileShare.Read alone — no FILE_SHARE_DELETE, so the replace must
refuse.) A real editor that provably locks the same way works too;
verify by the outcome below, not by assumption. Leave the handle
open.

**Do.**

1. With the file held open, run sync (§9.4; the §7.10 `sync_run`
   command; MAIN-024…027's "Run sync" button).
2. Read the summary's per-project rows, the target file, the backups
   folder, the file log; release the holder (`$f.Close()`).
3. Run sync again.

**Pass when.**

- Step 1 does not hang or crash: the run takes a little over 1.3 s
  longer than usual for the held project (§9.5 step 4's 100/300/900 ms
  pauses), then answers — the app's own UI stays responsive
  throughout (SYS-001: the write rides the blocking pool).
- The held project's row reads `failed` with `E_FILE_LOCKED` and a
  message naming the file, the lock and "3 retries failed"; the run's
  verdict is `partial` — the OTHER project is `written` (§9.4 phase 3
  step 3: a failed write stops one project, never the run).
- The held file is intact: the bytes on disk are exactly what they
  were before the run (§9.5: a refused replace leaves the original
  alone), and no staging file of the D-088 grammar
  (`.<name>.eunomia-<8 hex>.tmp`) remains in the repo (§9.5 step 7
  removed it).
- The backup is kept: `<data dir>\backups\<held project's
id>__<slug>/` gained this run's copy of the pre-sync bytes — the
  failed write does not sweep phase 2's committed history (§9.4 phase
  3 step 3).
- Step 3 writes the file: the held project goes `written`, its file
  holds the new build — §10's remedy for a lock is the idempotent
  retry once the holder closed. No new copy appears: the source still
  equals the copy the locked run made, so BKP-010's dedup claims it
  (the pair's one copy is the locked run's own).

**Restore.** Release the holder; the scratch repos go with the
scenario section's common-preparation cleanup (the backup copy stays
by design).

## 7. The §12.2 startup and memory rows on the reference machine (any OS)

Source: spec §12.2 ("Startup until the window is ready (set L): no more
than 2 s", "Memory (RSS, set L): no more than 400 MB", checked "with a
benchmark before release on a reference machine (4 cores, 16 GB RAM,
SSD)"), §15.5 ("The section 12.2 metrics are confirmed on set L");
DECISIONS.md D-135's standing reading (the reference machine, honestly)
and D-239/D-241's carry-forward. The backend's share is automated:
`startup_tests.rs` pins the synchronous startup share (D-239) and the
backend process's RSS over the L startup in a fresh child process
(D-241), and `scripts/measure-startup.sh` reproduces both on
any Linux box (the dev profile, the CI-class budgets). What no
automation covers is the release-profile verdict of the whole row:
the real app — webview included — on the reference machine (a
release-profile cargo-test rerun is impossible by design: D-101's
fault-injection gate refuses non-debug test builds), and on
macOS/Windows where there is no `/proc` for the script's Linux half.

**Prepare.** The reference machine (4 cores, 16 GB RAM, SSD). A
release build of the app. The set-L world in the app's data directory:
500 projects, 1000 instructions, 100 headings, 3 variants per
instruction, 100 000 assignments — seeded through the store's
`data_sets::generate` over the data root's database (the generator's
own suite is the shape's oracle). NOTE the script does NOT seed this
world for you: its set-L fixture lives in the test's temp directory
and is deleted when the run ends, so the app's data directory must be
seeded separately for the item below (a dedicated seeding entry point
for release runs is a recorded follow-up, D-241). On Linux, run
`scripts/measure-startup.sh` first: it answers the backend's share of
both rows (the backend's synchronous startup and the backend
process's RSS, at the Linux legs' documented CI margin) as the automated half of
this item's evidence.

**Do.** Quit the app, then launch it over the seeded data directory
and time from the launch to the window answering input (the matrix
painting the 500 projects). Read the process tree's resident memory
(the app process plus its webview helper processes — Task Manager /
Activity Monitor / `ps` around the app's pid; the sum is the row's
subject).

**Pass when.** The window is ready within 2 s of the launch; the
process tree's resident memory stays at or under 400 MB with the L
world loaded and the first recalculation settled (wait for the
matrix's dirty marks — the first pass is the memory peak the backend
reading isolates). Record both numbers with the release checklist.

**Restore.** Delete the seeded data directory (or keep it for the
other §12.2 release rows — the same world serves them all).

## 8. Confirmed, sync-gated, signed update install (desktop OS; platform split below)

Source: UPD-001/003/006 (§7.9), NFR-012/013 and §10's
`E_UPDATE_FAILED` row. `updater_tests.rs` automates the plugin's real
loopback download and minisign verification, including the valid
vector, tampered bytes, malformed signature, dead artifact endpoint and
installer-error mapping. Its T-372 battery also proves that cancellation
aborts a stalled manifest request and that the startup verdict is readable
without another GET. It deliberately does not launch an OS installer or
replace the running executable; this is the release-smoke half for the
real About flow and platform installer. The About update card is live
since T-211 (D-319): the check button, the startup-verdict at-rest state,
the confirm-gated install button (resting while a sync holds the flag)
and the §10 error region render in About — the smoke below drives the
real plugin through them. REL-004's collapsible dependency-licenses
list (UPD-005; the generated resource since T-235/D-481) is the last
step's subject: its tab-and-arrows gesture is T-405's
keyboard-scrollable container (WCAG 2.1.1 / the axe
scrollable-region-focusable rule — D-356).

**Prepare.** A throwaway data directory and a test-only release build
on each claimed desktop OS. Its configured updater endpoint points to
a controlled HTTPS fixture server (not the shipped stable feed), and
its embedded public key matches the fixture signer. The server logs
manifest and artifact GETs and can serve, in sequence: a valid signed
artifact; the same artifact with one byte changed but the original
signature; and an artifact URL that refuses connections. Keep the
previous installed build available for the restore step.

**Do.**

1. Check for updates in About — open it from the Settings window: the
   "About…" link opens it bare (the at-rest line stands), "Check for
   updates" opens it WITH the check running at once, stacked over the
   open Settings window (the native top layer; closing About returns
   to Settings — T-209's wiring). Choose "Download and install", then
   decline the confirmation. Re-open About and check again.
2. Start a sync that remains active. The About card's install button
   rests (disabled — UPD-003's UI half) with the hint naming the sync;
   no manifest or artifact GET may fire. The gate's own
   `E_SYNC_RUNNING` refusal stays the backend IPC tests' arm — the
   resting button cannot send past it.
3. After the sync finishes, request the install and confirm it — the
   confirmation renders stacked over About (the shared dialog in the
   top layer; the real-WebView half of the nested-form posture, review
   round 1 P3-4). On Linux/macOS, let the installer finish and read
   About's state — on the deb build the finish goes through the
   plugin's privilege prompt (`pkexec`/`sudo`: the accepted SEC-012
   exception, D-623), which the confirmed install completes after;
   the AppImage build prompts for nothing. On Windows, observe the
   plugin's process handoff: it
   launches the installer and exits, so no post-install About state
   exists in the old process.
4. Linux/macOS: quit without applying the pending restart, relaunch, and
   repeat the check against the valid fixture. Windows: after the
   installer relaunches the app, repeat that check in the new process.
5. Switch the fixture to the tampered artifact, confirm an install, and
   record the answer and running version. Repeat with the dead artifact
   URL.
6. Make the fixture accept a manifest GET but withhold its response. Start
   a check in About and close the window before the response. Observe that
   the fixture sees the connection close promptly, the command reports
   `cancelled`, and no retry leaves the app. Reopen About and start a fresh
   check to prove the canceled operation re-arms.
7. With startup checks enabled, launch against each fixture verdict
   (available, up to date, and transport failure). About's at-rest state
   shows the verdict on open (the never-check line, the checking line,
   the settings-off line, the result card or the §10 error region)
   without a new GET — compare the fixture's GET count before and after
   opening About. Repeat with the setting disabled.
8. With About open, expand the licenses list (closed at rest) and press
   Tab until the list itself takes the focus ring (the ring hugs the
   list's inside edge), then press the arrow keys: the list's rows
   scroll (T-405's keyboard-scrollable container, D-356 — the
   tabindex="0" DOM half (T-235) and the inset-ring css rule (T-559)
   are both pinned by the component battery; the rendered ring and the
   real tab-and-arrows gesture stay manual).

**Pass when.** Declining starts no artifact GET and reports no install.
During the sync the install button stays disabled and no manifest or
artifact GET fires. A confirmed valid install reaches the artifact exactly
once and the installer accepts it. On Linux/macOS, About shows
"Installed — restart to apply" until the process is restarted; on
Windows, the old process exits to the installer and the installer
relaunches the app. After the platform's restart/relaunch, the running
version is the fixture's newer version. The tampered artifact is fetched
but never installed: the answer is `E_UPDATE_FAILED`, the version stays
unchanged, and the app continues to answer. The dead artifact URL gives
the same `E_UPDATE_FAILED` envelope and leaves the version unchanged. Closing
About aborts the stalled manifest request without waiting for the normal
timeout, reports cancellation rather than `E_UPDATE_FAILED`, and sends no
retry; the next check succeeds. The startup indicator matches each fixture
verdict (including the disabled gate), and reading it adds no manifest GET.

**Restore.** Reinstall the previous build, remove the throwaway data
directory, and return the test build's endpoint/key configuration to
the shipped stable values (or discard the test-only build).

## 9. The matrix's floating layers follow, clamp and dismiss by hand (any OS)

Source: MAIN-032 (the variant popover and the column "⋮" menu — the
letter's close policy covers both, the popover reusing the
column-menu behavior: closed on outside click, Escape, another layer
opening, or the trigger leaving the viewport (or the document); while
the trigger stays visible the layer follows it, with its position
recomputed on scroll; the box clamps to the viewport; the long text
is scrollable), MAIN-006's viewport-clamp sentence (the name
tooltip's clamp-and-flip half rides this same owner — T-187/D-393;
its scroll/resize policy is close, not the popover's follow), the
D-294 owner
ruling (the follow behavior approved — 2026-11-29; a resize
re-clamps while the trigger stays visible), and the unit suite's
limits — the specs stub the trigger rects and the viewport,
so a real pointer, a real scroll gesture and real focus movement stay
manual. The tooltip's keyboard leg follows D-467 (T-521): the row's
name-cell command cluster — the edit pencil, the hide/restore eye,
the Move up / Move down pair — is excluded from the trigger, and a
move's settle focus return to a command button arms nothing (the
unit pins dispatch that bubbling focusin; the real focus path stays
manual). The close's focus return rides the D-329 modal idiom (T-457,
one owner mechanism: the popover and the menu return to their
triggers, the steal guard, the tooltip excluded — step 10's focus
halves stay manual where the platform decides them). T-405 adds the
keyboard-scrollable container (WCAG 2.1.1 / the axe
scrollable-region-focusable rule — D-356): step 4's tab-and-arrows
gesture is that card's.

**Prepare.** The app with a library of a few instructions and at least
one project column; one cell whose row carries a variant with a very
long text. (The demo library's texts are short; a served row carries
its main-variant id and the popover fetches its own text
(T-444/D-403, T-355), so stage a long variant text in the seed or
data for this run. The DOM half — the full 2999-character text present
and the clamp css — is pinned by the component battery meanwhile.)
For the tooltip's keyboard leg use a row with instruction text and both
move directions enabled: an empty instruction silences the request
before any trigger runs, and a boundary move direction is disabled (not
a Tab stop) — the unit pin enables both so each button is really walked.

**Do.**

1. Open a cell's eye (the variant popover), then scroll the matrix a
   little so the eye stays visible: the popover moves with its eye.
2. Scroll so the eye leaves the viewport: the popover closes.
3. With the popover open on a long-text row, scroll INSIDE the
   popover's own text: it neither closes nor shifts.
4. With the popover open on the same long-text row, press Tab until
   the popover's box itself takes the focus ring (the ring hugs the
   box's inside edge), then press the arrow keys: the box's text
   scrolls and the layer stays open at its position (T-405 — the
   keyboard-scrollable container; the DOM half, tabindex="0" and the
   inset focus css, is pinned by the component battery). Then press
   Escape: the popover closes and the eye takes the focus ring back
   (the focus return, T-457 — the box's keyboard user never falls to
   the document).
5. Open the popover and resize the window: while the trigger stays
   in the viewport the popover re-clamps inside the new viewport and
   stays open; the same for the column "⋮" menu at a viewport's right
   edge. A resize that pushes the trigger itself out of view closes
   the layer (the same visibility rule a scroll follows).
6. Rest the pointer on a row's name cell near the window's bottom
   edge and hold through the 400 ms delay: the tooltip opens below
   the cell, flips ABOVE it when the box would cross the window's
   bottom edge and stays clamped inside the viewport at the side
   edges — the real-geometry half the stubbed-viewport specs cannot
   reach (T-187/D-393). While a tooltip stands, scroll the matrix or
   resize the window: the tooltip closes at once — the tooltip's
   policy is close, not the popover's follow.
7. Tab into an instruction row's name-cell command cluster — the
   edit pencil, the hide/restore eye, then the Move up / Move down
   pair — and hold past the 400 ms delay at each stop: no tooltip
   opens. The name cell's focusin excludes EVERY command button, so
   a first Tab entry and a walk between the buttons arm nothing
   (MAIN-006, D-467 — the pins dispatch the bubbling focusin a real
   Tab produces; the real focus path stays manual). Hovering a
   button arms nothing either: the tooltip's only hover trigger
   is the name text's own mouseenter.
8. Press a row's Move up / Move down and let the committed move
   settle — the focus returns to the pressed button at the row's
   new position (or its opposite when that direction turned
   disabled there): hold past the 400 ms delay and no tooltip
   opens. The settle's own `.focus()` fires a bubbling focusin on
   that command button, which the cluster exception filters, so
   repeated nudges never re-open the tooltip over the reorder
   flow (T-521/D-467; the grid pin proves the focus return happened).
9. Open the column menu, then click another cell's eye: the menu
   closes, the popover opens — exactly one floating layer is ever
   visible.
10. Open any layer and press Escape; then open one and click outside
    it (and on another layer's trigger): each closes, the trigger's
    aria-expanded reads false, and the keyboard focus returns to the
    layer's own trigger (the eye/the "⋮" — the focus return, T-457).
    A dismissal click onto ANOTHER control leaves that control
    focused (the return never steals an existing focus); a click on
    the grid's blank space keeps the grid's own focus (the region is
    focusable — the return fires only when the click takes none).
    The one platform fact a real pointer answers: whether a
    mousedown focuses a button on this OS, which decides the
    H2-replacement arm's return.
11. Open the column menu twice on two different columns: each fresh
    open puts keyboard focus on the new menu's first item.

**Pass.** Every step behaves as stated — the layer is never left
stranded at a stale position (MAIN-032's clamp), at most one layer is
visible at any moment (review H2), focus lands in each freshly
opened menu (the demo's app.js ~1115 fact), and a closing popover or
menu hands the keyboard focus back to its own trigger (the focus
return, T-457).

## 10. The matrix's keyboard navigation on a real OS (any OS)

Source: §11.3 (the keyboard table + the roving paragraph), MAIN-010's
arrow-navigation and virtualization clauses, UI-021's "focus is always
visible", the in-flight focus retention of the matrix screen's buttons
(T-433/D-437: the ruling keeps an in-flight control focusable —
NFR-019's keyboard-position survival over the app's own async work),
and the unit suite's limits — the specs dispatch synthetic
keydowns and stub the scroll extents (happy-dom has no layout and
hardcodes scrollHeight to 0), so a real keyboard, a real focus ring
and a real scroll-to-focus composition stay manual.

**Prepare.** The app with a library large enough to scroll (the DEV
seed or a scanned library), at least two project columns, one
unavailable project, and one hidden instruction (Show hidden off).

**Do.**

1. Tab into the matrix: the region forwards keyboard focus to the
   roving cell — exactly one cell shows the focus ring, the first
   instruction row's first available column. Tab again lands on that
   cell's own controls (the checkbox, then the select or the icons —
   the demo keeps them natively tabbable); tabbing PAST them walks
   the other cells' controls; the grid is left after the last
   control of the last rendered row. Arrows work from the cell; a
   click on blank scroll space focuses nothing and never steals the
   ring (the pointerdown guard).
2. Arrow across and down: the ring moves cell by cell; a heading row,
   a hidden row and an unavailable column's cells never hold the ring
   (the walk skips them); at any grid edge the press does nothing —
   the ring never wraps.
3. Hold an arrow: the ring walks continuously (no auto-repeat guard
   on arrows), and when the ring crosses the window's edge the grid
   scrolls just enough to keep the focused cell visible (MAIN-010).
4. Shift+Down over a few rows: the keyboard range writes the owner's
   row selection (`selectedRowIds`) — SINCE T-183 the row checkboxes,
   the header select-all and the toolbar chip render it, so the range
   is visible as it extends; the tokens are the served ids since
   T-453 (D-428) and the bulk flow behind the chip resolves them —
   the S6 run exercises the whole chain. A plain arrow keeps the
   selection; clicking any
   checkbox re-anchors the next range at the clicked row.
5. Enter on an assigned cell opens the variant picker; Escape returns
   the focus to the cell's checkbox (the ring stays on the same
   cell); Space on the checkbox toggles the assignment.
6. While a cell's select is focused, Arrow keys work the select's
   native list — the grid never steals them.
7. Tab out of the matrix to the Run sync button and press Space: the
   run starts and the button KEEPS the focus ring for the whole run —
   it never enters the native disabled state (the rest renders as the
   dimmed, `aria-disabled`-announced look with the spinner beside it,
   T-433/D-437); Tab and Shift+Tab still walk the panel from it. The
   ring's fate at the END follows the verdict by design: a run that
   reaches its finish (success/partial/failed) opens the summary
   window, which takes the focus (MAIN-024's own act, T-457's modal
   idiom) and returns it to the opener on close; a gate-stopped run
   (the empty-result D-25 ask) opens its asking window the same way —
   the ask takes the focus and returns it on close; only an aborted
   run with no dialog (a `sync_cancel` abort, the pre-write stops)
   leaves the ring where it was — on the button, never fallen to the
   document. (The row eye's own in-flight window
   is the component battery's: its pins hold the wire mid-send — a
   hand-observable window does not exist for a one-round-trip send.)

**Pass.** Every step behaves as stated; the focus ring is visible at
every step (UI-021); the grid is never left with two ringed cells or
none.

## 11. The root-warning banner on a real root launch (Linux)

Source: spec §12.1 NFR-023 (P0): "Linux: running as root shows a
warning, because the created files will be owned by root.";
DECISIONS.md D-266 (T-168 planted the behavior: the backend's
`app_info.running_as_root` flag — the Linux-only effective-uid read,
`geteuid` — drives the `role="alert"` banner the shell mounts above
the toolbar; reading 4 splits the announcement into the best-effort
insertion half and the guaranteed standing region; round 1's F2
handed the real-root half to this checklist). No automation covers
the run: the DEV-mock's `appInfo` arm serves a fixed
`running_as_root: false` (D-266 reading 3) and the component
batteries drive prop fixtures, so a real uid-0 launch in the real
webview — the flag's read, the strip's placement, the announcement —
stays manual.

**Prepare.** A Linux machine with a graphical session and a screen
reader. A release build of the app (`pnpm tauri build`, run from the
repo root — the workspace's target directory is the repo root's
`target/`, so the binary is `target/release/eunomia-sync`). A plain
`sudo` resets the environment, and which GUI variables survive is a
sudoers detail — on the project's dev machine (Wayland) the
`WAYLAND_DISPLAY`/`XDG_RUNTIME_DIR` pair does not survive, so carry
the session's display environment over explicitly, omitting variables
the session does not set (an X11-only session needs only the
`DISPLAY`/`XAUTHORITY` pair). Run the command below from the repo
root:

```sh
sudo --preserve-env=XDG_RUNTIME_DIR,WAYLAND_DISPLAY,DISPLAY,XAUTHORITY \
    target/release/eunomia-sync
```

Prefer the explicit list over `sudo -E`: a full-environment carry-over
could hand the root launch the user's own `XDG_DATA_HOME` and point it
at the user's data directory — the ownership mix-up NFR-023 warns
about. The root launch resolves its own data directory under root's
home — `/root/.local/share/pro.yepbro.eunomiasync/` (sudo's default
`env_reset` gives the command root's home) — and never touches the
user's one. Start the screen reader before the launch.

**Do.**

1. Launch the release binary as root with the preserved environment
   (the command above). If the window does not open under root,
   record how the launch failed — that failure is the finding, and
   the item is not passed.
2. Look at the top of the shell, above the toolbar.
3. With the screen reader running, read the strip: listen for the
   launch announcement first, then navigate to the top of the shell
   and have the strip spoken.
4. Quit, and relaunch the same binary as the ordinary user (no
   `sudo`); read the same region again.

**Pass when.**

- The root launch renders the warning strip above the toolbar, and
  its text carries NFR-023's two substantive phrases — "running as
  root" and "owned by root" (the catalog message reads "EunomiaSync
  is running as root — created files will be owned by root.").
- The warning is available to the screen reader: the strip is
  announced at launch (the `role="alert"` insertion — the best-effort
  half, D-266 reading 4), or, when the assistive technology treats a
  first-paint insertion as initial content, its text is spoken when
  navigated to — the standing region in the accessibility tree and
  reading order is the guaranteed half. The decorative glyph is not
  part of what is spoken (it is aria-hidden).
- The plain-user launch shows no warning strip above the toolbar (a
  first plain launch may still show the fresh-database notice there —
  a different strip, not the warning).

**Restore.** Quit the root instance; remove the root-owned data
directory it created — `sudo rm -rf
/root/.local/share/pro.yepbro.eunomiasync/`, the folder whose
ownership is exactly what the warning names — if the machine should
stay clean. The user's own data directory is untouched.

## 12. The unavailable project's Locate… and Archive actions on a real OS (any OS)

Source: D-09's action half, §11.2's unavailable row, UI-010, UI-011,
DB-015; §7.10 `project_relink`/`project_archive` (D-208's gate order).
Landed since T-177 (D-360). The unit suite drives the REAL mock IPC
but cannot reach the parts that only exist against a machine: the OS
folder picker's modality and cancel, the SEC-003 session gate over a
real pick, the `.git` root resolution on a moved repository, and the
region alert's live rendering of the wire envelopes.

Landed (T-511): the header actions run against real columns — the
project COLUMNS are the projects store's served list, every column
carries its DB-002 id, and the flows are live in the running app (the
component battery holds its D-360's record).

**Prepare.** Two throwaway repos (`rA`, `rB`, each a Git repository
with at least one subfolder), both tracked as columns, and the app
running. (Step 7's archived-collision arm needs one archived project:
step 6 produces it.)

**Do.**

1. Move `rA`'s folder elsewhere (or rename it): the column marks the
   project unavailable — the circle-slash icon with the visible
   "unavailable" text, and the two actions "Locate…" / "Archive"
   render under the marking (D-09; the state is told apart without
   color — NFR-020). A folder that sits on a dead mount instead
   (a hard-mounted share that went away) needs no move: focus the
   window and, after the recheck's per-project probe budget (10 s,
   T-606/D-576), the column marks the project unavailable — the
   screen's generic D-09 marking (the `probe_timed_out` reason rides
   the event, not the screen; the log's WARN is the only visible
   trace, naming the expired count) — while the OTHER columns'
   availability changes keep arriving (the marking, not the whole
   event flow, degrades). The next focus re-probes: a mount that
   answers again clears the marking by itself.
2. Press "Locate…" and cancel the OS picker: nothing is sent, the
   column stays unavailable, the region shows no error.
3. Press "Locate…" again and pick a non-Git folder: the region alert
   answers `E_NOT_A_REPO` with the pick-the-repository-root advice
   (§10), the column stays unavailable, the sync skips the project.
4. Press "Locate…" and pick a SUBFOLDER inside `rA`'s new location:
   the relink resolves the repository root (D-208 point 2) — the
   settings window's Path row reads the repo root, not the picked
   subfolder; the column re-renders available (the marking and the
   actions are gone; the clean stamp or the dirty state returns), and
   the assignments survived.
5. Press "Locate…" and pick `rB`'s path (an ACTIVE project's folder):
   the region alert refuses with the DB-015 validation envelope
   (field `path`), nothing moved.
6. Archive `rB` through the header action (the typed-name ask): the
   confirmation states the spec's facts, the confirm stays disabled
   until the exact name is typed; after the confirm the column leaves
   the matrix.
7. With `rB` archived, Locate `rA` onto `rB`'s old path: the refusal
   now carries the archived arm — the envelope's technical details
   show `existing_project_id` and the restore offer opens over the
   still-standing region alert, naming `rB`; Cancel closes the offer
   and leaves the refusal standing; Restore brings `rB` back active
   and its path leaves the exclusions so the next scan finds it.
8. (1) T-434/D-439: force a matrix write refusal (DEV mock) — the
   region alert below the grid announces (role=alert mounts), the
   four UI-011 answers are present; a successful retry clears it.
9. (2) T-434/D-439: with the region alert standing, the sync panel's
   strip (a run refusal) and the alert paint as separate regions —
   no overlap at the smallest supported window.

**Pass.** Every step behaves as stated (D-09's flow, §7.10's gates);
the refusal envelopes render in the ONE region alert with the §10
advice rows (UI-011), and the archived arm's refusal opens the
restore offer over it (T-464); the successful relink's recovery is visible in
the header without any color-only signal (NFR-020); no step leaves a
stale error showing once a new attempt starts.

## 13. The column order changes by drag and by the menu, and survives a restart (any OS)

Landed since T-179 (D-366, PRJ-019/020). The unit suite drives the
REAL mock IPC and cannot reach a real pointer drag, the OS drag
modality (drag images, Escape cancels, drops outside the window), or
a real restart — this entry covers exactly those.

Landed (T-511): the column order runs against real columns — the
project COLUMNS are the projects store's served list, every column
carries its DB-002 id, and the flows are live in the running app (the
component battery holds its D-366's record).

**Prepare.** At least three tracked project columns; the app running
at a window width that renders all of them.

**Do.**

1. Drag the middle column's header onto the LEFT half of the right
   neighbor: nothing changes (the order is already the asked state —
   the derived no-op). Drag it onto the RIGHT half instead: the two
   columns swap, the hovered header shows the tint with the edge line
   on the dropped side, and the dragged header is dimmed while the
   drag is live.
2. Drag the first column onto the last column's RIGHT half: the first
   column lands at the end, the others keep their relative order.
   During the drag, scroll the grid: the drop still lands only on a
   rendered header; releasing over empty space (or pressing Escape)
   changes nothing and clears the highlight.
3. Press and move on the "⋮" (or the edit/preview icons): no column
   drag starts — the icons keep their own gestures.
4. Open a column's "⋮" menu and press "Move left": the column swaps
   with its left neighbor and the order re-renders. On the first
   column "Move left" (and on the last "Move right") does nothing —
   no send, no error. With a single column both items are no-ops.
5. Hide a column through the toolbar's project filter and repeat a
   menu move: the move counts slots in the full project order (the
   hidden column keeps its slot), not positions among the visible
   ones.
6. Restart the app: the order is exactly the one the steps left
   (PRJ-019/020's AC — kept after a restart).
7. Start a sync and, while it runs, try a menu move: the region alert
   answers the typed `E_SYNC_RUNNING` envelope (SYS-005), the order is
   untouched; after the run ends the move succeeds.

**Pass.** Every step behaves as stated; every committed change lands
in the columns immediately (the send + reload — the UI never shows an
intermediate order); no drag leaves a stale highlight; the restart
keeps the order (the wire's persistence, DB-005's table-wide
positions).

## 14. The too-new database message screen replaces the app (any OS)

Source: D-397, ARCHITECTURE.md's "Recovery mode" paragraph, spec §10's
`E_DB_TOO_NEW` row (DB-004). Since T-440 a startup that refuses the
database for a typed §10 situation does not abort: the session stays
alive database-less and the frontend's startup probe (the
`projects_list` read) answers the parked envelope, so the T-220
message screen is reachable in the real app. The IPC suite proves the
answers over the mock runtime (`ipc_tests.rs`, the T-440 batteries)
and the wiring pins prove the hook parks the refusal — the one thing
neither can reach is the REAL `setup` hook's refusal arm followed by
the real screen mounting in the real window: this run (the section-4
posture, the corrupt twin's).

**Prepare.** App closed. A working data directory with at least one
project (any earlier launch leaves one). With any SQLite tool, set the
database's version ahead: `PRAGMA user_version = 999` on
`<data dir>\db\eunomiasync.sqlite3` (any value clearly ahead behaves
identically — D-332's gate reading: the gate compares, it does not
estimate distance). For the migration arm, restoring a data directory
from a version whose schema is older AND whose upgrade run fails is
the only natural stage (a real broken migration); run that arm only
if a natural case appears — the too-new arm alone covers the session
posture.

**Do.** Launch the app.

**Pass when.**

- The window opens (the process does NOT abort — no crash dialog, no
  vanished window) and shows the message screen: the "Cannot open the
  database" heading, the DB-004 sentence with both schema versions
  interpolated, the Where row naming
  the database path, and the action row's "Update the app to a newer
  version." advice — no recovery buttons (§10's row names none for
  this code; D-332: "the screens have no buttons").
- The toolbar, matrix and sync bar do not render (the screen replaces
  the shell); on a root launch the root warning banner rides the
  screen above it (D-332: "the root banner rides every branch").
- The file log (`<data dir>/logs/eunomiasync.<date>.log`) carries the
  `error` line with code `E_DB_TOO_NEW` and the path/version params —
  and no "watching is disabled" or "state not managed" noise after it
  (the services are parked, not failed).
- The database file is byte-identical to the prepared one (the gate
  read changed nothing — DB-004's "The app does not change the
  database").
- Quitting from the message screen exits cleanly (the close is not
  intercepted by any sync confirmation — no run can exist).

**Restore.** Delete the prepared database (or set `user_version`
back) and let the next launch create/keep the working one; nothing
else persists.

## 15. Collapsing sections survives a restart (any OS)

Landed since T-430 (D-394, the `ui.tree_collapse` §6.5 key): the
collapse persistence is pinned over the REAL mock IPC (the
save-on-change round trip, the restart simulation, the
restore-oracle) — what the suite cannot reach is a real restart of
the real app over a real settings database.

Token caveat: the collapse tokens are the serving layer's identity
vocabulary — the DB-002 row ids in the live app today (T-444/D-403:
the served heading rows all carry ids); names belong to the DEV
gallery's demo world. Tokens persisted before the adoption are
names, match no id and are inert — the section renders expanded
(tree.ts's collapseToken; D-316/D-394).

**Prepare.** A library of at least two headings, each holding an
instruction (so a section's fold is visible).

**Do.**

1. Collapse one section's caret and expand another (the matrix
   starts all-expanded). Each toggle applies at once — §6.5's
   apply-on-change, no Save button — and the caret carries no error
   region (a dropped save degrades to session-only collapse
   honestly).
2. Restart the app: the collapsed/expanded pattern is exactly the
   one the previous session left.

**Pass.** The restore is per-section exact — the persisted set is
the last session's set (D-394's restore-oracle, carried to the real
app); stale tokens (a heading renamed or deleted after its collapse
was saved) are inert — they match nothing and never break the
restore.

## 16. The grid asks are present in the screen reader's tree (Linux)

Landed since T-549 (D-485): the confirmation dialogs the GRID
fragments own anchor at the document root now, because WebKitGTK's
`aria-modal` pruning dropped a fragment-anchored dialog from the
accessibility tree entirely (the live-desktop walk: the ask visible
on screen, the tree holding only an empty stub). Six dialogs carry
the anchor (the row's hide ask, the cell's delete ask, the heading
add/delete pair, the column bulk confirm, the header's archive ask);
this item walks the TWO the live-desktop verification walked — the
hide and the delete asks. The other four are covered by the unit
anchor pins only (the same anchor mechanism; no real-engine AT walk
has staged their worlds yet). The DOM anchor is unit-pinned; what
automation cannot prove is that the REAL engine exposes the asks to
a screen reader — the half this item keeps manual.

**Prepare.** A library with at least one instruction (the row hide
ask) and one per-project custom text (the cell delete ask), a screen
reader running (the Linux engine's consumer — Orca or an AT-SPI tree
walker).

**Do.**

1. Open the row's hide ask (the eye-off button) and walk the tree:
   the dialog, its heading, and both buttons must be present.
2. Open the cell's delete ask (the delete icon on a custom-text
   cell) and walk the tree the same way.
3. Close both by the dialog's own buttons and confirm the row and
   cell controls return to the tree.

**Pass.** Both asks are present in the tree with their heading and
buttons while open (the dialog must not be silence behind keyboard
luck), and the document returns after the close. If an ask is
missing from the tree while visible on screen, that is the D-485
defect class returning — record the frame and the tree dump.

## 17. The packages install and run on a clean system (desktop OS; platform split below)

Source: spec §14 (the package table: macOS `.dmg`/`.app` arm64 and
x64, Linux `.deb` and `.AppImage` with the `webkit2gtk-4.1`
dependency, installers not signed — P1), §15.1 (the manual smoke
home), §15.3's Linux row ("running the AppImage"); card T-232/D-486.
CI proves the build half — the `package` job produces the artifacts
and uploads them (`if-no-files-found: error`) — but a built package
is not an installed one, and a clean system is a state this dev
machine cannot reproduce. This entry is the install half.
Since T-646 (D-559) the shell's manifest declares
`crate-type = ["rlib"]` — the bundled bin links the lib as an
rlib and no staticlib/cdylib artifact exists, so a lib-linkage
regression surfaces at this item's launch steps rather than as
a separate build artifact to inspect.

**Prepare.** The `packages-*` artifacts from a green `package` run
(downloaded from the workflow run page), and a clean OS per leg:
Ubuntu 24.04 or newer without `libwebkit2gtk-4.1-0` installed (a VM
or container fresh enough that `dpkg -l libwebkit2gtk-4.1-0` reports
not-installed), macOS 12.3 or newer matching the artifact's
architecture (arm64 dmg on Apple Silicon, x64 dmg on Intel). The Windows
NSIS leg uses the `.exe` from the release workflow's
`release-build-windows-latest` artifact (T-234 deferred that format to
the release workflow, D-514) on Windows 10 22H2 or newer (D-26).

**Do.**

1. Linux, deb: `sudo apt install ./EunomiaSync_<version>_amd64.deb`
   (apt, not `dpkg -i`, so the dependency resolution is real), then
   launch EunomiaSync from the desktop entry.
2. Linux, AppImage: `chmod +x EunomiaSync_<version>_amd64.AppImage`
   and run it (`./EunomiaSync_<version>_amd64.AppImage`). The image
   embeds the standard type-2 AppImage runtime, which mounts through
   FUSE: on a system without FUSE (a container, or a desktop that
   ships no libfuse2) the plain run fails with the runtime's own
   "Cannot mount AppImage" error — then run it as
   `APPIMAGE_EXTRACT_AND_RUN=1 ./EunomiaSync_<version>_amd64.AppImage`
   (the runtime's documented escape; the extract-and-run flag the
   BUNDLER sets is a build-time detail of running linuxdeploy, not a
   property of the shipped image).
3. macOS: mount the dmg, drag the `.app` to `/Applications`, eject
   the dmg. Open the app BY HAND through the context menu (right
   click → Open, then confirm in the dialog).
4. Windows: run the NSIS installer as an ordinary user (no elevation),
   leaving the installer's "Remove user data" checkbox off (REL-003),
   then launch the installed app.

**Pass when.**

- Step 1's apt line reports the webkit2gtk resolution (the
  `libwebkit2gtk-4.1-0` dependency pulled or already satisfied by an
  explicit apt line, never a missing-dependency error — spec §14's
  "Depends on webkit2gtk-4.1") and the app window opens and renders
  the empty-project state.
- Step 2's AppImage opens the same window without a missing-library
  dialog (§15.3's Linux row: running the AppImage) — either through
  FUSE or through the extract-and-run escape above. The image is
  self-contained for the web stack: the AppDir carries
  `libwebkit2gtk-4.1.so.0` and `libgtk-3.so.0` inside `usr/lib/`
  (that is why the artifact is tens of MiB and why §14 assigns the
  webkit dependency to the DEB, not to the AppImage); the rest of
  the system stack (glibc, X11/Wayland client libs) still comes from
  the OS.
- Step 3 shows the unsigned-app dialog (§14 P1: "Installers are not
  signed or notarized for now… the app must be opened by hand
  through the context menu") and the app opens after the explicit
  confirm — on a system older than 12.3 the Finder refuses instead
  (the package declares the NFR-001 floor, D-207).
- Step 4 installs per-user without admin rights or an elevation prompt
  (§14's Windows row), and the app runs after the install: a SmartScreen
  warning is possible because the installer is unsigned (D-27, §14).
  The data directory is `%LOCALAPPDATA%\pro.yepbro.eunomiasync\` (§5.5).
- Every leg: the app runs unprivileged and writes its data directory
  under the spec §5.5 identifier (`pro.yepbro.eunomiasync`);
  SEC-012/NFR-011 speak of the app process, not of the package
  manager itself — the deb package installs use the package manager's
  usual root: the apt step here (step 1) and, inside the app, the
  confirmed deb update install (D-623); the AppImage/dmg legs never
  elevate at all.

**Restore.** Uninstall per leg: `sudo apt remove eunomia-sync` (the
deb's Package field is the product name's kebab spelling;
REL-003: the data directory survives an uninstall — check
`~/.local/share/pro.yepbro.eunomiasync/` is still there after the
remove); delete the AppImage file; drag the `.app` to the Trash and
remove `~/Library/Application Support/pro.yepbro.eunomiasync/` if
the scratch state is not wanted; uninstall the Windows NSIS build with
"Remove user data" left off and confirm
`%LOCALAPPDATA%\pro.yepbro.eunomiasync\` survives (REL-003). The
clean-system machine itself is the throwaway.

## 18. The screen-reader passes over the main scenarios (desktop OS; screen reader required)

Source: spec NFR-019/020/022 (§12.4 — "the target is WCAG 2.1 AA for
the main scenarios"), §11.2 (the matrix cell states' screen-reader
labels), §11.3 (the keyboard), UI-021; card T-222. The automated half
of T-222 — axe sweeps over the main window, matrix, editor, sync
panel and dialogs in Playwright (`e2e/a11y-main.spec.ts`,
`e2e/a11y-screens.spec.ts`) — proves the rule-based WCAG checks only;
axe-class tools catch roughly a third of WCAG issues (the vue-a11y
skill's testing note), and what a real screen reader announces cannot
be automated at all. This entry is that manual half: walking the main
scenarios by ear, the way NFR-019's "target" is meant.

**Prepare.** A screen reader running against the dev or release app:
on Linux, Orca over the WebKitGTK AT-SPI bridge; on Windows, NVDA
(or Narrator) over the Chromium WebView; on macOS, VoiceOver. The
mock-backed dev server (`VITE_IPC_MOCK=1 pnpm dev`, fixture set `s`)
or a release build both work — the surfaces are the same. A library
with at least one instruction and a project column with an assigned
cell. Note the standing platform context (D-485): the WebKitGTK
bridge prunes the tree under `aria-modal` dialogs and has known
unexposed-text gaps — judge Linux findings against D-485's recorded
defect classes before treating them as app bugs.

**Do.**

1. **The main window at rest.** Focus lands in the window and arrow /
   Tab reaches the toolbar (search, filter, the right cluster), the
   matrix and the sync panel. The window's name is "EunomiaSync"; the
   toolbar controls announce their accessible names ("Search by
   instruction name", "Project filter" — its option reads "All
   projects", the right cluster's buttons their labels); the sync
   counter announces the zero-dirty form.
2. **The matrix (§11.2/11.3).** Arrow through a few cells: each
   announces "instruction — project: state" (an assigned main cell
   says "Assigned, main variant"; a not-assigned one "Not assigned";
   a changed cell appends "changed") — never color alone. Space
   toggles an assignment and the new state is announced; Enter opens
   the variant picker and Escape returns to the cell. Heading rows
   announce as headers and are skipped by the arrows.
3. **The editor.** Open the create dialog first ("+ New instruction"):
   the name field and the text tabs announce their labels; the dialog
   has NO variant list (LIB-002 keeps it out of the create shape).
   Close and open the EDITOR with its variant list — the instruction
   row's edit command in the matrix's Instruction column ("Edit
   instruction: <name>"): the name field, the variant list (each row
   announces its variant name and its controls) and the text tabs
   announce their labels; the save/cancel buttons announce. Edit the
   text and close (Escape): the unsaved-changes dialog announces its
   question and both buttons, focus lands inside it, and both answers
   return focus to the editor (Save) or the matrix (Discard).
4. **The sync panel and its dialogs.** Press Run sync: the button
   announces its pressed/resting state, the progress live region
   announces the run's ticks ("k of N") without stealing focus; the
   summary dialog (when present) announces the run verdict, the
   counter chips and the per-project rows as a table.
5. **A confirmation dialog (UI-010/NFR-021).** Trigger any confirmed
   action (e.g. hide an instruction): the dialog announces its title,
   the explanation of what will happen, and both buttons; focus starts
   inside; Escape/Cancel returns focus to the trigger.

**Pass.** Every main-scenario control is named by the screen reader,
state changes are announced without focus theft, and every dialog
announces its content with focus inside it — the §11.2 labels verbatim
where the spec names them. A control that is visible but silent, or a
dialog whose content is missing from the tree (visible on screen),
is a finding: on Linux, first check it against D-485's recorded
WebKitGTK defect classes (the OCR/escalation trail) — a NEW class is
app-side and gets its own follow-up.

## 19. A symlinked target loop reports the broken-link error (Windows)

Source: spec §9.4 phase 1 step 2 ("A dangling link … `skipped`,
`E_TARGET_BROKEN_LINK`"), §10's `E_TARGET_BROKEN_LINK` row; the fs
layer's loop classification (`is_filesystem_loop` in `eunomia-fs`,
T-604/D-538). The classification is automated where automation can
reach: the Unix arm runs a real ELOOP fixture on every Unix CI leg (the
self-symlink pin in `paths/target_tests.rs`), the Windows arm's arithmetic is pinned
by its `#[cfg(windows)]` unit test, compiled on the Windows legs — and
the fact this item walks is what no Linux runner can produce: a REAL
Windows symlink loop surfacing the Win32 refusal
(`ERROR_CANT_RESOLVE_FILENAME`) through the app's path resolution. That
refusal is what the fix routes to the broken-link verdict the spec
promises; before T-604 it fell into the coarse "cannot inspect" bucket
(`E_PROJECT_UNAVAILABLE`), sending the user hunting for a missing
folder or a dead drive.

**Prepare.** A Windows release build of the app (the common
preparation), a throwaway scheme-A repo added as a project (the
scenario section's common preparation). Make the project's target file
a self-pointing symlink — creating a symlink needs the privilege
(`SeCreateSymbolicLinkPrivilege`): run the one command below from an
ELEVATED PowerShell, or enable Developer Mode first, then come back to
the plain window for the run itself:

```powershell
New-Item -ItemType SymbolicLink -Path "<repo>\AGENTS.md" -Target "<repo>\AGENTS.md" -Force
```

(AGENTS.md pointing at itself: the loop the OS refuses to follow. A
two-link loop — `AGENTS.md → CLAUDE.md → AGENTS.md` — walks the same
verdict.)

**Do.**

1. Run sync (the §7.10 `sync_run` command; MAIN-024…027's "Run sync"
   button).
2. Read the summary's per-project rows, the target path's entry and
   the file log for the skip line.

**Pass when.**

- The project's row reads `skipped` with `E_TARGET_BROKEN_LINK` and a
  message naming the link spelling — NOT `E_PROJECT_UNAVAILABLE`
  (§9.4 step 2's verdict; T-604's whole point). The run verdict
  follows §9.4 phase 4 step 3: `partial` or `success` when other
  projects were written or left unchanged beside the skip, and
  `failed` when this skipped project is the ONLY active one — the
  skipped row with its code is the pass signal either way, not the
  run's overall verdict.
- The skip's log line carries the code, the project id, the frozen
  target path and an OS code (§10: every error logs its code, project,
  path and OS code) — the Win32 refusal rides in the details, it is
  not swallowed by the classification.
- The link is untouched after the run: `Get-Item <repo>\AGENTS.md`
  still reports `LinkType: SymbolicLink` (resolution only reads; §9.4
  preflight "changes nothing").

**Restore.** Delete the symlink (`Remove-Item <repo>\AGENTS.md`),
restore a real `AGENTS.md` (one more sync after deleting the project,
or a manual write) if the repo is to be reused, and drop the scratch
repo with the scenario section's common-preparation cleanup.

## 20. A preview link cannot navigate the window away (any OS)

Source: D-570 (T-602, the 2026-12-10 backend audit part 4's P2
`webview-navigation-unguarded-preview-links-live`), spec §13 SEC-005.
The unit suite proves the two halves against code the mock runtime
can drive: the sanitizer drops every `a` `href`/`hreflang`
(`markdown.rs`), the allow-list predicate admits only the app's own
origins (`lib.rs`'s `is_app_origin` over a URL table), and the
window-side WIRING (the hook's `create_main_window` call, the
`cfg!(dev)` gate, the `on_navigation` attach) is pinned by the text
pin in `config_tests.rs`. This run observes the COMPOSITE outcome a
real user gets — clicking a rendered link does nothing — which is
the acceptance the audit asks for. Honest boundary (recorded in
D-570 as the window-half residual): because the sanitizer has
already removed the `href`, the click is not a navigation request at
all, so this item does not by itself drive the webview's policy
machinery (webkitgtk's `decide_policy`, WebView2's
`NavigationStarting`, WKWebView's `decidePolicyForNavigationAction`);
provoking a REAL navigation against the guard (a dev-build trigger
or the inspector's `location.assign`) is the residual the future
`verify-eunomia` skill inherits (no such skill exists yet; checked
`.opencode/skills/`).

**Prepare.** App running with one project and its target file synced.
An instruction (or the target file's own text) carrying a Markdown
link with an http target, e.g. `[Details](https://example.com/)`.
Open the instruction editor's Preview tab (or the column "⋮" menu's
"Preview file…" modal) so the link's text renders.

**Do.** Click the rendered link text in the Preview tab; repeat in
the File-preview modal.

**Pass when.**

- The window stays in the app: no navigation happens, the URL bar-less
  frame keeps showing the app's own UI (the link renders as text —
  with no `href` the click is inert by construction; the window-side
  allow-list is the second, independent refusal).
- The app keeps working afterwards: the matrix, sync and the modal
  all answer normally (a canceled navigation must not disturb the
  session).

**Restore.** Nothing persists — the click leaves no state.

## 21. A verdict frozen by an unavailable root heals itself, and a removed root re-arms (macOS; Windows boundary below)

Source: D-581 (T-607, the 2026-12-10 backend audit part 5's P2
`P2-partial-passes-never-re-arm-a-recreated-project-folder`) and
D-635 (T-695, the whole-directory removal signal and fast-clone
re-arm). The Linux legs are automated (`file_watch/service.rs`: the
acceptance proofs drive the real service over real inotify — a
partial pass whose affected root probes unavailable schedules the
delayed follow-up, and the marking appears with no availability
event, no sync, no focus; the `rm -rf`-and-recreate fast clone is
re-armed and reclassified by the `DirRemoved` signal's full pass,
with the delayed follow-up when the root is still gone at pass
time). This entry covers the platforms whose legs are not
automated. What is checked here are the OBSERVABLES those changes
healed: an external edit made while the root stopped probing as a
repository is reported by a delayed follow-up pass once the root
is back, and a removed-and-recreated repository folder (the
whole-folder `rm -rf && git clone` shape) is watched and reported
again — no focus, no sync, no restart in either case. Windows
reach (notify 8.2.2 `src/windows.rs:367-374`): the backend unwatches
a deleted directory without emitting an event, but since D-641 the
watcher translates there — the children's own removal events, probed
against the parent directory's existence at flush time, deliver the
same `DirRemoved` signal (and the same WARN line) when the directory
is still gone. Two residual boundaries stay: a directory deleted AND
recreated inside the debounce window reads alive at flush time, so
the fast-clone arm below does not apply there — the `.git` arm still
does, and that shape waits for the D-581 partial-skip follow-up when
the root is gone at pass time, else an anchor; and a deletion whose
flush batch carries no watched-name removal delivers nothing at all
(the backend's unwatch is silent, nothing to probe — the pre-T-695
silence, healed by the anchors and the next full pass).

**Prepare.** One throwaway scheme-A repo (the scenario section's
common preparation: `git init` plus one commit — never a live
repository), one project added and synced once — its column is
clean and `<repo>/AGENTS.md` exists. A terminal and an external
editor. Read the column ONCE before the exercise and confirm it is
clean — that is the baseline observation; during the exercise
itself there is no time to look (the heal is one-shot and fires
about 2 s after the skipping pass, so the restore must beat it).

**Do.**

1. In the terminal, outside the app: remove the repo's `.git`
   entry only (`rm -rf <repo>/.git` — the folder itself stays).
2. In the external editor, edit `<repo>/AGENTS.md` and save; then
   IMMEDIATELY (within roughly 2 s of the save — after that the
   delayed follow-up has already probed the root and done nothing,
   and the entry must be restarted from step 1) restore the
   repository shape in the terminal: `mkdir <repo>/.git`.
3. Do NOT focus the window, do NOT run sync, and do NOT touch
   `AGENTS.md` again: wait a few seconds (the follow-up pass is
   delayed by 2 s after the skipping pass) and read the project's
   column header.

**Pass when.**

- Step 3 flips the column to the externally-modified state by
  itself — the delayed follow-up pass re-read the file with the
  root back: no restart, no manual refresh, no focus, no sync.
- The flip happened WITHOUT any further write to `AGENTS.md`: if
  the file was saved again after the restore, the flip (if any)
  came from the ordinary partial pass of a healthy root, not from
  this mechanism — that run does not count, restart the entry from
  step 1.
- No dialog, merge view or conflict prompt appears anywhere, and
  the app never writes the file because of a watch event (OUT-014);
  a later sync still overwrites the file as it always would.

**Fast-clone arm (T-695, macOS — Linux automated; on Windows the
one-step shape below recreates the folder inside the debounce window
and stays on the D-581/anchor path — D-641's residual).** Prepare
the same clean synced project. In the
terminal: remove the folder and clone it back in one step
(`rm -rf <repo> && git clone <source> <repo>` — the new folder and
inode land before any refresh). Do NOT focus the window, run sync,
or touch `AGENTS.md`; wait a few seconds, then edit `<repo>/AGENTS.md`
once more in the external editor.

**Pass when.** The column reflects the re-cloned target by itself
(externally modified if it differs from the build, clean if it
matches), with no focus, sync, or restart; the later edit reports
itself through the re-armed watch; the log carries one WARN line
`a watched directory was removed; re-arming the watch and
re-reading its files` with its `files=` count; and no dialog, merge
view, or conflict prompt appears, the app never writes the file
because of a watch event (OUT-014). (If the folder is still gone at
the signal's pass, the one delayed follow-up runs about 2 s later —
the same one-shot boundary as the `.git` arm above.)

**Restore.** The scratch project goes with the scenario section's
common-preparation cleanup.

## Scenario runs S1–S7, S9, S10

The release condition (spec §15.5): "The manual checklist for
scenarios S1–S7, S9, S10 is done on each OS, and the manual smoke
checks tracked in `docs/manual-smoke.md` pass." The entries below
restate the scenario runs the spec owns (spec §8) in the same
Prepare/Do/Pass-when shape, with pass criteria tied to the spec's
requirement IDs; the platform mechanics an entry adds (rights
changes, folder renames) are only means to reach the spec's own
states, never new claims.

**Pending surfaces.** The entries are written against the spec's
surfaces (§7, §8, §11). The summary below is the state as of
2026-12-03; each entry's own Landed/Pending line is the finer
per-surface truth, and the summary follows it sentence for sentence.
The main-window surfaces have landed window by window
since this section was first written: the "+ Add project" flow and
the settings window it opens (T-157, T-160) with the Backups tab's
read and OS save-dialog export (T-164, T-354), the scan window
behind the empty state's "Scan folder" button (T-158, T-159,
T-417), the instruction create dialog (T-185) and the heading
lifecycle with its header-add dialog (T-196), the matrix grid's row
facts, inline variant select and re-leveling sends (T-171, T-174,
T-197), the instruction editor's save, variant add/delete and
History panel (T-192, T-193, T-194, T-195) with the per-project
custom mode opening from the cells (T-188, T-357), the column
menu's bulk pair (T-184), the bulk-assign selection and dialog
(T-183), the sync panel with its counter pill (T-199) and the live
"Unsynced changes" dialog (T-200), and the sync summary window, the
backup-failure error alert and the §9.4 close-confirmation dialog
with the macOS Quit surgery (T-203, T-204, T-205, T-402).

A landed window is not a finished scenario: the matrix's feeding has
landed in stages — the first column rides the served tree since
T-444 (D-403), the row selection with the toolbar's bulk flow ride
the served tokens since T-453 (D-428), the project columns ride
the projects store's served list since T-511 (D-453), and the CELLS
ride the library store's served assignment facts since T-512 (D-458 —
the id-keyed sparse matrix, the cells' served id pairs fed), so the
per-cell sends are live. S1/S2's grid-visible halves and
the column-header pencil's settings read surface closed with the
column feed (T-511). The editor's row pencil and S3a's heading/drag
flows are live on the served rows (T-444/D-403, T-198/D-398). The
other pending halves their entries name are closed by the two-launch
form (T-551/D-495): §9.4's confirm arm is walked (S7 below — the
ask, the confirmed exit, the next-startup `interrupted` marking) and
the mid-run Cancel control's check is walked (the T-552/D-488
surface — S7's own walked line); S10's cold-start read is walked at
its machine oracle and the panel's cold facts, while the summary
WINDOW's own no-write line still has no cold-start opener in the
real app (the D-409 gate; S10's entry names it). The mid-run Cancel
control and the per-column run marking (S7) landed with T-552/D-488 —
the panel's
progress region carries the Cancel button while a run holds the flag,
and each project column shows its in-run marking (the wire's
aggregate progress carries no project ids, so the per-project
verdicts stay the summary window's). The scenario runs themselves are
closed: S3b/S4/S6 had their
real-IPC pass on 2026-12-03 (D-466) and 2026-12-04 (D-472), and
S5/S7/S9/S10 followed (2026-12-04, D-475). Each entry below names its surfaces and their
state in its own line — the Landed note lists the live halves, the
Pending line names what keeps the remaining steps unexercisable;
where such a line names a spec §16 milestone, it names the entry's
own (the milestone table maps S1/S2 → M1, S3/S5 → M2, S4–S6 → M3,
S9 → M4, S7/S10 → M5). An entry may name a surface another
milestone owns — the Activity window is M6 ("Service features"),
the matrix columns are M3 even to S1/S2 — so an entry becomes
executable when every surface it names has landed, whether or not
its own line names each milestone involved. The backend commands
are not enumerated here any more: the source of truth is the
`collect_commands!` block in `src-tauri/src/lib.rs`, and the
entries name the commands their steps turn on where a step does
(the no-duplicate ruling, D-390 — the inline list had already
drifted behind lib.rs and any re-listing would drift again).

**S8 and S11 are deliberately absent** — P1, post-1.0 (spec §15.1's
e2e row, §16's next stage), not in §15.5's list.

### Common preparation

Per OS — the release condition is per OS:

- The release build installed and launched at least once, so the data
  directory exists: Linux `~/.local/share/pro.yepbro.eunomiasync/`,
  macOS `~/Library/Application Support/pro.yepbro.eunomiasync/`,
  Windows `%LOCALAPPDATA%\pro.yepbro.eunomiasync\` (spec §5.5;
  ARCHITECTURE.md, Data directory). The entries write `<data dir>` for
  that path.
- Throwaway Git repositories in a scratch folder — `git init` plus one
  commit each; a repository is any folder with `.git` (ALG-052). Sync
  writes real files into the projects: never point the app at live
  repositories during a checklist run.
- Settings at their §6.5 defaults unless an entry says otherwise
  (scheme A, `AGENTS.md`, `sync.skip_identical` on, scan depth 6 with
  the default exclusions).
- After every entry: restore anything that was denied or read-only,
  and clean the scratch projects out of the app if the list should
  stay empty for the next item.

### S1. Adding a project by hand

Source: spec §8 S1; §7.1 PRJ-001…004, PRJ-010 (D-29), PRJ-012; §6.8
DB-040…042.

Landed since T-511: the matrix-column half and the settings READ
surface for an ARBITRARY project are both live — the project COLUMNS
render the projects store's served list (the wire order, ALG-001),
and the column-header pencil opens "Project settings" over the
per-entity read (`project_get`, T-382/D-293; the shell's settings
opener maps the answer onto the window's payload — D-304 reading 6's
recorded follow-up, closed with its caller). Live since T-160: the
settings-OPEN tail — each completed add opens "Project settings" on
the new entry (step 3's pass bullet below runs; the window's Save arm
drives the real `project_update`). Live since T-157: the "+ Add
project" entries (the toolbar button, the empty state,
Ctrl/Cmd+Shift+N) and the whole pick → add → offer flow — steps 1–6
below run end to end against the real backend, and the pass bullets
are reachable. (The backend `project_add_manual`, `dialog_pick_folder`
and the modal's save arm `project_update` are registered — the §6.9
fields and the PRJ-012 scheme/file-name/extra-file half both.)

**Prepare.** Four throwaway repos (`r1`–`r4`), one plain non-Git
folder, one Git folder with read access denied (Windows: `icacls
"<folder>" /deny "${env:USERNAME}:(RD)"`; Unix: `chmod 000
"<folder>"`), defaults untouched (scheme A, `AGENTS.md`). For the
archived branch of step 5, archive one added project first
(type-the-name confirmation, UI-010).

**Do.**

1. "+ Add project" (Ctrl/Cmd+Shift+N): pick the non-Git folder.
2. Pick the read-denied folder.
3. Pick `r1`'s root; repeat for `r2`–`r4`.
4. Pick a subfolder inside `r1`.
5. Pick `r1` again; then pick the archived project's path.
6. Read the new columns' headers in the matrix.

**Pass when.**

- The non-Git folder is rejected with `E_NOT_A_REPO` and no project
  appears (PRJ-001's four cases: repo root, subfolder, again, non-Git).
- The read-denied folder is rejected too — §6.9's project-path
  validation (exists, is a folder with `.git`, is readable), S1's Alt
  "no read rights" — and nothing is added.
- The subfolder pick offers the repository root before anything is
  created.
- The repeat pick shows the already-registered message; the archived
  pick offers to restore the project (DB-015).
- Each completed add opens "Project settings" on the new entry; the
  settings show the defaults copied at creation — scheme A,
  `AGENTS.md` (PRJ-012) — and the Save arm drives the real
  `project_update` (the committed rename re-renders the matrix column
  through the store reload). (Landed — T-160: the opener maps the added
  row's wire facts onto the settings payload; Landed — T-511: the
  PENCIL entry on an existing column opens the same window over the
  `project_get` read.) The window's
  Backups tab reads the real `backups_list` for the opened project
  (Landed — T-164, D-308: date, file, size, sync run per BKP-004;
  empty before the first sync, the copies appear after a real run's
  phase 2 and only for projects phase 2 backed up), and each row's
  save button drives the real `backup_save` (Landed — T-354, D-313:
  the OS save dialog opens from Rust with the suggested
  `<stem>.backup-<stamp>.<ext>` name, the panel confirms the written
  path, a pruned/missing/discarded row refuses in the panel,
  cancelling the dialog answers nothing; restore from the UI is not
  built — P1).
- Overwriting an existing file (a row needs an `ok` copy — the tab
  fills after a real run): choosing a path whose file already
  exists — the OS save dialog shows its replace confirmation
  (Windows' "Confirm Save As"; the dialog is the app's Rust-side
  plugin call, so the prompt is the OS's own), and once confirmed the
  export replaces the file's contents at that path: the panel
  confirms the same path and the file now holds the copy's bytes.
  The app adds no refusal of its own for an existing destination
  (D-233 reading 5: the §9.5 write stages beside the destination and
  renames over exactly what the dialog named); a refusal before that
  rename — the destination held by another process answers
  `E_FILE_LOCKED` after §9.5's three retries — leaves the
  pre-existing file whole (§9.5 step 7).
- The saved file is byte-identical to the stored copy (BKP-012's AC):
  hash the file the panel confirmed and the copy behind the saved
  row — the `.bak` under `<data dir>/backups/<project_id>__<slug>/`
  (the file name's stamp is UTC, the row's date is local) — and
  compare: the two digests must match (PowerShell:
  `Get-FileHash -Algorithm SHA256`, `sha256sum` on Unix), and the
  size column's display form matches the saved file's length.
- The color rule: from a clean project list, `r1`–`r4` get
  pairwise-different palette colors (D-29 assigns the least-used
  color; PRJ-010's full criterion is 12 projects in a row — the
  four-repo pass is its smoke half). Each header shows the color dot
  plus the default label: the first up to 6 characters of the name,
  upper case (DB-042).
- S1's success line: the project is visible as a matrix column.
  (Landed — T-511: the columns render the projects store's served
  list, so the added project's column appears with its stored label
  and color; the store half is component-tested, and the shell's
  served-columns battery pins the feed over the mock IPC.)

**Restore.** Remove the deny (`icacls … /remove:d "${env:USERNAME}"`)
or `chmod 755` the denied folder.

### S2. Scan

Source: spec §8 S2; §7.1 PRJ-002, PRJ-005…007, NFR-015; §9.6
ALG-051…055; §6.5 scan defaults.

Landed (T-158, T-159, T-417): the scan window runs for real behind the
empty state's "Scan folder" button (the spec's one scan entry) — the
pick opens it, the walk streams its progress LIVE over
`scan://progress` through `ipc.events` (D-373), settles on
`scan_start`'s answer, Cancel/closing cancels, "Scan again" re-runs,
and "Add selected" commits exactly the checked rows through
`scan_commit`, closes the window and refreshes the columns through the
projects store. The steps below stay the manual proof of the real walk.

**Prepare.** A scratch root containing: two plain repos; a repo nested
one level inside another repo; a repo under a folder named
`node_modules`; a folder whose `.git` is a file, not a directory
(`echo "gitdir: /somewhere" > f/.git` — the submodule/worktree
stand-in, ALG-052 keys on the file form); a folder with read access
denied (Windows: `icacls "<folder>" /deny "${env:USERNAME}:(RD)"`;
Unix: `chmod 000 "<folder>"`); one repo already added by hand (S1).

**Do.**

1. Start a scan from the scratch root.
2. Watch the modal while it walks.
3. Let it finish; read the three groups; check "Add selected" with
   nothing checked, then add the checked "New" rows.
4. Rescan the same root; then scan a big root and Cancel mid-walk.

**Pass when.**

- The modal showed live progress — folders checked, repositories
  found, current path — plus the active depth and exclusions, an
  indeterminate bar, and a working Cancel (PRJ-002; the visible
  liveness is ALG-053's progress, humanly checked).
- The groups are right: the two plain repos and the nested repo in
  "New" (the scan continues inside a found repository, ALG-051); the
  by-hand repo in "Already added"; the `node_modules` repo skipped
  with reason "excluded"; the `.git`-file folder skipped with
  "submodule or worktree" (ALG-052); the denied folder skipped with
  the OS code and a fix hint — and the scan continued past it
  (PRJ-007). No duplicate rows.
- "Add selected" is disabled until at least one row is checked; the
  add is one transaction (PRJ-002): the added rows appear as columns
  with the defaults, color and label a manual add would have given
  them (S1), and the project settings modal names their origin as
  found by scan (PRJ-008) — both checks live since T-511, like S1's
  (the columns render the projects store's served list; the pencil's
  settings window prefills from the per-entity read, PRJ-008's origin
  included). The commit is also durable across restarts — a rescan of
  the same root lists the committed rows under "Already added", the
  no-duplicates proof.
- Canceling the big scan added nothing (PRJ-002's criterion), and the
  window stayed responsive during the walk (NFR-015).
- The rescan produced no duplicates — the earlier adds sit in
  "Already added".

**Restore.** Remove the deny / `chmod 755` the denied folder.

### S3. Creating an instruction and assigning it

Source: spec §8 S3; §7.3 LIB-002…016; §6.9 validation; DB-016
(`E_CONTENT_RESERVED`); OUT-010/011; DB-021/022.

Landed since this note was written: the create dialog (T-185) — the
"+ New instruction" entry (the toolbar button and Ctrl/Cmd+N) opens
it, and its rejections below (the case duplicate, the marker line,
the §6.9 field rules) answer inline from the commands' own typed
envelopes; the created instruction lands at the picked section's end
in the stored tree and shows in the served matrix's first column
(T-444/D-403). The instruction editor opens from a served row's pencil
(`library.editor` in instruction mode, the row's DB-002 id in the
payload — T-187/D-393, live since T-444/D-403). SINCE T-512 (D-458) the
matrix CELLS are served too — the grid renders the library store's
id-keyed assignment matrix and the cells' served id pairs are fed, so
the assignment step's send is live (spec §16 M2/M3's cell halves
closed). The project columns are the projects store's served list
since T-511, release builds included. The create/rename/lifecycle backend is registered —
`instruction_create`/`instruction_update`/`instruction_hide`/
`instruction_restore` (T-328), `assignment_set` (T-331) — so the
assignment step and its DB-022 dirty flip have their backend in
place.

**Prepare.** One project added, never synced. A project with no
assignments that has never been synced is not dirty (DB-021) — note
the pill shows zero. Note the target file's state
(`<repo>/AGENTS.md` should not exist yet under scheme A). One
instruction already in the library — the duplicate probe's target
(create a throwaway one first if the library is empty).

**Do.**

1. "+ New instruction". Try the rejections first: a name duplicating
   the existing instruction's, different case only; a text containing
   a line equal to `<!-- EUNOMIASYNC:BEGIN -->`.
2. Fix the fields (name, main-variant text — the main variant is
   named `Main`), pick a section (create a heading first if none),
   save.
3. In the same instruction's editor, try renaming the variant to 101
   characters — rejected inline; restore the name.
4. Assign it to the project: click the cell or press Space — live
   since T-512 (D-458): the cell carries the served id pair and the
   send writes right away (MAIN-011).
5. Without running sync, watch the sync panel and the target folder
   for a minute.

**Pass when.**

- Every invalid input is rejected inline and live (§6.9) — the case
  duplicate among visible instructions, the marker line with
  `E_CONTENT_RESERVED` ("Save rejected"), the 101-character variant
  name — and nothing is half-saved: an entity is never saved partly
  (§6.9's tail).
- The save lands in the DB immediately and no file changed:
  `<repo>/AGENTS.md` is still absent/untouched (OUT-010/011 — files
  change only with "Run sync").
- Within ~150 ms of the
  assignment the project turns dirty (DB-022), the pill counts it, the
  column header shows "unsynced changes" (MAIN-028), and the cell shows
  the assigned state — check mark plus the `Main` select (§11.2; the
  cell renders the store's served fact since T-512/D-458).
- S3's success line, verbatim in effect: the assignment is in the DB
  right away, files are not changed, the project became dirty.

### S3a. Heading hierarchy, deletion and library moves

Source: spec §7.3 LIB-030…034; §7.4 MAIN-015…023; §6.2/6.4;
ALG-060…062; DB-005/DB-011; §7.10 `heading_create`,
`heading_update`, `heading_delete`, `items_move`.

Since T-196 the heading lifecycle landed, and the matrix's tree is
served (T-444/D-403): the rows carry their DB-002 ids, so the T-197
re-leveling surfaces are live end to end — the "Change level" and
"Shift branch level ±1" buttons render their disable STATES and the
sends are real (D-385's fed-side caveat predates the adoption). The
row "+", pencil rename and trash delete flows and the delete
confirmation are live end to end on the served rows (D-403's id
obligation); the component batteries pin them over the REAL mock IPC
(HeadingDialog.spec.ts, MatrixTreeRows.spec.ts, store.spec.ts), and
the steps below walk the real shell. Executable today: the header "+"
opens the add dialog with the §6.9 gate (validation, refusals —
observable in the window), and the LIB-037 disable STATES render per
membership.

**Prepare.** One project added, never synced. Build this library order:
`## A`, instruction A1, `### B`, instruction B1, `## C`, instruction
C1. Note the target file's state (under scheme A, `<repo>/AGENTS.md`
should not exist yet).

**Do.**

1. Use the header "+" to open "Add section": an empty or a
   201-character name is refused inline before any send; a valid
   name sends and closes — the created row lands in the store and
   appears in the served matrix at once (T-444/D-403). The row "+"
   (the "Add sub-section under …" title), the pencil rename and the
   trash delete are live on the served rows (D-403's id obligation).
   On a level-6 heading the "+" is disabled with the LIB-030
   explanation — the STATE renders today.
2. Check the trash STATES: the empty root enabled; the root holding
   A1 (or only the nested B, hidden rows included) disabled with the
   reason tooltip; B and every nested heading enabled. A click on
   the disabled trash opens nothing. The delete CONFIRMATION flow is
   live on the served rows (T-444/D-403).
3. Delete B and confirm the dialog ("The section's instructions stay
   in place and become part of the previous section.") — the send
   and the served reload are live (T-444/D-403).
4. Drag A1 onto C1 (right after it), then onto heading A (the end of
   A's section). Drag A's whole branch onto C (its last child), then
   onto the library header (the first root at level 2) — the row
   drag landed with T-198 (D-398) and is live on the served rows:
   they carry the ids the draggable gate needs (T-444/D-403).
5. Rest on a heading row: the "Change level" pair renders with the
   exact from → to labels — at the bounds the refused direction is
   disabled with the boundary reason (an H2 up, an H6 down); the
   "Shift branch level ±1" pair reads the branch's bounds (a branch
   containing an H6 refuses "down", one containing an H2 refuses
   "up"). The disable STATES render and the sends are live (the
   served rows carry their DB-002 ids — T-444/D-403); the changed
   level lands in the store.
6. The keyboard alternative (T-495/D-441, the columns'
   "Move left / Move right" model): Tab to a row's "Move up /
   Move down" buttons (the instruction rows' pair sits after the
   hide/restore eye, the heading rows' after the level pairs — the
   arrow-with-stem glyphs, not the chevrons). With the step 4
   library: press "Move down" on A1 — it lands right after C1 (the
   drag's own outcome, the order saved at once); press "Move up" on
   C1 — it lands at the end of the previous section; press "Move
   up" on a heading section — it swaps with the previous sibling
   section, its level unchanged; a root section above the first
   root moves to the first root position; an instruction stepping
   above the first visible row lands at the list top (the
   file-start position). The boundary directions are disabled with
   the reason in the tooltip and the accessible name (the library's
   bottom, a parent's first/last child). A committed move announces
   ("Moved … up/down to position N" through the live region), the
   focus stays on the moved row's command (the pressed button at
   the new position — or its opposite when the pressed direction
   turned disabled there), and a wire refusal shows the house
   alert. Re-run step 7's restart leg afterwards — the
   keyboard-moved order must survive it like a drag's. The focus
   retention holds across FAR jumps too (A1's drop at C1's section
   end is one): the moved row's command keeps the focus after the
   scrolled window lands (D-441, the round-2 P2-2 — the automated
   battery cannot reproduce a real scroll, which is why this step
   owns the race).
7. Restart the app and reread the library — the served tree comes
   back from the store with the heading writes (T-444/D-403).

**Pass when.**

- The header "+" dialog refuses invalid names inline (1–200, one
  line) and sends nothing; a valid save closes the window with the
  send landed in the store and the new row visible in the served grid
  (T-444/D-403).
- The trash is disabled exactly on a non-empty root (level 2 with
  any item — instructions, nested headings, hidden included) with
  the reason as the tooltip and the accessible name; every other
  heading's trash is enabled; a disabled click opens nothing.
- Create/rename/delete appear immediately on the served rows, B is
  physically gone, B1 keeps its relative order among the instructions,
  positions dense from 1 with no gaps (T-444/D-403; the batteries pin
  the sends, the folds/reloads and the placements over the REAL mock).
- Instruction drops implement "after the row" and "at the section
  end"; branch drops keep nested order and align levels to target + 1
  or root level 2. Self/descendant drops and a level past H6 are
  refused before the send with `E_VALIDATION` and the library
  unchanged (T-198/D-398; the real-pointer halves are what this step
  checks).
- The keyboard pair moves rows with the same outcomes (T-495/D-441):
  an instruction steps one visible position (down onto a heading
  lands the section's end, up crosses into the previous section's
  end), a section swaps one sibling step with its level untouched,
  the boundary directions render disabled with their reasons, a
  committed move announces through the live region and keeps the
  focus on the moved row's command, and a refused send shows the
  house alert with the library unchanged.
- The moved order and levels survive restart. Activity contains the
  heading/instruction journal entries; heading history contains no
  revisions. No project file changed before "Run sync".

### S3b. Instruction and variant history reads

Source: spec §7.3 LIB-026/027; §7.10 `revisions_list` / `revision_get`.

Landed (T-195): the instruction "History" panel, the version view and the
Restore variant command are live — the editor's History button opens the
panel over the real reads, a deleted variant's rows carry the Restore
variant button with its confirmation, and a confirmed restore returns the
row to the editor's variant list. Automated component tests pin the list,
the version view, the restore fold and the refusal posture over the mock
IPC backend.

**Prepare.** One instruction with Main and a second variant. Rename the
instruction, edit Main, then soft-delete the second variant, and create
one more variant named exactly like the deleted one — an active twin for
the refusal step below.

**Do.**

1. Open the instruction's History panel.
2. Read the version list, then open one instruction version and one
   variant version.
3. Restore the deleted variant from its delete row and confirm.
4. Soft-delete it again, then confirm a restore from its older delete
   row (the restore now collides with the active twin's name).

**Pass when.**

- The list names time, operation and entity for the instruction and every
  variant, including the soft-deleted variant; newest versions come first.
- Each real change has its own version and a no-change save adds none
  (LIB-026/D-16); step 3's confirm adds its own `restore` version and the
  undone delete row shows the Restored chip.
- The version view shows the selected revision's complete snapshot; merely
  listing or opening versions adds no Activity entry and changes no file.
- The restored variant is back in the editor's variant list (the selection
  and any unsaved draft untouched); step 4's colliding restore is refused
  in the panel's error region and changes nothing.
- Real-IPC pass (2026-12-03, D-466): steps 1 and 3 and the list/one
  variant-version half of step 2 were walked in the Tauri desktop app
  with `VITE_IPC_MOCK` unset. The panel listed time,
  operation and entity newest-first, including the soft-deleted variant
  and its "Restored" chip; one variant version opened with its complete
  snapshot; a confirmed restore from the delete row returned the variant
  to the editor and added its own `restore` version. Listing and opening
  versions added no Activity entry and changed no file.
- Real-IPC pass (2026-12-04, D-472): the Prepare state was re-staged
  through the UI's own flows (rename, Main-text edit, soft-delete —
  each edit recorded its own revision), and Do steps 3-4 were walked in
  the desktop app (the scripted launcher session,
  `scripts/real-ipc/smoke-s3b.sh`; Do step 2's version-view half
  remains D-466's observation above). Step 4's colliding restore — the
  restore from the OLDER delete row with the active name twin staged
  (the twin itself staged by the UI's own create flow: add a copy of
  main, rename it to the deleted variant's name, save) — was refused
  in the panel's error region ("A field or value failed validation",
  `E_VALIDATION`, the frame grab in the session's `shots/`), and
  nothing changed: the variant stayed soft-deleted, the backend's
  journal recorded the typed refusal naming `variant_name`, and no new
  version was written (the live database and the file log).
  LIB-026's no-change count: a save over a clean draft is not
  dirty-gated at the button — the press lands, the editor closes, and
  the dirty gate withholds the send (the scenario proves the press by
  the editor's fields leaving the accessibility tree), so no version
  was recorded — the revisions count unchanged in the database. The
  entry's real-IPC halves are all observed; nothing remains pending
  for S3b.
  Focus-step re-run (2026-12-04, D-499): the scenario passed on the
  launcher's real exit 0 — the walk now opens with the lesson-8 focus
  step before its first frame read (the T-554 local form, D-490's
  reading 4), completing the uniformity (6/6 scenarios), and the
  step's NO MATCH branch is mutation-proven to discriminate: with the
  grid's aria label typo'd the walk reddens at step 0 (the named NO
  MATCH FAIL, exit 1), then passed again over the byte-identical
  restore.

### S4. Choosing a variant

Source: spec §8 S4; §7.3 LIB-017…025; §7.4 MAIN-001…005; D-02; D-13;
D-207; §11.2 cell states.

Landed (T-174, D-318): the matrix cell select's live write — the
select's change sends `assignment_set` through the matrix actions
(picking a variant sends its served id, picking `Main` the wire's null
active-main selector), unassigning stays the assign checkbox's and
removes only the assignment (the variant stays in the library and is
re-choosable — LIB-019), and a variant deleted by another action
leaves the option list in the same store fold that follows the cell to
the main variant (LIB-023's successor move). Component tests pin all
of it over the real mock IPC backend. The editor's variant list landed
earlier (T-194: the delete confirmation with the affected-projects
count live); the variant commands and the `assignment_set` backend are
registered (T-329/T-331). Since T-453 (D-428) the row-selection and
bulk-assignment surfaces run on the served ids — the bulk flow that
can stage this scenario's assignments over the served rows is live.
SINCE T-512 (D-458) the matrix CELLS render the library store's served
assignment facts and the fed id pairs make the per-cell sends live, so
the steps below (the per-cell variant picks) are executable against
the running app. Real-IPC pass (2026-12-03, D-466): with `VITE_IPC_MOCK`
unset, a cell pick in project 1 wrote that project's assignment to
the copy variant (the store held only that one assignment at the
check), and project 2 was then assigned and picked the empty variant —
its stored variant carried zero content. Deleting the copy variant from
the editor confirmed "1 project is affected"; project 1's cell refreshed to Main
and the dead variant left the select's options. The main variant's
Delete stayed disabled with "Make another variant main first" while a
second variant existed, and disabled with no hint in the instruction
that had only Main.
Real-IPC pass (2026-12-04, D-472): the two halves this entry still
named are both observed in the desktop app (the scripted session,
`scripts/real-ipc/smoke-s4-s6.sh`). The rendered empty-variant cell:
r2's Be brief cell picked the empty variant through the cell's own
select, and the cell renders the dashed-border empty state — the frame
grab in the session's `shots/` keeps the crop (§11.2 row 6, LIB-014).
D-13's build half: the next sync wrote r2's target file with the
heading surviving and NO text block under it ("## Style", the empty
variant contributing nothing), while the control project's file
carried its assignments — the database held the empty variant as the
stored pair for r2. Nothing remains pending for S4.
Focus-step re-run (2026-12-04, D-499): the scenario passed on the
launcher's real exit 0 — the walk now opens with the lesson-8 focus
step before its first frame read (the T-554 local form, D-490's
reading 4), completing the uniformity (6/6 scenarios).

**Prepare.** One instruction, two projects, assigned to both (Main).
Add a second variant (a copy) and an empty one ("Add variant" →
empty). Also create an instruction that has only Main.

**Do.**

1. In project 1's cell, open the select, pick the copy variant.
2. In project 2's cell, pick the empty variant.
3. From the editor's variant list, delete the copy variant — the
   confirmation names the number of affected projects (LIB-023) —
   while the matrix shows project 1's cell.
4. Try deleting the main variant, then the last remaining one.
5. In the instruction with only Main, try the main variant's Delete.

**Pass when.**

- Step 1 changed only project 1: its select shows the picked variant
  while project 2's cell still shows `Main` (check after step 1,
  before step 2) — the other projects are not affected (S4's success
  line; MAIN-005; D-02's one variant per project).
- The empty variant is assignable (step 2): project 2's cell shows the
  dashed-border empty-variant state (§11.2; LIB-014/015). D-13's build
  half — an empty variant still counts as assigned and keeps its
  heading — lands in project 2's file at its next sync: the heading
  survives with no text block under it.
- After the deletion the assignments moved to the main variant
  (LIB-023), project 1's cell refreshed to the main variant, and the
  select no longer offers the dead variant (S4's Alt: the list
  refreshes).
- In the multi-variant instruction, the main variant's Delete is
  disabled with the "Make another variant main first" hint (LIB-024)
  — which also keeps LIB-025's last-variant guard out of sight: a
  removable variant is never the last one, so that disable never fires
  through the UI.
- In the instruction with only Main (step 5), Delete is disabled all
  the same (LIB-024) but the hint is not shown at all — no alternative
  text replaces it (D-207). The wording above belongs to the
  multi-variant case: with another variant present the hint stays.

### S5. Global edit and edit for a project

Source: spec §8 S5; §7.3 MAIN-007/LIB-018; §9.2 (the custom text is
the cell's text); §11.2.

SINCE T-512 (D-458) the cells carry the SERVED id pair — the custom
flow's cell entry (the "+" and edit icon opening the per-project
custom editor, the delete icon's confirmed flow) is live on the served
grid, so the steps below are executable against the running app. The
custom flow itself landed BEHAVIOR-side earlier (T-188): the custom
Save sends `assignment_set_custom` through the store (dirty-gated; the
text stored in the assignment itself), and the confirmed delete
returns the active main. The prefill of an existing custom text is
T-357's own read (the store serves no custom text) — the manual replace flow types
the full text. `assignment_set_custom` (T-331) is registered; clearing
custom text restores the active main, and bulk clear leaves custom cells
untouched. The column menu's bulk pair ("Assign all visible" / "Clear
column", T-184) is LIVE on the columns since T-511: the flow derives
the visible, affected set over the served tree, confirms at 10+
(UI-010) and sends `assignments_bulk` through MatrixActions with the
served column ids the grid feeds (the component battery pins the
behavior over the mock IPC).
Real-IPC pass (2026-12-04, D-475): the halves are observed in the
desktop app (the scripted session, `scripts/real-ipc/smoke-s5.sh`;
three sync runs included). D-472's deviation is closed at its root:
the custom text was staged through the CELL'S OWN "+" (the fresh cell's
replace draft opens as the base variant's copy — the prototype's
opening, landed by the editor's `variant_get` fetch — and the typed
text replaces that copy wholesale; the pair read back `variant_id`
NULL with the exact text, one `assignment.changed` journal row). The
prefill behaved exactly as the entry's two sentences claim: the fresh
cell carried the base variant's copy, and an EXISTING custom cell's
field opened empty (T-357's read — proven by the write: a typed
replacement stored exactly the typed text, nothing concatenated). The
shared variant was untouched by the custom save (the stored content
read back unchanged, S5's success line). "Clear column" on r2's column
cleared a variant-backed pair while the custom cell's pair stood
(MAIN-007) — a deviation recorded honestly: the checklist's
one-instruction world would make "Clear column" a no-op whose press
cannot be proven to land (the LIB-026 lesson), so the world adds a
second instruction ("Clear probe", a variant pair in r2's column) as
the clear's write arm. The file half: after the following sync r2's
file carried the custom text alone (no variant block, no cleared
block) and r1's the edited variant text (§9.2). The confirmed
deletion returned the active main (the pair read back the Main variant
with `custom_text` NULL) and the closing sync wrote the variant text
back into r2's file. Nothing of S5's checklist remains pending.
Filler-free re-run (2026-12-04, D-494): the scenario passed over its
T-541 filler-free world on the launcher's real exit 0 — the walk now
opens with the lesson-8 focus step before its first frame read (the
T-554 local form, D-490's reading 4).

**Prepare.** One instruction, two projects, both assigned (Main); one
sync done (a clean baseline) — or fold the file half into S7.

**Do.**

1. "Edit" from the library: change the main variant's text; save.
2. In project 2's cell, press "+": write per-project custom text
   (different from the variant text); save.
3. Open the library editor again and read the variant text.
4. From project 2's column menu, run "Clear column"; watch the custom
   cell.

**Pass when.**

- The library edit changed the variant for everyone: project 1's
  project turns dirty (the build hash changed, DB-021) but its cell is
  NOT marked "(changed)" — §11.2 marks assignment changes only
  (checkbox, variant, custom text), and a variant-text edit leaves the
  assignment untouched; the new text reaches the file at the next
  sync.
- The per-project editor stored the text in the assignment itself:
  project 2's select shows "Custom", is disabled, edit and delete
  icons appeared (§11.2; MAIN-007).
- The variant text in the library editor is untouched by step 2 — the
  shared variant did not change when edited from a project context
  (S5's success line).
- "Clear column" leaves the custom cell assigned — bulk operations do
  not touch cells with custom text (MAIN-007); deleting the custom
  text is its own confirmation (UI-010) and assigns the main variant
  back.
- After a sync, project 2's file carries the custom text and project
  1's the variant text (§9.2).

### S6. Adding an instruction to several projects at once

Source: spec §8 S6; §7.4 the bulk-operations row; UI-010; MAIN-007;
LOG-001.

The selection and dialog surfaces landed (T-183/D-347): the row
checkboxes, the header select-all (indeterminate on a partial
selection), the "N rows selected" chip and the "Assign to projects…"
dialog are live and pinned by the component battery over the REAL mock
IPC (`useBulkAssignFlow.spec.ts`). SINCE T-453 (D-428) the flow behind
the chip is FED: the rows carry the served ids (the grid's
selectionToken writes) and the flow's served seam resolves them — the
selection → dialog → send → notice chain is live and mock-IPC-proven
end to end in `App.spec.ts` (the real shell's markup included).

`assignments_bulk` (T-331) is registered and applies the whole
row/column product in one transaction. SINCE T-512 (D-458) the custom
flow's cell entry is live on the served cells, so the Prepare below —
project 3 carrying per-project custom text (S5's setup reused) — is
executable: stage the custom text through the cell's own "+" flow.
Real-IPC pass (2026-12-03, D-466): with `VITE_IPC_MOCK` unset, a bulk
over three rows and three projects wrote nine assignments and logged one
`assignment.changed` (`changed: 9`) entry; a second bulk over all seven
rows and three projects announced "the main variant will be assigned in
19 assignments" at the UI-010 threshold and produced ONE Activity row,
"Assignments changed: 19", with result `ok` (one store entry, not one
per project).
Real-IPC pass (2026-12-04, D-472): the remaining halves are observed in
the desktop app (the scripted session, `scripts/real-ipc/smoke-s4-s6.sh`;
two sync runs included). The "already assigned" warning: a bulk over two
rows (one carrying an existing non-main variant, one fresh) against all
three projects answered the warning strip "Already assigned (left
unchanged): r2" (the frame grab in the session's `shots/`), and r2's
non-main pairs were KEPT — the database held its Empty pick and its
Copy2 unchanged after the bulk, while the none pairs received the main
variant (the write arm) and the custom cell was untouched (its text
read back verbatim, MAIN-007). The project-file content checks: both
sync runs finished `success` (the journal), and after the second run
each project's file carried exactly its assignments — r1: the bulk's
two main texts plus its own earlier assignment; r2: the heading with no
block from the empty variant plus the kept Copy2 text; r3: the custom
text plus the bulk's main text. The applied bulk stayed one
transaction (one `assignment.changed` journal entry, `changed: 3`).
A deviation of this walk, recorded honestly: the checklist's
prepare stages project 1 as pre-assigned (Main) so the warning names it
too; in this walk project 1 entered the bulk unassigned (the pick
driver's cell-select ambiguity — D-472's run notes), so the warning's
named carrier is r2 alone; the not-duplicated and kept-variant facts
above are the entry's own claims and were all read back from the
database.
Real-IPC pass (2026-12-04, D-493): the error arm is walked as its own
automated scenario, `scripts/real-ipc/smoke-s6-fault.sh` — the
D-099/D-101 fault arm cannot reach the store transaction this arm
lives on (its points are fs-layer, armed in-process by Rust tests), so
the refusal is STAGED BY THE ENVIRONMENT, the S10 chmod-a-w class: the
seed installs a BEFORE INSERT trigger on `project_instructions` that
refuses the product's last pair. The refusal itself is a real
backend error: the bulk's own loop order puts the three earlier pairs
before the abort (an in-flight fact not externally observable —
D-493's deviation note), and the OBSERVED outcome is exactly §7.4's
AC: the transaction rolled every pair back — nothing applied, no
`assignment.changed` row landed, the backend logged the typed refusal
(`E_VALIDATION`, the constraint-abort class), and the matrix region
alert rendered the full UI-011 set (the OCR read of the frame: the
matrix context line, the title, the Why row with the code and the
constraint class, the action row). After the trigger was dropped (the
chmod-u+w posture), the SAME bulk re-sent through the UI applied the
whole set — four pairs, one journal entry, `changed: 4` — and the
alert left with the next send's writeError clear (D-360's rule). S6's
halves are all closed.
Focus-step re-run (2026-12-04, D-499): both scenarios passed on the
launcher's real exit 0 (`smoke-s4-s6.sh` and `smoke-s6-fault.sh`) —
each walk now opens with the lesson-8 focus step before its first
frame read (the T-554 local form, D-490's reading 4), completing the
uniformity (6/6 scenarios).

**Prepare.** Three projects: project 1 assigned (Main); project 2
carrying a different variant of the same instruction (S4's setup
reused); project 3 carrying per-project custom text (S5's setup
reused). One more instruction unassigned anywhere.

**Do.**

1. Select the first instruction's row; "Assign to projects…"; check
   all three; confirm.
2. Repeat with a bulk that affects 10 or more assignments (10 rows,
   or fewer rows against many projects) — UI-010's threshold.
3. Open the Activity window, filter type Assignments.

**Pass when.**

- Project 1 is not duplicated; project 2 keeps its variant and appears
  in the "already assigned" warning (S6's Alt: the variant is not
  replaced); project 3's custom cell is untouched (MAIN-007).
- The applied bulk is one transaction — no partially applied state is
  visible after the confirm (§7.4's AC: on an error nothing is
  applied; the error half is forced by the smoke's staged refusal —
  the D-493 walk — never a manual check).
- The ≥10 bulk asked for a confirmation carrying the number of changes
  (UI-010).
- The Activity window shows ONE entry for the bulk with the number of
  changes (LOG-001), not one per project.

### S7. Sync

Source: spec §8 S7; §9.4; §7.5 OUT-006…020; ALG-031…033; D-24; §10
(the `E_*` table).

Pending surfaces: none — the per-column run marking and the
mid-run Cancel control landed with T-552/D-488. (The backend
`sync_run`, the phase modules, the `sync://progress` event (T-119) and
`sync_cancel` (T-120) are registered. The sync panel itself landed
with T-199 — the Run sync button, the progress region, the last-sync
stamp and the counter pill over the sync store; the summary window's
component landed with T-203/D-357 over the run's answer and the cold
`sync_last_result` read, and its opener is landed and wired: a
completed run opened the summary window in the 2026-12-04 real-IPC
session (observed opening and closing through its Close button —
D-472's pass, in passing), and the full S7 run has its own pass below.
THE TWO T-552 SURFACES: the panel's progress region carries a Cancel
button while a run holds the flag — one `sync_cancel` send per click
window (the rule-7 latch), no confirmation (cancel-before-backups
destroys nothing), the three-state answer consumed as a state (the
run's own `sync_run` answer stays the authoritative outcome — an
aborted run closes the region with NO summary, the D-409 gate); and
each project column's header sub-line shows the in-run marking
(`role="img"` named per project, the D-475 lesson) while the store
holds the flag, clearing at the answer — the per-project verdicts
stay the summary window's, because the wire's aggregate progress
carries no project ids and MAIN-028 gives a clean column its
last-sync time as visible text (the reading is recorded in D-488).
The run's "k of N" text is LIVE: the
sync store's production subscription over the facade seam landed
with the shell's events wiring (T-455), and the region renders the
stream's ticks (the browser-level pin rides smoke's T-480 test).
Real-IPC pass (2026-12-04, D-475): the full run walked in the
desktop app (the scripted session, `scripts/real-ipc/smoke-s7.sh`;
three runs). Run 1, everything healthy: the live "k of N" region was
observed mid-run (the OCR read of the frame — the bridge names no
span text), the §9.4 close-confirmation fired on a real window close
mid-run (the WM protocol message; the ask appeared with both arms,
and CANCEL kept the window and the run finishing — its summary then
opened and closed through its Close button), every project written
with one backup copy each, every scheme-A file ending in the
ALG-032 creation-marker line, and (b)'s outside-marker title
surviving byte for byte with the managed block inside (ALG-031).
Run 2, broken things: exactly one status per project — (a) `written`,
(b) `skipped` with `E_MARKERS_INVALID`, (c) `skipped` with
`E_PROJECT_UNAVAILABLE`, (d) `unchanged` (the summary's reason rows
observed in the frame; the machine rows assert the same); only (a)
gained a new backup; (b) and (c) kept their run-1 times; the panel's
stamp slot read "Last attempt: partial". Run 3, the byte-identical
repair: every project `unchanged`, no new backup anywhere, and every
file's bytes unmoved (ALG-033/§10's safe re-run). A deviation,
recorded honestly: the §9.4 mid-run window needs a run long enough
to close into, so (a)'s hand-written pre-run file is a generated
~400 MB of ASCII lines instead of the prepare's "any line of text"
(the checklist's own "or a large project" road); only run 1 walked
the large file. Two-launch pass (2026-12-04, D-495; the scripted
session `scripts/real-ipc/smoke-s7-confirm.sh` over the launcher's
two-launch session): the §9.4 CONFIRM arm is walked — the ask fired
on a real mid-run close with both arms, CONFIRM ("Finish the write
and exit") was pressed, the app EXITED ON ITS OWN (the launcher
recorded its exit code 0), the run row was left `running` with every
project `not_started` (the close lands in the run's phase-2 window —
no write in flight, the exit is instant, the corpse is
deterministic; the exit-after-the-write ORDERING itself is pinned by
the ipc battery's parked-seam test, D-219's DoD — a close landing
inside phase 3 was tried first and found flaky, the per-write
progress events churn the a11y bridge hard enough to delay the
confirm click's own processing past the finish), and the NEXT
startup's crash-recovery sweep marked the run `interrupted` (the
row, the `sync.run_interrupted` journal entry, the log line, the
per-project rows/stamps exactly as the exit left them); the
run-again recovery then completed with every project written and the
summary window at its finish. The Cancel-control walk in the same
session's first launch is recorded below (its own paragraph).
Filler-free re-run (2026-12-04, D-494): the scenario passed over its
T-541 filler-free world on the launcher's real exit 0 (the k-of-N
region read "[0 of 4]" live mid-run, the §9.4 cancel arm fired on the
window close) — the walk now opens with the lesson-8 focus step
before its first frame read (the T-554 local form, D-490's reading
4).

The manual check the Cancel control makes exercisable
(T-337/D-234; the control landed with T-552/D-488 — WALKED on the
live desktop 2026-12-04, the two-launch session's first launch,
D-495): cancel a run
mid-flight (before the backups) and open the Activity window — the
run's bracket shows the `sync.run_started`
entry (info, ok) closed by the `sync.run_cancelled` entry (info,
skipped), the same window a backup failure closes with its
`sync.run_aborted` entry (S10 below); the run's summary answers
`aborted` with no target file changed, the progress region closes
without opening the summary window, and the columns' in-run markings
clear with the flag. Walked (D-495, `scripts/real-ipc/smoke-s7-confirm.sh`,
launch 1, step 1): the click landed before the backups (the world's
big bodies hold phase 0's build for tens of seconds — the cancel
point's one consultation sits after phase 1), the journal bracket is
exactly the check's pair (`sync.run_started` info/ok closed by
`sync.run_cancelled` info/skipped, both cross-checked in the
database), the Activity window showed the bracket (the OCR read of
its rows: "Sync run started … ok" over "Sync run cancelled …
skipped"), the run row answers `aborted` with every project
`not_started`, no backup, and the hand-written files' bytes unmoved,
and NO summary
window opened (the D-409 gate — a real negative tree check); the
columns' sub-lines carried the "modified externally" marking over
the in-run marking while the run held the flag — D-488's own
precedence walked live (a hard state is never demoted by a run fact;
the walk's world carries pre-written files precisely so the
precedence shows) — and no "syncing" text remained after the stop
(the OCR of the live frame and the after-stop frame — the bridge
names the role="img" marking not at
all, D-475 lesson 7's class). The three-state answer is observed on
its machine oracle as the `cancelled` arm (D-488): a `tooLate`
answer would have let the run finish — the row would read a finish
verdict and redden the aborted-row assert — and `nothingToCancel`
would have left no live run to stop. The backend half is covered by the automated
battery (the real-command cancel test in `ipc_tests.rs` pins the
entry's shape; the panel, store and shell batteries pin the control's
send, latch and state consumption).

**§9.4's "Closing the window or exiting the app during a sync" — the
dialog half landed (T-205/D-369); the end-to-end line is exercisable
(the wiring landed, T-455).** The backend half is registered (the
`sync://close-confirmation` ask, the `sync_confirm_exit` command, the
write-in-flight wait and the exit); the confirmation dialog is landed
too — the shell's local ConfirmDialog (the primary tone; confirm
sends `sync_confirm_exit`, cancel/Esc sends nothing) over the sync
store's seam. The sync store's production subscription over the
T-417/D-373 facade seam landed with the shell's events wiring (T-455
— the subscriptions precede the first load, D-348 reading 5's
order), so the flow is exercisable end-to-end by hand: start a sync
over a slow volume (or a large project), close the window mid-run —
the close is intercepted and the dialog appears; confirm — the app
exits only after the current project's file and its row are written
(or, if the write is stuck past the confirm flow's 15-second wait
budget — a dead mount, T-605/D-575 — after the budget, with a WARN
line recording the degraded wait); either way the exit lands mid-run
before phase 4, so the run row becomes `interrupted` at the next
startup (§9.4's
recovery paragraph); cancel — the window stays and the run finishes.
With no sync running, closing the window exits the app as usual (no
dialog).

**macOS: the quit gestures ride the same machine (T-402/D-380).** On
macOS the menubar's Quit item is the app's OWN custom item (the
default menu's app submenu is rebuilt at startup with the custom Quit
in the predefined one's place, accelerator Cmd+Q), so both the menu
item and its Cmd+Q key equivalent route through the §9.4 machine
instead of the native `terminate:` that used to kill a live run
silently (D-275): with a sync live, Cmd+Q emits the same
`sync://close-confirmation` ask the window close does (the §9.4
paragraph above is exercisable since the wiring landed, T-455 — the
automated seam battery pins the road: the ask is emitted and held, no
exit until the dialog answers); with no sync live, Cmd+Q exits
immediately; after a confirmed exit a second Cmd+Q is absorbed
silently while the current write finishes. The manual check is the
S7 run with Cmd+Q in the window close's place.

**macOS today, no dialog needed (the menu surgery's own oracles —
the automated battery pins the seam and source-scans the wiring, so
the menubar's real shape is checkable only by hand):** the app menu
lists About, Services, Hide, Hide Others and Quit (Cmd+Q) — and the
File/Edit/View/Window/Help menus are exactly the default's own (the
rebuild copies tauri's recipe, so a tauri bump that adds a standard
app-menu item would silently drop it from OUR copy — this check is
the detector); with no sync running, Cmd+Q and the menu's Quit exit
the app immediately.

**Known residual, do not "fix" by hand:** the DOCK's Quit
(right-click on the Dock icon → Quit, and the Dock menu's quit) still
terminates through the native path — it bypasses every §9.4 seam, so
during a live sync a Dock Quit kills the process mid-write (the next
startup's recovery sweep marks the run `interrupted`, §9.4's recovery
paragraph); covering it needs an upstream fix (tauri
#13778/#9198/#12978 — the INBOX control card tracks it), not a
workaround. Windows and Linux carry no app menu at all (tauri
installs its default menu on macOS alone) — the custom item is
absent there a fortiori, and their quit roads are unchanged (the
window close's last-window exit).

**Prepare.** Four projects, each assigned an instruction of its own
(shared instructions would couple their dirty states): (a) a healthy
scheme-A repo; (b) a scheme-B repo whose target file exists with the
marker pair — `<!-- EUNOMIASYNC:BEGIN -->` and
`<!-- EUNOMIASYNC:END -->`, each on its own line (D-19; "Copy marker
block" in the project's settings is the ready source, PRJ-008) — plus
a hand-written line outside the markers, e.g. a title line above the
BEGIN (the app never creates (b)'s file or inserts the markers, §7.5
scheme B, and an unassigned scheme-B project would trip D-25's
empty-build confirmation instead of writing); (c) a healthy repo to be
made unavailable; (d) a healthy scheme-A repo whose instruction step 2
never touches, so it stays clean and shows the `unchanged` half. Give
(a), (c) and (d) a hand-written `AGENTS.md` each (any line of text):
scheme A fully replaces an existing file and backs the original up, so
run 1 has something to back up for every project (OUT-005; with no
existing file there is nothing to back up — phase 2 copies existing
targets only).

**Do.**

1. First sync, everything healthy: watch the button enter its
   announced resting state (the dimmed, `aria-disabled`-announced
   look — never the native disabled state) during the run, the live
   "k of N" region, then the summary.
2. Break things: edit (a)'s variant text; delete (b)'s closing marker
   line; rename (c)'s folder on disk. Run sync again.
3. Repair without editing content: restore (b)'s closing marker line
   byte for byte, rename (c)'s folder back. Third sync — nothing was
   edited, only repaired.

**Pass when.**

- Run 1: badge "success"; (b)'s file keeps everything outside the
  markers byte for byte, including BOM and line breaks, and gains the
  block between them (§7.5 scheme B; ALG-031); every scheme-A file
  ends with the creation marker line
  `<!-- Created by EunomiaSync YYYY-MM-DD HH:MM:SS <IANA name> <offset> -->`
  (ALG-032 — the time is taken once per run and is the same in all
  projects of the run); `<data dir>/backups/` holds a
  `<project_id>__<slug>` folder per written project, one copy each
  (BKP-001 — possible because every target file existed before the
  write).
- Run 2's summary: exactly one status per project (OUT-009) — (a)
  `written`; (b) `skipped` with `E_MARKERS_INVALID` and the fix hint
  (UI-011; §10: paste the block with "Copy marker block"); (c)
  `skipped` with `E_PROJECT_UNAVAILABLE`; (d) `unchanged`. The overall
  time does not advance — a partial run shows "Last attempt: partial"
  and the per-project times (§9.4 phase 4); (b) and (c) keep their
  run-1 times (OUT-020/DB-024).
- Run 3: every project `unchanged` — (a) and (d) trivially, (b) and
  (c) because a byte-identical repair matches under ALG-033 (the
  comparison drops only the creation marker line); no new backups
  anywhere (D-24; `sync.skip_identical` default on, §6.5); the files'
  bytes are unmoved. That is §10's "running it again after fixing the
  cause is safe", demonstrated.
- With the OS "reduce motion" setting on (UI-022): during a run the
  spinner in the progress area is a static uniform ring — no rotation,
  no accent segment — and the matrix expand/collapse caret changes
  direction without animating. (The caret's transition rides a
  `::before` pseudo-element, which happy-dom cannot compute; this is
  the one reduce-motion claim no automated suite reaches.)

**The D-25 empty-build confirmation, both arms by hand (T-202; the UI
flow's automated battery runs the mock backend, so the real-backend ask
is this check).** The S7 prepare note warned that an unassigned
scheme-B project trips the gate — make that deliberate: a scheme-B repo
with valid markers and a line outside them (the (b) shape), no
assignment. Run sync.

- Pass when: the ask appears naming the project (the count sentence and
  the list, UI-010/NFR-021) and the run stopped before anything was
  written — the file's bytes are unmoved, no backup appeared (§9.4
  phase 1 step 6 "changes nothing"; the gate-stop row is `aborted`,
  D-138). Cancel or Esc closes the ask and sends no second run. Run
  sync again and confirm: the run completes as a full new run — the
  text outside the markers survives, the managed block is emptied
  (ALG-031), a backup copy of the pre-write file appears (§9.4 phase 2)
  — and the ask does not re-appear (the confirmed call carried
  `confirm_empty=true`).

**The Windows anchored write over a long project, by hand (T-400/D-364;
Windows only — the Unix arm's no-follow walk is fully automated, and the
guard's pure comparison runs on the Linux legs' unit tests; the
CI Windows leg runs the long-path unit twin of this item, a real user
tree is the residual).** The anchored entry's Windows protection is the
canonical-form guard pair; dunce keeps the `\\?\` verbatim spelling for
paths beyond the 260-character MAX_PATH bound, so a deep project's
resolved target is verbatim while the guard's re-canonicalization of
its parent strips the prefix — the guard compares through
`dunce::simplified` so the spellings cannot false-refuse (D-364's
round-1 fix). On a real Windows machine: place a project deep enough
that its target path exceeds 260 characters (a long folder chain under
the user profile is enough), run sync twice.

- Pass when: both runs write the project (`written` rows, the target
  file holds the build each time, no `E_WRITE_FAILED` with the anchor
  step in the message); the second run is the regression's exact shape
  — the file exists, so the resolved path is canonicalize's verbatim
  form, the spelling a byte-comparing guard would have refused.
  Note: the within-run swap itself (the guard pair firing on a real
  junction planted between a run's phases) has no manual or automated
  net on Windows — production writes are too fast to swap by hand and
  the production build has no pause points; the guard's comparison and
  its wiring are what the unit tests and this item cover.

### S9. Warning about unsynced changes

Source: spec §8 S9; DB-020…023; MAIN-024…028.

Landed: the sync panel's counter pill (T-199) and its live "Unsynced
changes" dialog (T-200) — the click opens MAIN-026's window over the
sync store's dirty facts (one row per dirty project with its target
file, fetched per project; the "Everything is synced." empty state and
the "Run sync" start, which closes the window and runs through the
panel's one entry). The dirty-recalc backend — DB-022,
`state://dirty` — and its shell wiring (T-533/D-470: the sync store's
production subscription through the events facade, the T-455 pattern)
are landed, so between reads the dialog follows the world the way the
pill does — live, without a re-read. SINCE T-542/D-478 the column
headers' dirty dots read the same live set (joined by the served
column id — one DirtyState cache behind pill, dialog and dots), so the
MAIN-028 marking follows the pill between reads too — live, without a
re-read, in both directions (an edit lights the dot, a sync clears
it).
Real-IPC pass (2026-12-04, D-475): the halves are observed in the
desktop app (the scripted session, `scripts/real-ipc/smoke-s9.sh`;
four sync runs). The pill read all three MAIN-026 forms at their
checklist moments — "2 projects with unsynced changes" after the
variant edit, the singular "1 project" after dirtying project 1 alone
(the second instruction's checkbox plus its variant edit), and "no
projects with unsynced changes" with the zero form after every sync
(the pill's own tree wording is the observation; each count's cause
and effect are the database rows and the files the following sync
writes). The dialog listed one row per dirty project with the
project and its target file (two rows in step 2, r1 alone in step 4 —
r2's clean row absent), observed in the frame (the OCR read; the
bridge names no table-cell text), and the sync ran FROM the dialog's
"Run sync" button twice (the dialog closed, the run landed, the files
carried the new texts). The DB-021 cross-check held: hiding the
assignment-free filler (since T-541/D-479 the seeded, assignment-free
Hide probe) left the pill at its zero form. The DB-023
cross-check held: the settings' base-file change dirtied r2 alone
(the pill's singular form), the following sync wrote
`CLAUDE.md`, and the old `AGENTS.md` stayed with its pre-run bytes.
Live-dot pass (2026-12-04, D-490): the columns' marking is
machine-asserted in the same session — the per-column OCR read of the
header band is the marking's observation (the bridge names no cell
text and the dot itself is aria-hidden, while the column header's
a11y NAME is its tooltip sentence, identical for ok and dirty by the
catalog's shape, D-478; the machine oracles stay the pill's tree
wording and the DB rows — one DirtyState cache behind pill, dialog
and dots). Observed: both columns' bands read their clean stamps
after the prepare sync (the settled clean state — the run's post-run
read re-derives the set, so the live-clear direction itself is
D-478's shell pin's proof, not this frame's); the "unsynced changes"
marking on BOTH columns after the shared variant edit (the marking
followed the edit — the live fold); r1's column alone carrying it
after the solo assignment's edit (r2's band stayed at its stamp); at
the DB-023 moment r2's column showing the "target deleted" warning
instead of the dot (the read's deleted verdict outranks the live
dirty one while the new target file does not exist yet — D-478's
precedence), both bands back at their stamps after the filename sync
wrote `CLAUDE.md`. The walk also encodes lesson 8 (D-475): the a11y
focus STEP runs on the grid's own aria label BEFORE the first frame
read — in this world the frame right after the readiness preflight is
the toolbar-only one — and the band reads are their own paint
verification (the ATK grab_focus answer is False on this bridge; the
paint, not the focus, is the step's verified outcome). Still pending:
none — the column headers' LIVE
"unsynced changes" update after an edit landed with T-542/D-478 (the
dots join the sync store's live dirty set; the D-470 recorded
matrix-side follow-up is closed) and is now machine-asserted by this
scenario's per-column reads (D-490).

**Prepare.** Two projects, one instruction assigned to both; one sync
done — the pill is empty, the dialog's empty state is "Everything is
synced" (MAIN-026).

**Do.**

1. Edit the instruction's variant text; save; watch the panel — the
   recalc runs 150 ms after the committed change (DB-022), so watch,
   don't stopwatch.
2. Click the pill.
3. Sync from the dialog's "Run sync" button; then dirty ONE project
   only — assign a second instruction to project 1 alone and edit its
   variant — and read the pill again.
4. Open the pill's dialog and run the sync from it (the state from
   step 3).

**Pass when.**

- The pill showed "2 projects with unsynced changes" after step 1 and
  the singular form after step 3 — both MAIN-026 wordings (the
  catalog's `sync.counter` forms); the column headers show the
  "unsynced changes" state (MAIN-028).
- The dialog lists one row per dirty project with the project and its
  target file (scheme C shows `<STEM>.project.md`); the counter equals
  the number of dirty projects (S9's success line).
- The counter follows the DB-021 rule: an edit that cannot change a
  build — hiding an instruction with no assignments, for example —
  adds nothing to it.
- After the sync the pill reads "no projects with unsynced changes"
  with the badge at 0 (the pill stays — the zero form is MAIN-026's
  own wording, not a hidden pill).
- Optional cross-check: changing a project's scheme or file name in
  its settings dirties it too (DB-023), and the old file under the
  previous name is not deleted. (The save command behind the modal is
  registered — backend-verified by tests — the modal itself is spec
  §16 M1.)

### S10. Backup failure

Source: spec §8 S10; §7.5 OUT-006/019; §7.6 BKP-005/009/010; §9.4
phase 2; §15.2 T-F1; §10 `E_BACKUP_FAILED`.

Landed: the post-run summary opening is behind us (T-462/D-409 — the
panel's run entry `show()`s the window gated on the §9.4 phase-4
verdicts; an ABORTED run deliberately never opens it, the same
ruling). The detailed-error presentation itself landed with
T-204/D-363: the LIVE refusal (the panel's error region) renders the
full BKP-005 message through the error alert — what happened, Where
(project name — source file path), Why (code — OS error and type), a
visible Cause row with the composed line (the backups folder path and
the cause), What to do (the recommendation), and the "No project file
was changed" line (S10's success fact) — and the summary window (the
component landed with T-203/D-357) states the same no-write fact
beside the run-level `E_*` code chip and the §10 what-to-do hint. The
phase-2 abort semantics are landed backend and pinned by the run-level
T-F1 test in `sync_pipeline_tests.rs` over the injected copy seam,
T-127; the mechanics below are real-OS — an actually refused folder,
the production retrier, the log line. The cold-start READ (the
`sync_last_result` answer after a restart) is walked by the
two-launch form (T-551/D-495, the pass paragraph below); the summary
WINDOW's own no-write line has no cold-start opener in the real app —
the window opens only on a §9.4 phase-4 finish (the D-409 gate; an
aborted run never opens it), and the DEV gallery's screen stages a
run over the real backend rather than a clean cold open — that half
stays open on an opener (a follow-up for the owner).

Real-IPC pass (2026-12-04, D-475): the mechanics are observed in the
desktop app (the scripted session, `scripts/real-ipc/smoke-s10.sh`;
four sync runs — two preparing, one blocked, one recovering). T-F1's
shape held on a real refusal: `chmod a-w` on the second project's
backup subfolder (after two walked syncs left each project one copy,
each file differing from its copy so BKP-010's dedup could not blur
the run) aborted the third run mid-batch — the run row `aborted` with
`E_BACKUP_FAILED`, every project's row `not_started`, p1's swept copy
recorded `discarded` with its file deleted and p3's subfolder
unmoved, no `backup.created` entry for the run, the journal's
`sync.run_aborted` entry (error/error) naming the failing project with
the code, the source path and the OS code in its details, the file
log's `running a sync failed code="E_BACKUP_FAILED"` line, all three
target files' bytes and last-sync times unmoved, and no summary
window (the D-409 gate). The alert itself rendered the full BKP-005
set (observed in the frame — the OCR read; the machine rows above
carry the same envelope): the title, the Where row "p2 — <source>",
the Why row with the code and "OS error 13", the visible Cause row
naming the failed copy, the backups folder and the OS refusal, the
What-to-do recommendation, and the "No project file was changed" line.
After `chmod u+w` and a re-sync: all three `written`, exactly one new
copy per project in the BKP-001 name shape. Two-launch cold-start
pass (2026-12-04, D-495; the scripted session
`scripts/real-ipc/smoke-s10-coldstart.sh` over the launcher's
two-launch session): the first launch left the world the cold start
reads (the blocked-backup abort's rows), the launcher ended it by
its kill, and the COLD second launch answered exactly the aborted
attempt — the newest TERMINAL run row (the very row the
`sync_last_result` command serves: the `last_attempt` query's own
ordering, `WHERE status != 'running' ORDER BY started_at DESC, id
DESC`) is the `aborted`/`E_BACKUP_FAILED` row with its per-project
`not_started` rows unmoved and the sweep's zero-case holding (the
terminal row is never re-marked); the panel's cold facts rendered
(the stamp slot kept the prepare sync's success time — an abort
moves MAIN-027 never; the pill counted the three still-dirty
projects); the three files' bytes and stamps survived the restart
byte for byte; and the recovery re-sync over the restored rights
completed with the summary window at its finish and the files
finally carrying the edited text. Still pending (the window's own
line, not the read): the summary window's no-write line on a COLD
start has no opener in the real app (the D-409 gate; the Landed note
above names it) — the half needs an opener decision, not a second
launch (the second launch itself is staged and walked).
Filler-free re-run (2026-12-04, D-494): the scenario passed over its
T-541 filler-free world on the launcher's real exit 0 (the abort, the
alert's BKP-005 fields, the sweep and the re-sync green in sequence)
— the walk now opens with the lesson-8 focus step before its first
frame read (the T-554 local form, D-490's reading 4).

**Prepare.** Three scheme-A projects sharing one assigned instruction.
Sync once — it creates the target files, and phase 2 backs up existing
files only, so no backups exist yet. Edit the shared instruction's
variant text and sync again: each project now holds exactly one backup
copy under `<data dir>/backups/<project_id>__<slug>/`, and each file
on disk differs from its copy — BKP-010's dedup must not blur the run
below (a project whose file equals its last copy would dedup,
creating nothing for the abort sweep to delete). Then block ONLY the
second project's backup subfolder — Windows:
`icacls "<data dir>\backups\<id2>__<slug2>" /deny "${env:USERNAME}:(WD,AD)"`;
Unix: `chmod a-w "<data dir>/backups/<id2>__<slug2>"`. Projects 1 and
3 stay writable, so the failure lands mid-batch (T-F1's shape: the
second of three).

**Do.**

1. Edit the shared instruction's variant text — all three dirty.
2. Run sync.
3. Inspect the error, the three backup subfolders, the three target
   files' bytes, the per-project times, the file log.
4. Restore the rights (`icacls … /remove:d "${env:USERNAME}"` /
   `chmod u+w …`) and sync again.

**Pass when.**

- The run aborted with `E_BACKUP_FAILED` (§10). Project 2's error
  carries all the BKP-005 fields (T-204/D-363's alert, the panel's
  error region): the project name and the source file path on the
  Where row, the OS code or error type on the Why row, the backups
  folder path and the explanation of the cause on the visible Cause
  row, the recommendation on the What-to-do row (UI-011's four
  questions), and the explicit "No project file was changed" line
  (BKP-005's "no forced write"; S10's success line). On a COLD start
  the aborted row arrives through the `sync_last_result` read —
  walked 2026-12-04 by the two-launch form (D-495: the newest
  terminal row the command answers is the aborted one, the panel's
  cold facts render, the world carries); the summary window's SAME
  line (the code with the no-write fact beside it) has NO cold-start
  opener in the real app — the post-run opening is landed but gated
  (T-462/D-409): an aborted run never opens the window, and nothing
  else opens it either (the DEV gallery's screen stages a run, not a
  clean cold open) — that half needs an opener decision (a follow-up
  for the owner), not a second launch.
- Project 1's subfolder holds exactly what it held before the run: the
  copy this run created was deleted (the copies of the run are
  discarded and removed, §9.4 phase 2 step 2), and copies predating
  the run are never touched.
- Project 3 was never attempted — the copy loop stops at the first
  error; its subfolder and target file are unmoved (`not_started`,
  phase 2 step 2).
- No project file changed: all three target files keep their pre-run
  bytes (T-F1: none of the three is changed; S10's success line). No
  project shows `written` or `unchanged`, and no last-sync time moved
  (OUT-020/DB-024).
- The file log carries the failure: `<data dir>/logs/eunomiasync.<date>.log`
  has an `error` line with code `E_BACKUP_FAILED`, the project's
  params and the OS code/kind/message (§10: every error is written to
  the log with its code, project, path, and OS code).
- The journal carries the spec's S10 "cancel entry" (T-124/D-223):
  the Activity window shows this run's bracket — the
  `sync.run_started` entry (info, ok) and the `sync.run_aborted`
  entry (error, error) naming the failing project, its Details
  carrying the code `E_BACKUP_FAILED`, the failed copy's source path
  and the OS code. No `backup.created` entries for this run — the
  swept copies never committed a record (an entry claiming a created
  backup for a born-deleted copy would lie).
- After step 4: all three `written`, one new copy per project named
  `AGENTS.md.<UTC YYYYMMDDTHHMMSSmmmZ>.<hash8>.bak` (BKP-001).

**Restore.** The rights restore in step 4; nothing else persists.
