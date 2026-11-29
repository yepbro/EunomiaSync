# Projects and scanning

A project is a local folder that is the root of a Git repository — normally a folder with a `.git` directory. If `.git` is a file rather than a directory — the case for submodules and linked worktrees — a scan lists the folder under "Skipped" with that reason; such a repository can still be added by hand. Nested regular repositories are registered as separate projects. A folder with no `.git` at all is not supported: adding it by hand is rejected with the `E_NOT_A_REPO` error.

#### Adding projects by hand

The "Add project" button opens the system folder picker. If the picked folder lies inside a repository, the app offers the repository root. If the path is already registered, a message is shown; if the project is archived, the app offers to restore it.

When a project is added by hand, its path is converted to canonical form. A new project copies the defaults — its own write scheme, the target file (`AGENTS.md` or `CLAUDE.md`), and the extra files. Changing the defaults later does not change projects that already exist.

#### Scanning

"Scan folder" scans the chosen folder or drive. The scan walks up to the configured depth — 6 levels by default, configurable from 1 to 20 — and skips folders named `node_modules`, `vendor`, `.git`, `dist`, `build`, `target`, and `.venv` by default. Depth and exclusions live in the "Scanning" section of the Settings window; the exclusions are edited as chips, and a change applies immediately, without a restart. Symlinks are not followed during a scan, and nested repositories are found as separate projects.

While the scan runs, the window shows the number of folders checked, the repositories found, and the current path, plus the active scan configuration (depth and exclusions) and an indeterminate progress bar. The scan runs in the background — the app stays responsive — and a "Cancel" button stops it. Closing the scan window means cancel; a canceled scan adds no projects.

The result has three groups: "New" (with checkboxes, checked by default), "Already added", and "Skipped". "Add selected" adds the checked repositories in one transaction and is enabled once at least one row is checked. "Scan again" starts a fresh pass. Scanning the same folder again creates no duplicates.

#### Skipped folders

Every skipped row names its reason: excluded, submodule or worktree, no access, non-UTF-8 path, archived, or in exclusions. Each row also carries a short hint on how to fix it — for example, "os error 13 — permission denied; fix the rights and rescan". A folder that cannot be read does not stop the scan: the error goes to "Skipped" with the OS error code, and the scan continues with the rest.

#### Folder access on macOS

On macOS, scanning may require folder-access permissions: the system shows permission prompts when the scan reaches folders on the Desktop, in Documents, or on an external volume. The scan needs read access to look for repositories in those folders.

If you deny the prompt, the scan cannot read folders in that location. The scan does not stop: the unreadable folders are listed under "Skipped" with the reason "no access", the OS error code, and the hint to fix the rights and rescan. Grant access when the prompt appears, then run the scan again — the new pass covers the folders the previous one had to skip.
