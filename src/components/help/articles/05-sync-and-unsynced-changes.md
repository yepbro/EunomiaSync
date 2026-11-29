# Sync and unsynced changes

Files change only on the explicit "Run sync" command, which covers all active projects. Every edit is saved to the database right away; nothing on disk changes until you run a sync. Edits made while a sync is running go into the next one.

#### What a sync run does

The run first builds the content for all active projects from what is saved at that moment, then checks each project without changing anything: the folder is available, the target file can be written, and in scheme B the markers are in place. Projects that fail a check are skipped with a reason, and the run continues.

If a project's build comes out empty while its file is not empty, the run pauses with a confirmation listing those projects. Nothing is written until you confirm; declining cancels the whole run.

Next, backups of the existing target files are created and verified. A backup error stops the run before anything is written: no file changes, the copies made in this run are discarded, and the error names the project and the paths. After the backups succeed, the projects are written one by one. Each write is atomic — a process killed mid-write never leaves a partly written file — and one failed project does not stop the others.

A project whose new content matches its file apart from the creation marker line is not rewritten and gets no backup: it is reported as "Unchanged" and counts as synced.

When the run finishes, a summary opens with the outcome badge — "success" (every project written or unchanged) or "partial" (some were skipped or failed) — and "Written", "Unchanged", "Skipped", "Failed" counter chips, each project with its path and reason; skip and error rows carry their `E_*` code and a short what-to-do hint. Per-project sync times update only for "Written" and "Unchanged" projects; skipped and failed projects keep their previous sync state, and after a partial run the panel shows "Last attempt: partial" — the overall time keeps naming the last fully successful run.

While a run is in progress, a second start is not possible: the "Run sync" button is disabled. Closing the window mid-run asks for confirmation — the app finishes the current write, then exits. If the app was killed during a run, the next start marks that run as interrupted: the files are intact, and each project's status reflects what was written before the crash.

#### Unsynced changes (the dirty flag)

A project has unsynced changes — is "dirty" — when its current build, assembled from your assignments, differs from what was last written to its file. Any edit that affects the build marks the project dirty: assigning or unassigning an instruction, editing variant or custom text, changing the project's scheme or file name. An edit to a hidden instruction with no assignments does not, and a project with no assignments that has never been synced is not counted.

The check runs about 150 ms after each saved change, at startup, and after every sync. The sync panel shows a counter pill of projects with unsynced changes; clicking it opens the "Unsynced changes" dialog with one row per dirty project and its target file, an "Everything is synced" empty state, and a "Run sync" button. A clean project — nothing unsynced and no external change — shows the time of its last sync in its column header instead.

To clear the flag, run the sync: projects that are written or left unchanged stop counting as unsynced. A project that was skipped or failed stays unsynced — fix the reason and run the sync again.

#### External changes are a different state

The app also watches the target files of your projects. If a file is changed outside the app, its column header shows "externally modified" — a state independent of the unsynced-changes flag, so a project can carry both at once. Watching is display-only: the app never merges anything, never shows a conflict dialog, and never writes a file because of a watch event. The next sync treats the file as usual — it makes a backup and overwrites it.

If a target file is deleted outside the app, the column header shows a "target deleted" hint. The next sync recreates the file in schemes A and C; scheme B skips the project with `E_MARKERS_INVALID` until the markers are back.
