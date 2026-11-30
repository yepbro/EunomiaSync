# History and versions

The app keeps two kinds of history. The Activity window records what happens — every operation, sync run, backup, and error. Versions record what an instruction or a variant looked like at each change.

#### The Activity window

The "Activity" window opens from the toolbar. Its log records: projects added, changed, archived, and restored; settings changes; instructions and variants created, edited, hidden, and restored; assignment changes — a bulk operation such as "Assign to projects…" is one entry with the number of changes; heading operations; sync runs with their per-project results; backup creation; errors.

Every entry carries the time, the operation type, the object, and the result. Entries about file writes also carry the project and the file path.

The window filters by date, project, type, and result. The types are grouped into Projects, Library, Assignments, Sync, and Backups; the date presets are "All time", "Last 7 days", and "Today"; results are shown as ok / skipped / error chips. Entries are newest-first, and the filters survive closing and reopening the window.

The log is not endless: it keeps 10,000 entries or 180 days by default — both limits are editable in the "History and logs" section of the Settings window — and the cleanup runs at startup and once a day. Instruction texts and file contents never go into the log.

#### Versions of instructions and variants

A version is a snapshot taken when a library item really changes. An instruction's snapshot keeps its name and its state (active or hidden); a variant's snapshot keeps its name and text. The main-variant flag and the item's place in the library are not part of snapshots. Saving an item without changing anything adds no version.

The instruction editor has a "History" panel listing the versions of that instruction and its variants: the number, the time, the operation — create, update, hide, delete, restore, or revert — and the entity. A row expands to show the stored snapshot: an instruction version shows the name and the state as they were, a variant version shows the text.

When a variant has been deleted, its delete row carries a "Restore variant" command; confirming brings the deleted variant back. A delete row whose variant has been restored in the meantime shows a "Restored" mark.

Old versions are trimmed: up to 200 versions are kept per item by default — the limit is editable from 10 to 1000 in Settings — the oldest are removed first, and the latest version is never deleted.

Comparing versions with each other and rolling an item back to an older version are a later stage. Restoring a deleted variant — the command above — is available now.

#### Where syncs fit in

Sync runs are recorded in the same Activity log: each run with its per-project results, and file-write entries carrying the project and the path. The time of the last successful sync is stored per project and shown in the project's settings — and in a clean project's column header, as the "Sync and unsynced changes" article describes. Versions themselves track the library — instructions and variants, not project files.
