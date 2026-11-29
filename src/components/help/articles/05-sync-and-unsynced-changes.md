# Sync and unsynced changes

Files change only on the explicit "Run sync" command, which covers all active projects (G5, OUT-011). Any edit is saved to the database right away; project files are not touched until the sync (MAIN-011).

- The summary groups every project as "Written", "Unchanged", "Skipped", or "Failed", with the path and reason (OUT-009, MAIN-031). An unchanged build (D-24) counts as synced and creates no backup.
