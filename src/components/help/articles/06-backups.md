# Backups

Before the app replaces a project's file, it makes a full copy of the existing file and keeps that copy in the app's data directory. Every replacement is preceded by its backup — the app never overwrites an existing target file without creating a backup first. A missing target file is simply created; there is nothing to copy yet. A copy counts as created only after a check: its size and SHA-256 must match the source file.

#### Where the copies live

Copies live under `backups/` in the data directory, one folder per project. The folder name carries the project's id and its cleaned name (up to 40 characters). The copy's file name carries the target file's name, the copy's UTC creation time to the millisecond (`YYYYMMDDTHHMMSSmmmZ`), and a short hash of the copied content — the name alone tells you the project, the file, and the moment.

The data directory path depends on the operating system:

- Windows: `%LOCALAPPDATA%\pro.yepbro.eunomiasync`
- macOS: `~/Library/Application Support/pro.yepbro.eunomiasync`
- Linux: `$XDG_DATA_HOME/pro.yepbro.eunomiasync` (by default `~/.local/share/pro.yepbro.eunomiasync`)

#### How many copies are kept

A fixed number of copies is kept for each project-and-file pair — 10 by default, configurable from 1 to 200 in the "Backups" section of the Settings window. Zero is not allowed: the app never writes a file without a backup. When the limit is exceeded, the oldest extra copies are deleted after the sync run finishes — and only after the new copies have passed their check.

If the file's content has not changed since the last copy — the hash is the same — no new copy is created, and the copy list points to the existing one.

#### When a backup fails

A backup error stops the run before anything is written, in every project: no file is touched. The message names the project, the source file's path, the backups folder's path, the OS error code or the error type, an explanation of the cause, and a recommendation. The copies created in that run are discarded. Fix the cause and run the sync again — nothing has been written, so repeating the run is safe. The codes for this are `E_BACKUP_FAILED` and, when a disk ran out of space, `E_DISK_FULL`.

#### The Backups tab

A project's settings window has a "Backups" tab listing the copies of this project's target file: the date, the file name, the size, and the sync run that produced the copy — newest first (a copy not tied to a recorded run shows a dash). When the project's backup history is longer than one page, a notice tells how many copies the tab is showing.

#### Save a copy to a chosen location

Every row ends with a "Save to a chosen location" action; its tooltip names the file and the backup date. Activating it opens a system save dialog with a suggested name that carries the file's stem and the copy's creation stamp, of the form `AGENTS.backup-<stamp>.md`. The app writes the copy to the chosen path and verifies it against the stored size and hash; a failed write or a mismatch is refused with `E_VERIFY_FAILED` or `E_WRITE_FAILED`.

This is a plain, verified copy: nothing inside the app changes — no project status, no new backup record, no sync state. A row whose copy is no longer on disk cannot be saved: the record keeps its status (pruned, missing, or discarded) and the refusal names it. Pick another copy.

#### Restoring a file from a copy — by hand

The app itself never puts a project file back from a backup. Restoring inside the app — pick a copy, view the diff with the current file, confirm — is a later stage. When a write failed and a file needs its previous content back, restore it by hand from the backups folder:

1. Open the app's data directory (the paths above) and enter the `backups` folder.
2. Find the project's folder — its name carries the project's id and cleaned name.
3. Pick the copy: the file name carries the target file's name and the UTC creation time.
4. Copy the `.bak` file over the project's target file and give it the target file's exact name.

A restore by hand changes nothing in the app's records. Until the next sync, the project's column header may show "externally modified"; on the next sync the file is treated as usual: if its content differs from what the app would write, a backup of the restored content is made first and the file is replaced; if it matches what the app would write (apart from the creation marker line), the file is not overwritten and is reported as "Unchanged" — nothing is replaced, so no backup is made. The "Sync and unsynced changes" article describes both states.

#### The database has its own copies

Alongside the file copies, the app keeps automatic daily copies of its database in `db-backups/` in the same data directory. They are used when the database itself is damaged — the "Limits and common errors" article describes that recovery.
