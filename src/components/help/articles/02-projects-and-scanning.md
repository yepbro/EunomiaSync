# Projects and scanning

A project is a local folder that is the root of a Git repository. A folder without `.git` is rejected with `E_NOT_A_REPO`; picking a subfolder offers the repository root (PRJ-001…004, D-08).

- **Scan** walks the chosen folder up to `scan.max_depth` (6 by default, range 1–20, D-04) and skips `node_modules`, `vendor`, `.git`, `dist`, `build`, `target`, `.venv` by default — the list is editable in Settings (D-05).
