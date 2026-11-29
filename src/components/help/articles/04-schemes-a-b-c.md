# Schemes A/B/C

Every project carries its own write scheme and target file name (`AGENTS.md` or `CLAUDE.md`), chosen in the project's settings; a new project copies them from the defaults, and changing the defaults never affects existing projects. The scheme decides what the app does with the target file on a sync — and what happens to your own content in it.

#### Scheme A — full overwrite

The target file is replaced entirely by the built content: anything you added to the file by hand disappears after a sync, and a copy of the previous file stays in the backups. A missing file is created.

The build can optionally start or end with a line pointing at an extra file: `<STEM>.local.md` and `<STEM>.project.md`, each with an "Include" flag and a "Start" or "End" position. The inserted line reads `If <file> exists in the repository root, read it before starting work and follow its instructions.` When both lines go into the same position, the `.project.md` line comes first and the `.local.md` line last — local rules are read last and take priority. The app never creates, reads, or changes the extra files themselves; it only adds the pointer lines. The settings show a hint that `.local.md` is usually not added to Git; the app does not edit `.gitignore` for you.

#### Scheme B — marked area

The app writes only between a pair of markers in your file: `<!-- EUNOMIASYNC:BEGIN -->` and `<!-- EUNOMIASYNC:END -->`, exactly one pair, each marker on its own line (spaces at the ends of the line are allowed). The file itself must exist — the app does not create it and does not insert the markers itself. To add them, open the project's settings and use "Copy marker block": it copies a ready block for you to paste into the file by hand.

Everything outside the markers is kept byte for byte — your own text, the file's BOM, and its line breaks are untouched. Inside the markers, the built content is inserted with the creation marker at the end of the block, and the block's line breaks follow the ones most used in the file.

A file with no markers, several pairs, a reversed order, or one marker missing is skipped: the project gets the `skipped` status with `E_MARKERS_INVALID`, nothing is written, and the other projects of the run continue.

#### Scheme C — separate file

The built content goes to `<STEM>.project.md` in the project root and fully replaces that file; a missing file is created. The main file — `AGENTS.md` or `CLAUDE.md` — is never opened or changed by the app.

So that agents can find the derived file, the project's settings show a ready snippet with a "Copy" button, for example: `If AGENTS.project.md exists in the repository root, read it before starting work and follow its instructions.` The file name in it follows the base name you picked for the project. You paste that line into the main file yourself — by hand.

#### The same rules under every scheme

The content the app writes ends with a `<!-- Created by EunomiaSync … -->` creation marker carrying the local time and time zone. If the new content matches the file on disk apart from the marker line, the file is not rewritten and not backed up: the project is reported as "Unchanged" and counts as synced. Changing a project's scheme or file name does not delete the file written under the previous choice.
