# Backups

Before any file is written, backups of the existing target files are created and checked for all projects of the run; an error in even one backup cancels writing everywhere (OUT-006, BKP-005).

- Up to `backup.retention` copies (10 by default, range 1–200) are kept per "project and file" pair; the oldest extras are removed after the run (BKP-003).
