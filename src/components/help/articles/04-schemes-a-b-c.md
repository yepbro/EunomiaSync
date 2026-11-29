# Schemes A/B/C

Every project picks a write scheme and a target file (`AGENTS.md` or `CLAUDE.md`) in its settings; a new project copies the defaults (PRJ-012, DEF-005).

#### Scheme A — full overwrite

The target file is replaced entirely. Optional `<STEM>.local.md` and `<STEM>.project.md` reading lines can be included at the start or the end; local rules are read last and take priority (D-21).

#### Scheme B — marked area

The file must exist and contain exactly one pair of `<!-- EUNOMIASYNC:BEGIN -->` / `<!-- EUNOMIASYNC:END -->` markers, each on its own line (D-19). The app never creates them — use "Copy marker block" and paste the block by hand. Missing, repeated, or reversed markers give the `skipped` status with `E_MARKERS_INVALID`, and content outside the markers is kept byte for byte, including the BOM and line breaks.

#### Scheme C — separate file

The build goes to `<STEM>.project.md` in the project root, fully overwritten; the main file is never opened, and a ready snippet for it is shown in the project settings (D-20).

Each written file ends with a `<!-- Created by EunomiaSync … -->` creation marker (D-23); content identical to the file on disk is not rewritten (D-24).
