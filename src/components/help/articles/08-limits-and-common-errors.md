# Limits and common errors

- Variant text: Markdown, up to 262,144 characters; a line equal to a scheme B marker is rejected (`E_CONTENT_RESERVED`). CRLF is changed to LF on save (§6.9).

**Common sync errors** (§10):

- `E_MARKERS_INVALID` — scheme B markers are missing, repeated, or in the wrong order; paste the ready block with "Copy marker block".
- `E_FILE_LOCKED` — the target file is locked by another process; close the program and retry, the backup is kept.
