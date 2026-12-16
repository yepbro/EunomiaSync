# Architecture

EunomiaSync keeps `AGENTS.md` files consistent across many projects. This
document describes how the codebase is laid out and how the pieces talk to
each other.

## Overview

- **Backend:** Rust, organized as a Cargo workspace.
- **Desktop shell:** Tauri 2 (`src-tauri`).
- **Frontend:** Vue 3 + TypeScript, built with Vite, styled with Tailwind CSS
  v4, state managed with Pinia.
- **Storage:** SQLite via `rusqlite` with embedded SQL migrations.
- **Typed IPC:** `tauri-specta` generates TypeScript bindings from Rust
  commands; the generated `src/bindings.ts` is committed.

## Workspace layout

```text
crates/
  eunomia-core/                # Core library, no Tauri/SQLite/fs dependency
    src/assembly_b.rs          #   Scheme-B assembly: block spliced into the user's markers (ALG-031) (working)
    src/assignment.rs          #   The project ↔ instruction ↔ variant link (working)
    src/backup_name.rs         #   Backup path grammar: pure string half of §7.6/§5.5 (working)
    src/block_markers.rs       #   Scheme-B marker parser: exactly one D-19 pair (working)
    src/body.rs                #   ALG-020…022 project body assembly (working)
    src/color_pick.rs          #   New-project palette color: least-used, hash tie-break (D-29) (working)
    src/compare.rs             #   ALG-033 compare: file vs build, the unchanged verdict (working)
    src/content_build.rs       #   Chunked multi-project content pass over one snapshot (working)
    src/creation_marker.rs     #   Creation-marker line format (ALG-032, D-061) (working)
    src/digest.rs              #   Plain SHA-256 byte-stream digest (Sha256Hex): fs's file hasher, D-017 seam (working)
    src/dirty.rs               #   DB-021 dirty predicate: build hash vs stored (working)
    src/extra_files.rs         #   Scheme-A extra-file reading lines (D-01/D-21) (working)
    src/gaps.rs                #   LIB-032 heading-level skips, facts for the UI warning (working)
    src/hash.rs                #   DB-020 build hash (SHA-256, D-064) (working)
    src/heading_range.rs       #   ALG-060 branch range of a heading, as index range (working)
    src/levels.rs              #   ALG-062 level ops: point change, branch shift ±1 (working)
    src/library.rs             #   Library items: instructions, headings, variants (working)
    src/library_validators.rs  #   §6.9 library field validators: names, variant text (working)
    src/marker_clock.rs        #   Once-per-run marker clock: instant + zone capture (D-104); the backup stamp's UTC decomposition (D-542) (working)
    src/normalize.rs           #   ALG-002 variant text normalization (working)
    src/project.rs             #   Project write vocabulary: scheme, base name, target file name, extra files, palette color (working)
    src/project_validators.rs  #   §6.9 project field validators + DB-042 default label (working)
    src/reorder.rs             #   ALG-061 move: cut, insert, renumber positions from 1 (working)
    src/snapshot.rs            #   Immutable build snapshot, ALG-001 (working)
    src/target_file.rs         #   ALG-030 managed text seam + whole-file content for A/C (working)
    src/version_snapshot.rs    #   ALG-070 version snapshots of instructions/variants + SHA-256 (working)
  eunomia-fs/                  # File-system layer (scan/preflight/backup/atomic/watcher), no Tauri dependency
    src/atomic.rs              #   Atomic writes with retries (working)
    src/backup.rs              #   Backup copies before writes (working)
    src/fault_injection.rs     #   Spec 15.1 failure points (test builds, fault-injection feature)
                               #   sibling non-default `fixtures` feature (D-588): fixture modules stay out of production builds — dev-dependency-only enablement, strings-oracle proven
    src/free_space.rs          #   §9.4 preflight: free space on the data volume (working)
    src/paths/                 #   Path normalization and validation: one concern per submodule (T-620/D-608 split; working)
    src/paths/availability.rs  #   Project-folder availability check (spec 6.9 project-path row, 9.4 preflight step 1; working)
    src/paths/git_root.rs      #   Git repository root walk-up from a chosen subfolder (PRJ-003, D-08; working)
    src/paths/identity.rs      #   Strict path_text / repo_identity pair + path_key canonicalization (DB-030/DB-031; working)
    src/paths/target.rs        #   Sync target-path resolution + symlink checks (9.4 preflight step 2, 9.5 step 1, T-F6; working)
    src/paths/target_tests.rs  #   The target concern's tests: T-F6 CLAUDE.md symlink pin + ELOOP fixture (working)
    src/perms.rs               #   SEC-007 owner-only mode enforcement (working)
    src/scan.rs                #   Repository tree scanning (working)
    src/scan_classify.rs       #   ALG-053 classification: path_key, New/Known/Archived/Excluded (working)
    src/temp_files.rs          #   Staging temp-file names + stale-file sweep (working)
    src/temp_repos.rs          #   Temp .git repo roots for benchmark fixtures (fixture tooling)
    src/watcher.rs             #   Target-file watching (spec 5.7)    (working)
    src/write_access.rs        #   §9.4 preflight: write-rights probe (tmp create, read-only) (working)
  eunomia-store/               # Database layer (SQLite), no Tauri dependency
    src/action_log.rs          #   Journal repository: LOG-001…005 + LOG-006 cleanup (working)
    src/backup_records.rs      #   Per-run backup records, the BKP-010 dedup lookup, the BKP-004 listing, the BKP-012 id-addressed read (working)
    src/backup_retention.rs    #   BKP-003 retention: newest N copies per pair (working)
    src/build_snapshot.rs      #   ALG-001 snapshot read: one read transaction (SYS-005) (working)
    src/data_sets.rs           #   Deterministic benchmark data sets M and L (working)
    src/invariants.rs          #   Read-only §6.3 invariant sweeps for db_verify (DB-010…016, T-698) (working)
    src/library.rs             #   Library repository: items, variants, assignments (working)
    src/library_versions.rs    #   Revisions bookkeeping: ALG-070…072 + prune + history reads (working)
    src/projects.rs            #   Projects + exclusions repository (working)
    src/settings.rs            #   Typed settings repository, §6.5 keys (working)
    src/storage.rs             #   SQLite storage + migrations   (working)
    src/sync_runs.rs           #   sync_runs / sync_run_projects repositories (working)
    src/values.rs              #   UUIDv7 ids, ISO-8601 UTC times (working)
    migrations/                #   Embedded SQL migration files
benches/
  eunomia-load/           # §12.2 load benchmarks (criterion; local tool — ci.yml runs its tests, perf.yml runs the benches on manual dispatch, D-527)
    src/lib.rs            #   Fixtures (TempRepos + data_sets) + the reads + the parallel bench substrate + the assignment toggle + the composed §9.4 sync pass + the scan tree
    benches/              #   project_build, dirty_recalc, assignment_toggle, sync_pipeline, scan_walk (the five §12.2 budget rows)
scripts/
  measure-startup.sh      # §12.2 startup + RSS rows on set L — the repeatable measurement harness (T-140; local tool: CI runs its Linux test, never the script)
src-tauri/
  src/availability.rs      # Availability service: re-probes + state://project-availability (working)
  src/assignments.rs       # assignment_set / assignments_bulk / assignment_set_custom (working)
  src/backup_orphans.rs    # Orphaned .bak report at Db::open (read-only, T-332) (working)
  src/backups.rs           # backups_list: the Backups tab read (BKP-004, T-125); backup_save: the export (BKP-012, T-353) (working)
  src/commands.rs          # The thin IPC command layer: the §7.10 wrappers + command-local bodies and DTOs (T-593 split) (working)
  src/app_support.rs       # Command support layer: state accessors, E_VALIDATION builders + clamps, journal_and_record, projects mapper (T-593) (working)
  src/journal.rs           # The journal's entry-shape writers: info_user_ok, the project row, the sync abort row (T-638) (working)
  src/fs_write.rs          # The §10 write-code table (T-593); the T-617 write aliases are gone, callers spell eunomia_fs::atomic directly (T-670) (working)
  src/config.rs            # config.toml load-or-create; broken file falls back to defaults (working)
  src/data_dirs.rs         # Data-directory layout + SEC-007 Unix modes (working)
  src/db.rs                # DB state + one-transaction executor   (working)
  src/db_verify.rs         # DB invariant report shell + db_verify: §6.3 typed report, DB-017 journal (working)
  src/dirty_recalc.rs      # Background dirty recalc, state://dirty events (working)
  src/errors.rs            # AppError + MVP error-code registry  (working)
  src/store_errors.rs      # Store-to-wire seam: one mapper per store enum over a command family (working)
  src/file_watch/          # Target-file watch service, state://file-changed (working)
  src/logging.rs           # File log: daily + 10 MB rotation, 5-file cap (working)
  src/log_writer.rs        # File log rotation writer: UTC-day + 10 MB size parts, 5-file cap (T-255; T-626/D-617 split) (working)
  src/journal_mirror.rs    # The action_log journal's file-log mirror: MirrorBuffer + action_logged (T-324/D-228; T-626/D-617 split) (working)
  src/markdown.rs          # Markdown preview renderer (pulldown-cmark; preview only) (working)
  src/project_archive.rs   # project_archive command: §6.4 row transition + PRJ-017 exclusion (working)
  src/project_build_preview.rs # project_build_preview command: MAIN-033's read — the next sync's managed text, marker excluded (working)
  src/project_relink.rs    # project_relink command: D-09 Locate path transition + project.changed journal + mutation-seam watch refresh (working)
  src/project_restore.rs   # project_restore command: §6.4 row transition back + reason-agnostic exclusion removal + mutation-seam watch refresh (working)
  src/project_target_path.rs # project_target_path command: T-407's light read — the target path alone, one row lookup, no text built (working)
  src/project_update.rs    # project_update command: PRJ-008/PRJ-012 patch + project.changed journal + mutation-seam watch refresh (working)
  src/recovery.rs          # Recovery-screen file mechanics       (working)
  src/sidecar.rs           # SQLite sibling-file spellings shared by recovery and retention (T-638) (working)
  src/revisions.rs         # revisions_list / revision_get: History reads (working)
  src/retention.rs         # LOG-006 retention task: journal/runs prune daily + the T-253 protective-copy age rule (working)
  src/project_register.rs # The new-project rules both add flows share: §6.9/DB-042/D-29 derivations, register_project (T-593) (working)
  src/library_tree.rs     # The library tree read: library_get DTOs, the one-transaction read, the tree assembly (T-593) (working)
  src/instructions.rs     # The instruction lifecycle bodies + helpers; the thin commands stay in commands.rs (T-593) (working)
  src/scan.rs              # scan_start/scan_cancel/scan_commit commands, scan://progress (working)
  src/throttle.rs          # The SYS-003 coalescing throttle both progress events share (T-638) (working)
  src/session_paths.rs     # SEC-003 session allowlist + UI path check (working)
  src/session_state.rs     # The one session-state access home: missing-state + mutex-poison policies, the cancel-slot core (T-633/D-628; T-638/D-633) (working)
  src/single_instance.rs   # Single-instance handoff: restore + focus (SYS-006) (working)
  src/updater.rs           # The updater's app half: update_check / update_install / update_cancel + the startup check (working)
  src/sync/                # The sync pipeline folder (T-593/D-565): one module per seam (working)
  src/sync/state.rs        # Cancel token/slot/lease, the write-in-flight gate, begin_sync — moved from commands.rs (T-593) (working)
  src/sync/progress.rs     # The rate-bounded sync://progress reporter + wire DTOs — moved from commands.rs (T-593) (working)
  src/sync/run.rs          # The sync_run_with driver, stop/abort journaling, summary, SyncRunSeams — moved from commands.rs (T-593) (working)
  src/sync/cancel.rs       # sync_cancel command: the slot's token latch + three-state answer (working)
  src/sync/close.rs        # §9.4 close-during-sync: the three termination roads (window close, system exit, macOS Quit menu), sync://close-confirmation, sync_confirm_exit (working)
  src/sync/reads.rs        # sync_status / sync_last_result commands: the panel's two reads (working)
  src/sync/phase0.rs       # Sync phase 0: flag, run record, built content, the run-start journal (working)
  src/sync/phase1.rs       # Sync phase 1 preflight: ready/unchanged/skipped, the free-space abort + its journal entry (working)
  src/sync/phase2.rs       # Sync phase 2: §7.6 backups + records + the creation and cancel journal entries (working)
  src/sync/phase3.rs       # Sync phase 3: the §9.5 atomic writes (working)
  src/sync/phase4.rs       # Sync phase 4 finish: stamps, retention, verdict, the §7.7 journal with §10's field list (working)
  src/sync/running.rs      # The global sync_running flag (SYS-004) (working)
  src/variants.rs          # variant_* commands: the Library save surface and its by-id read (working)
  src/headings.rs          # heading lifecycle + items_move: Library structure (working)
  src/main.rs              # Binary entry point: calls eunomia_sync_lib::run() (working)
  src/lib.rs               # App builder, specta registration   (working)
src/                      # Frontend
  bindings.ts              # GENERATED by tauri-specta, committed
  ipc/                     # Typed IPC facade: only bindings importer, mock/real backend (D-003) (working)
  main.ts                  # Frontend entry: createApp + Pinia + i18n (working)
  i18n/                    # vue-i18n setup + the no-raw-ui-text lint rule (working)
  locales/                 # Message catalogs (UI-020): en.json (base) + en/<feature>.json per
                           # feature, merged into one catalog at load — TEMPORARY per-feature
                           # split, ends with the skeleton phase (D-207) (working)
  date/                    # Date/time formatting helpers (UI-020) (working)
  assets/                  # Tailwind theme tokens; main.css centralizes every stylesheet
                           # import in one explicit cascade order (D-221) (working)
  styles/                  # Shared CSS primitives only (base, buttons, form, modal, motion);
                           # family stylesheets live next to their components (D-221) (working)
  components/              # UI components, one folder per family (working)
    about/ activity/ help/ library/ matrix/ projects/ recovery/ settings/ shell/ startup/ sync/ ui/
                           # twelve family folders, 63 components (T-220 startup,
                           # T-210 Diagnostics, T-221 fresh-DB, T-182 hide dialog;
                           # every dialog wraps
                           # ui/BaseModal.vue — contract: the owner's Dialog<Payload, Result>
                           # object via the required `dialog` prop, the close event carries
                           # the form's result, beforeClose guards Esc (T-149)
    AppErrorAlert.vue, app-error-actions.ts
                           # UI-011 error alert + its action-key table (the only
                           # component files outside a family folder)
  dev/                     # DEV-ONLY (import.meta.env.DEV; proven absent from dist/ by the
                           # build grep, D-211 rule 3): seed/ (demo data + its types),
                           # screens.ts (the screen registry), DevGallery.vue + showcases/.
                           # Components take props; no shell/production file imports seed
                           # VALUES — only the gallery/showcases (behind the DEV guard) and
                           # the specs' fixtures do, since T-511 (App.vue's own seed import
                           # left with the column feed)
  App.vue                  # Root view: the §10 startup-refusal screens replace the shell while the
                           # startup probe answers one of the three recorded envelopes — the
                           # no-database recovery screen (T-219) or the too-new/migration message
                           # screens (T-220); otherwise root warning, the §5.5 fresh-database
                           # notice (T-221), toolbar + matrix frame + sync panel (working)
  stores/                  # Pinia stores: library, matrix, projects, settings, sync (working)
```

`eunomia-core` is deliberately independent of Tauri so that its pure
logic can be tested without a UI layer (see DECISIONS.md D-006;
D-017's allow-list keeps I/O out of core — the markdown renderer, the
sync engine and the watch service live in the shell); it is also free of
database dependencies, so the
"core = pure logic, no I/O" rule holds at the dependency level. The
domain vocabulary now lives here (T-033, DECISIONS.md D-042): the
project write settings (scheme A/B/C, base name, extra files), the
library model (instructions, headings, variants), assignments, and the
immutable `BuildSnapshot` of spec ALG-001 — assembled by the store
layer in one read transaction, validated by core's
`BuildSnapshot::new`, and handed to the build as a plain value
(ordering carried by collection order; every assignment resolves inside
the value, so the builder is a total function). Variant texts ride the
snapshot raw and are normalized per ALG-002 before reaching a file
(`normalize::variant_text`, a pure function — CR/CRLF become LF, the
BOM and the block's leading empty lines and trailing whitespace are
dropped, everything inside the text is untouched; spec D-22, recorded
in DECISIONS.md D-044). The project body assembly of spec §9.2 lives in
`body::build_body` (ALG-020…023): a pure function over the snapshot and
a project id that walks the library order once, keeps the headings whose
section holds an assigned active instruction (a hidden instruction keeps
no heading, DB-013; an empty variant keeps it, D-13), resolves each
included assignment's effective text — the normalized variant text, the
normalized custom text (MAIN-007), or MAIN-034's ALG-023 composition
(the non-empty halves of the normalized base-variant text and supplement
joined by one blank line, the base read at build time) — and joins the
blocks with exactly one empty
line — the same body for schemes A, B and C, with no trailing line
break. SQLite storage lives in `eunomia-store` (see
DECISIONS.md D-010), which is free of Tauri dependencies for the same
reason. File-system work on the project-target side — repository
scan, path normalization and validation, backup copies, atomic
writes — lives in `eunomia-fs` (see DECISIONS.md D-019, and the
Layering contract section below for the full split of whose files
each layer may touch): the D-019 module plan is implemented today, from
scan and the §9.4 preflight seams to backup, atomic write and watcher,
with the spec-15.1 fault-injection seams feature-gated for tests.
`src-tauri` is the app shell: commands, managed state, specta wiring,
and the services that drive them (sync pipeline, watch, availability,
dirty recalc, retention).

## Layering contract

The crate graph has one contract, stated in this section. The member
roots point here — the fs crate's and the bench's docs since D-536,
the store's and core's since their D-536-recorded follow-up glosses
were rewritten true (T-608) — and this section, not they, is the
contract. `crate_layer_boundaries_hold`
(`src-tauri/src/layering_tests.rs`, the `config_tests.rs` pin family)
machine-checks both halves — the member manifests' tracked dependency
sets (parsed as TOML, every `dependencies`-keyed table included, a
`package = "…"` rename resolved to the real crate name) and the
library sources (comments stripped) for references no manifest edge
sanctions. Five members, five edge sets over the tracked vocabulary
(the five member names, `rusqlite`, `rusqlite_migration`, `tauri`),
each asserted exactly — an extra tracked edge and a dropped one are
both a red pin:

- **`eunomia-core` → ∅** — no workspace sibling, no Tauri, no SQLite:
  pure logic, the dependency allow-list of D-017. Its canonical serde
  forms carry `specta::Type` derives behind the non-default `specta`
  feature (D-655): the shell enables that feature on its `eunomia-core`
  edge so the wire DTOs consume core types as the source of the typed
  TS bindings (`ProjectDto`, `AssignmentRecord`, `HeadingLevel`,
  `InstructionState`, …); store/fs/bench stay feature-free and a core
  build without the feature is unchanged.
- **`eunomia-fs` → `eunomia-core`** — the file-system vocabulary of the
  project-target side.
- **`eunomia-store` → `eunomia-core` + `eunomia-fs`**, plus its own
  SQLite stack (`rusqlite`, `rusqlite_migration`) — the schema and the
  repositories. The project write-settings vocabulary is
  re-exported from core under the store's historical names (D-543) —
  `Scheme`, `BaseName`, `ExtraFile` verbatim, core's
  `ExtraFilePosition` as the store's `Position` — so the store holds
  no twin enums and every vocabulary literal has one owner.
- **`eunomia-sync` (`src-tauri`) → core + fs + store**, plus `tauri`
  and the **direct `rusqlite` edge** of the `Db` executor (D-037: the
  shell owns the one connection and the transaction it hands to every
  operation; the store stays the single declaration point for the
  SQLite build shape).
- **`eunomia-load` (bench) → core + fs + store**, plus `rusqlite` for
  the fixture's standalone connection (D-109) — a local tool that no
  production crate depends on.

Two finer rules complete the graph:

- **Store → fs is allowed for the storage artifacts' file primitives;
  the reverse is forbidden.** File-system work splits by _whose files
  they are_: `eunomia-fs` owns the project-target side — repository
  scanning, path normalization and validation, target-file backup
  copies, atomic writes, watching. The store's backup copies (the
  `VACUUM INTO` staging and their no-clobber publication, §9.5) draw
  from the fs crate's staging/publish primitives, and the copies'
  removals (the debris sweep, the daily removal, the retention
  prunes) ride the fs crate's §9.5 transient-hold ladder
  (`atomic::retry_transient_holds`, T-596/D-562) — the store→fs edge
  the owner's T-610 ruling (2026-12-11) opened for exactly that
  ("file primitives of storage artifacts", recorded as D-557 and
  machine-checked as a REQUIRED edge by the pin below). The store's
  remaining own-artifact I/O stays in the store on purpose — the
  database file itself through `open_db`, the retention deletes under
  `backups/` through `backup_retention.rs` — a recorded exception,
  not an oversight: D-048 (the layer that creates the artifact
  enforces its mode), D-122 (retention as a store service:
  delete-first marking, best-effort deletes reported, not raised) and
  D-129 (the protective-copy age rule) all place that I/O in the store
  deliberately. fs→store stays forbidden in both halves of the pin
  (the manifest edge and the source needle). The shell likewise
  touches the file system directly for its own files — `config.toml`,
  the log tree, the data-directory layout, the recovery copies — and
  for the target reads its services own (the watch pass, phase 1's
  existing-file read, the backups export), routing through
  `eunomia-fs` only for the shared §9.5 primitives of its own writes
  (the config first-run write and the recovery restore's stage and
  publish, D-557), the sync pipeline's discarded-copy sweep (the same
  transient-hold ladder, T-596/D-562), and the SEC-007 mode step of
  the data-directory layout and the recovery paths
  (`perms::set_owner_only`, DECISIONS.md D-540).
- **SQL lives in the store.** All schema and statement text — the
  embedded migrations, every repository and the §6.3 invariant sweeps
  (`invariants.rs`, T-698) — is `eunomia-store`'s; the only other
  `rusqlite` edges are the shell's executor and the bench's fixture
  connection (the edge list above), and the shell's one sanctioned SQL
  exception is the `PRAGMA` reads of the startup gates and the
  executor (`db.rs` — `user_version`, `quick_check`, D-037), pinned
  shell-wide: `layering_tests.rs` scans the whole production text of
  `src-tauri/src` for the eight SQL statement verbs and allow-lists
  those `db.rs` sites explicitly (T-746, D-643). A second
  raw-SQL module in the shell, or a first SQL statement in a library
  crate, is a DECISIONS.md decision before it is code.

The pin's honest boundaries are its own module docs' (the
workspace-root manifest is not parsed — a sixth member joins the
contract only by a conscious edit to the pin itself; the `tauri`
needle matches exact manifest keys, so the `tauri-plugin-*` family
stays with the plugin pin). What the pin does not and cannot hold: the store's file I/O and
the shell's are rules of _which files_, not of call counts — the
counts move with every task; the modules named above are the stable
shape.

## IPC contract

Rust commands are registered through `tauri-specta`. The closed
vocabularies on the wire are the core canonical types (D-655):
`eunomia-core`'s `Scheme`, `BaseName`, `Color`, `ExtraFile`,
`ExtraFilePosition`, `ProjectWriteSettings`, `HeadingLevel`,
`InstructionState`, `LibraryItem`, `Assignment` and `AssignmentTarget`
(plus the id newtypes and payload structs they carry: `ProjectId`,
`ItemId`, `VariantId`, `Heading`, `Instruction`, `Variant`; more as the
vocabulary grows) implement `specta::Type` under core's
non-default `specta` feature — the shell enables it and embeds the
types directly in its wire DTOs, so `src/bindings.ts` derives them from
the single core definition instead of a shell mirror. Input patch
fields keep their raw-string validation boundary where a typed refusal
naming the field is the contract (D-204).

1. A command in a `src-tauri/src` module (`src-tauri/src/commands.rs`,
   added back by the recovery task after D-037's removal of the
   template demo) is annotated with `#[tauri::command]` and
   `#[specta::specta]`. Commands that take an `AppHandle` are generic
   over `R: Runtime` — the documented tauri-specta shape — and the
   registration pins the concrete runtime (`::<tauri::Wry>`).
2. The command is added to `collect_commands![...]` in
   `src-tauri/src/lib.rs`.
   The registered set is the §7.10 names that are implemented so far —
   exactly what `collect_commands!` registers and what the `mode.spec`
   surface list pins (`src/ipc/mode.spec.ts`). The count is deliberately
   not restated by hand: the chain is machine-checked end to end — the
   regeneration test (`export_bindings_are_up_to_date`,
   `src-tauri/src/lib.rs`) keeps `src/bindings.ts` in sync with the
   registration, the mock twin's typecheck (D-108) keeps every bindings
   name mocked, and `mode.spec.ts` compares the mock surface literally.
   It comprises the recovery-screen group of the System module (spec
   §7.10/D-009): `app_open_data_folder`,
   `db_backups_list`, `db_restore_backup`, `db_recreate` — the
   System module's `db_verify` (T-131, `src-tauri/src/db_verify.rs`):
   §6.3's invariant check on demand — one `Db::run_with_mirror`
   transaction runs the DB-010…016 data sweeps (`eunomia_store::invariants`,
   T-698), journals each found
   violation as an `error.reported` entry at the error level (DB-017,
   the T-324/D-228 mirror buffer flushed only after the commit) and
   answers the typed violation list; the same pass runs at session
   start (the
   shared tail's degrade-never-abort arm — violations never abort the
   launch, no automatic repair) — the System module's `update_check`
   (T-134, `src-tauri/src/updater.rs`): UPD-001/002's check half, the
   About window's on-demand button answering the announced version and
   the manifest's notes plus the running version — the same
   `check_release` the startup half runs, but UNGATED and UNSPAWNED
   (the `update.check_on_start` gate and the tail's spawn belong to
   the startup half only); a failure is
   the §10 `E_UPDATE_FAILED` envelope; no signature verification
   happens at check time) — the System module's `update_cancel`
   (T-372) aborts every live check task and is an idempotent no-op
   when none is live, while `update_startup_status` reads the tail's
   cached `notStarted` / `checking` / `disabled` / `completed` /
   `failed` / `cancelled` verdict without a request — and the System
   module's `update_install`
   (T-135, `src-tauri/src/updater.rs`): UPD-003/006's confirmed install,
   gated first on `sync_running`, re-checking the stable feed after
   confirmation and answering `needsConfirmation` / `installed` /
   `upToDate`; the artifact download is bounded and minisign-verified
   before the plugin's OS installer runs, and every failure is the §10
   `E_UPDATE_FAILED` envelope — plus the History module's
   `activity_list` (T-027): the "Activity" window's
   filtered, paginated journal query over the `Db::run` executor, with
   LOG-005's visibility rule (user entries by default, `diagnostic`
   only on the explicit `include_diagnostic` request) — the
   Settings module's `settings_get`/`settings_set` (T-030): the
   §6.5 settings map read/written atomically through the store's
   single validation path, each changed key journaled
   `settings.changed` inside the operation's own transaction — and
   the System module's `app_info` (T-031): the About window's fact
   sheet (version, identifier, author, license, repository, data
   directory, and whether this launch created the database from
   scratch), plus the NFR-023 Linux root-launch flag of T-032
   (`running_as_root`: whether the launch runs as root, answered from
   the effective uid through a pure `is_root` seam — `false` on every
   platform but Linux, where the spec scopes the warning), a
   non-database command that answers from compile-time constants and
   managed state in any mode, recovery included — the Library
   module's `markdown_preview` (T-056): the editor's live preview,
   Markdown rendered into sanitized HTML (SEC-005) with the D-15
   warnings computed in the same parse pass — a stateless,
   non-database command reading no managed state, hence the bare
   non-generic form in the registration — the Projects module's
   `projects_list` (T-072): the matrix columns read (an optional
   archived include) whose per-row availability and staleness
   verdicts double as the cold-start carrier for the events a fresh
   webview never received — the Projects module's
   `project_add_manual` (T-074): the SEC-003-gated hand add of a
   project (a path that neither canonicalizes onto a registered
   project nor onto a folder picked this session is refused before
   anything runs) whose post-add watch refresh is never-fatal
   aftermath — the Projects module's
   `project_archive` (T-108, `src-tauri/src/project_archive.rs`,
   DECISIONS.md D-194): the §6.4 archive — one id-addressed
   `Db::run` transaction carrying the row transition, the PRJ-017
   exclusion row for a scan-born project (converging over an
   existing one) and the single `project.archived` journal entry;
   assignments, the stored sync hash and the folder are untouched
   (DB-014), and the SYS-005 gate answers `E_SYNC_RUNNING` while a
   sync holds the flag — the Projects module's
   `project_build_preview` (T-358,
   `src-tauri/src/project_build_preview.rs`, MAIN-033): the READ
   behind the File-preview modal — one `Db::run` transaction reads
   the §9.1 build snapshot (the `build_snapshot` landing zone) and
   builds the managed content over it (§9.2/§9.3, the same
   `build_body`/`managed_text` seams the sync's own build composes),
   answering the target path (§9.4 phase 1 step 2's spelling) and
   the text WITHOUT the creation marker; scheme B answers the
   managed block only; no SYS-005 gate, no journal, and an id naming
   no active project (unknown, or archived) is the `project_update`
   `E_VALIDATION` refusal — the Projects module's
   `project_target_path` (T-407,
   `src-tauri/src/project_target_path.rs`): the LIGHT read behind the
   "Unsynced changes" dialog's per-row target file — the §9.4
   phase-1-step-2 path alone (the ONE join spelling
   `project_build_preview` answers its field with), one
   `projects::get` row lookup per call in one `Db::run`
   transaction, no §9.1 snapshot and no §9.2/§9.3 text built; no
   SYS-005 gate, no journal, and an id naming no active project
   (unknown, or archived) is the preview's refusal shape — the
   Projects module's
   `project_restore` (T-109, `src-tauri/src/project_restore.rs`,
   DECISIONS.md D-205): the §6.4 restore — one id-addressed
   `Db::run` transaction returning the row to `active` (its
   assignments, position and stored sync hash exactly where the
   archive kept them — no hash of its own is written; the dirty
   verdict is the recalculation service's row-decidable answer),
   deleting the exclusion row keyed by the row's `path_key`
   (reason-agnostic: a pre-existing manual exclusion the archive
   left in place goes too, while a hand-removed exclusion simply
   stays removed) and journaling the single `project.restored`
   entry; a re-send on an active row converges with nothing
   written, an unknown id is the stale-screen `E_VALIDATION`
   refusal, and the SYS-005 gate answers `E_SYNC_RUNNING` while a
   sync holds the flag; once committed, one full watch pass through
   the bounded mutation seam returns the row to the watched set
   (SYS-007, never-fatal) — the Projects module's
   `project_relink` (T-110, `src-tauri/src/project_relink.rs`,
   DECISIONS.md D-208): the D-09 "Locate…" — an id-addressed
   re-pointing over the picked folder (the SEC-003 session gate and
   the `.git` root probe first, the probe before any database
   work), whose one `Db::run` transaction moves the row's `path`
   and `path_key` to the repository's canonical root together with
   the single `project.changed` journal entry; the assignments,
   position, origin, settings and stored sync hash stay exactly
   where they were (the dirty verdict is the recalculation
   service's row-decidable answer over the new target path), a
   `path_key` another project holds (DB-015) is the stale-screen
   `E_VALIDATION` refusal naming `path` — the archived arm carrying
   the restore offer's id — a re-send of the row's own location
   converges with nothing written, and once committed one full
   watch pass through the bounded mutation seam moves the watch
   input with the row (SYS-007, never-fatal) — the Projects
   module's
   `project_update` (T-106, `src-tauri/src/project_update.rs`,
   DECISIONS.md D-201; the PRJ-012 half added by T-107, D-204): the
   settings save — an id-addressed patch over the §6.9-validated
   editable fields (name, label, color, description; absent fields
   unchanged, a duplicate name saved) and the PRJ-012 write
   configuration (the scheme, the file name, and the two extra-file
   options — stored under every scheme, the build being what ignores
   them outside scheme A) whose one `Db::run` transaction carries the
   store update and the single `project.changed` journal entry; the
   path and the origin are immutable by the command's own surface, an
   archived or unknown id is the stale-screen `E_VALIDATION`
   refusal, and the SYS-005 gate answers `E_SYNC_RUNNING` while a
   sync holds the flag; a scheme/file-name/extra change makes the
   project dirty by DB-023's row-decidable rule (no hash or flag is
   written) and, once committed, awaits one full watch pass through
   the bounded mutation seam (SYS-007, never-fatal) — the Projects
   module's
   `project_get` (T-382, `src-tauri/src/commands.rs`, DECISIONS.md
   D-293): the PRJ-008 modal's per-entity prefill read, the
   `variant_get` house pattern — the stored row's settings field set
   in the write side's own member shapes (prefill feeds a
   `project_update` patch without a conversion), the archived row
   answered AS STORED with `state` saying which (DB-014 lists both
   states), an unknown id the typed `E_VALIDATION` refusal naming
   `project_id`, and a pure read (no SYS-005 gate, no journal) — the
   Projects module's `exclusions_list`/`exclusion_remove` (T-078):
   the §6.4
   path-exclusion read in the repository's stable oldest-first order
   and the by-id removal journaled in its own transaction — the
   Projects module's `projects_reorder` (T-080): the drag reorder
   whose full-list validation refuses before the first write and
   which refuses with `E_SYNC_RUNNING` while a sync holds the flag
   (SYS-005) — the Projects module's
   `scan_start`/`scan_cancel`/`scan_commit` (T-076/T-077,
   `src-tauri/src/scan.rs`): the PRJ-002 scan that validates the
   root through SEC-003 and walks the tree on the blocking pool with
   the throttled `scan://progress` events, answering the found
   candidate set that persists nothing (a COMPLETED scan publishes
   its reported keys into the session's discovered set — the SEC-003
   rule the commit admits against, DECISIONS.md D-179), the token
   latch that cancels it — an idempotent no-op when no scan is live —
   and the commit that adds the checked repositories in ONE
   transaction through the new-project rules `project_register.rs` shares
   with `project_add_manual` (typed outcomes for paths already
   registered; a commit over an excluded path lifts the exclusion and
   adds the project, D-179/D-196; any error rolls back the whole
   batch, and a failed post-commit probe answers the typed partial
   success `probe_failed` instead of an error) —
   the Library module's instruction lifecycle
   `instruction_create`/`instruction_update`/`instruction_hide`/
   `instruction_restore` (T-328, DECISIONS.md D-188): the create
   dialog's pair (one instruction, its `Main` variant, one `create`
   version per entity and one `instruction.created` journal entry)
   placed at the end of the picked section — `create_item` +
   `move_item` in one transaction, §6.9/DB-016 validation first
   (the marker line answers `E_CONTENT_RESERVED`, its own §10 row) —
   the rename with its `update` version and the verified same-name
   no-op, and the hide/restore pair that keeps variants and
   assignments (D-11/DB-013) recording one version and one journal
   entry per real transition, idempotent on re-runs; no SYS-005 gate
   — §5.4's own sentence allows library edits during a sync, the
   DB-022 commit hook recalculates the dirty set 150 ms after a
   transaction that commits a change to one of the build-input
   tables (`projects`, `library_items`, `instruction_variants`,
   `project_instructions`); bookkeeping commits schedule no pass —
   and the System module's `dialog_pick_folder` (T-073): the native
   folder picker invoked from Rust, its canonical picked path
   remembered in the SEC-003 session allowlist (`None` on cancel,
   nothing remembered) — and the Sync
   module's `sync_run` (T-118, DECISIONS.md D-138): the §9.4 pipeline
   over the finished phase modules — phase 0's flag-guarded start (a
   second start refuses with `E_SYNC_RUNNING`; the flag resets by
   RAII on every exit), DB-032's availability recheck (after the
   flag, before phase 1), phase 1's preflight, the D-25 empty-build
   gate (the run row terminal `aborted`, the answer
   `NeedsConfirmation` with the project ids, the UI's confirm
   re-call a full new run), the one cancel check point before phase 2
   (the live run's token is published through the managed
   `SyncCancelSlot` (T-258, D-147) for the `sync_cancel` command
   (T-120, D-210 — `src-tauri/src/sync/cancel.rs`: latches that very
   token and answers `cancelled`/`tooLate`/`nothingToCancel` over the
   slot's point-of-no-return knowledge latch; the stop the latched
   token produces journals the run's `sync.run_cancelled` entry —
   T-337/D-234, inside the same transaction as the `aborted` row,
   info/user/skipped, the unmirrored Activity-window shape; the D-25
   gate's stop journals nothing — the decline rides no code path);
   after phase 2 no stop exists), phases 2/3/4, the
   never-fatal after-sync refresh and finish reports, and the summary
   read back from the committed rows — emitting the §7.10
   `sync://progress` event throughout (T-119, SYS-003, D-202): the
   live "k of N" (terminal §9.4 verdicts over phase 0's project
   count) and §9.4's current phase word, one report before each of
   phases 1–4 begins (only when the run reaches the phase) plus one
   per write through the wrapped write seam, bounded at ten
   emissions per second by the `SyncRunSeams.progress_clock` seam
   (D-197's clock-injection pattern). A post-phase-0 `Err` whose run
   row is still `running` gets that row a terminal `aborted` status
   with the error's own §10 code and OS facts journaled as the run's
   `sync.run_aborted` entry, decided by the row's state inside
   one transaction (D-138's wrapper, T-124/D-223) — the per-project
   skip (phase 1) and failure (phase 3) file-log lines carry §10's
   full four-field set: the code, the machine project id, the frozen
   snapshot target path and the OS facts (T-639/D-638), logged right
   after their phase so a later abort still carries them — and the Sync
   module's two reads `sync_status`/`sync_last_result` (T-121,
   `src-tauri/src/sync/reads.rs`, DECISIONS.md D-217): the panel's
   cold-start facts (the SYS-004 flag's plain load, MAIN-027's
   derived last-success time, the "last attempt partial" fact over
   the newest terminal run row, and the dirty count aggregated from
   the same `DirtyState` verdicts `projects_list`'s column serves)
   and the last attempt's summary (the newest terminal run's rows
   read back through D-138's summary shape, plus the run row's own
   §10 code through the `run_error_code_or_none` seam — the cell's
   first production reader, D-147's half 3, collapsing the two
   no-code spellings); no terminal run yet answers the `noRuns`
   state. Both commands are reads: no SYS-005 gate, no journal, and
   the honest `NoDatabase` refusal in recovery mode — and the Sync
   module's `sync_confirm_exit` (T-123,
   `src-tauri/src/sync/close.rs`, DECISIONS.md D-219): the backend
   half of §9.4's "Closing the window or exiting the app during a
   sync" — the `main` window's `CloseRequested` routed from `lib.rs`'s
   `on_window_event` wiring to the `sync::close::on_close_requested`
   seam (prevented + the `sync://close-confirmation` ask, an EMPTY
   payload, while the flag is up; untouched while it is down;
   silently prevented once an exit is confirmed), and this command
   as the UI's typed answer: the first call latches the
   `SyncCloseState` exit latch, waits for the current write through
   the managed `sync::state::SyncWriteGate` (phase 3's per-project
   guard announces each §9.5 write unit — the write AND its
   verdict/stamp transaction — on it; the wait is the condvar under
   the gate's mutex on the blocking pool, never a poll), bounded by
   the confirm flow's 15-second wait budget (T-605/D-575: §9.5 bounds
   its retry ladder's attempts, never a hung syscall's duration, so a
   write stuck on a dead mount would otherwise park the confirmed
   exit forever; past the budget the exit lands without the write and
   one warn line through the logging facade is the only diagnostic),
   then exits
   through the injected `ConfirmExitSeams::exit` seam (production
   `AppHandle::exit`); a repeat call converges, a confirm with no
   run live exits at once, and the command mutates nothing, reads no
   database and journals nothing — and the Library
   module's `library_get` (T-083, DECISIONS.md D-187): the §7.3
   instruction library's tree — instructions (name, variant count,
   dates, state, the variants inline with LIB-014's emptiness flag
   and DB-010's main flag, the assignment labels of the ACTIVE
   projects) and headings (level, the LIB-032 skip flag from the
   `eunomia_core::gaps` walk) — one flat `position`-ordered vector
   read in ONE `Db::run` transaction, the `include_hidden` flag
   widening it the `projects_list` way, and the answer carrying the
   D-14 `hidden_count` (the hidden instructions, counted in the same
   transaction, D-200) — and the Library module's
   variant commands `variant_create`/`variant_update`/
   `variant_set_main`/`variant_delete`/`variant_restore` (T-329, the
   batch absorbing T-087…T-091, `src-tauri/src/variants.rs`): the
   §6.9-validated save surface over the `eunomia-store` library
   repository — each command ONE `Db::run` transaction carrying the
   row write, the §9.8 version row (ALG-070's hash gate decides
   whether one is written; `variant_set_main` writes none — D-16's
   metadata ruling) and the `variant.*` journal entry together;
   `variant_delete` moves the deleted variant's assignments to the
   replacement (the instruction's main by default, LIB-023) inside
   the same transaction, refusing the last active variant (LIB-025)
   and the main without a named successor; `variant_set_main`
   refuses to promote a variant whose normalized text is empty (the
   D-13/ALG-002 `is_empty` oracle, LIB-036 — the defensive surface
   behind the editor's disabled star) with the typed `E_VALIDATION`
   naming `id`, decided inside the transaction before any write;
   `variant_create` copies
   the main's current text or starts empty (LIB-017…022); §5.4
   allows library edits during a sync, so none of the five takes the
   SYS-005 gate the project-changing commands do — and the Library
   module's `variant_get` (T-351, `src-tauri/src/variants.rs`,
   DECISIONS.md D-198): the family's by-id read, the instruction
   editor's body and the MAIN-006 tooltip's text source — one
   `Db::run` transaction over the store's by-id reader answers the
   stored row (active or soft-deleted alike, `state` and
   `deleted_at` saying which, so a stale screen re-reading a held id
   sees the truth) plus the derived `is_empty` flag (ALG-002's
   normalize, the same oracle `library_get`'s inline entries carry);
   the full text is served whole (DB-006 — the tooltip's
   600-character clamp is the UI's own), an unknown id is the typed
   `E_VALIDATION` refusal naming `id`, and the read journals nothing
   (D-051) and takes no SYS-005 gate — and the Library
   structure commands `heading_create`/`heading_update`/
   `heading_delete`/`items_move` (T-330, the batch absorbing
   T-092…T-095, `src-tauri/src/headings.rs`): validated heading
   creation/rename, point-wise level change, whole-branch ±1 shift,
   physical delete that keeps instructions in order (a level-2
   section still holding items — nested headings and hidden rows
   included — is refused first, LIB-037), and semantic
   item/branch moves. Each runs one `Db::run` transaction over the
   existing core ALG-060/061/062 algorithms and the store's whole-order
   persistence; a heading operation journals `heading.*`, a moved
   instruction journals `instruction.changed`, and no heading writes a
   revision. Automatic drop alignment validates every new level before
   any order or level write; self/descendant drops and levels outside
   2–6 are `E_VALIDATION` — and the Assignments module's
   `assignment_set`/`assignments_bulk`/`assignment_set_custom` (T-331,
   `src-tauri/src/assignments.rs`): a single toggle/select, one-transaction
   row/column products, and D-125's per-project custom-text target in
   the cell's mode (MAIN-034, T-356): `replace` — the default — stores
   the text alone; `extend` keeps the cell's base variant (its current
   variant, else the instruction's active main) beside the supplement —
   §6.2's third shape, ALG-023 composing the two at build time. A real
   write carries one `assignment.changed` entry with its changed count;
   existing pairs (including custom cells — replace or extend) are
   returned as already assigned
   and never replaced by bulk work. Custom text is validated by §6.9
   (the supplement under the same DB-016 reserved-marker rule), lives
   on the assignment rather than a forked variant, and clearing it
   restores the active main, dropping the mode with the text. No
   assignment command touches a project file. The
   History module's `revisions_list`/`revision_get` (T-331,
   `src-tauri/src/revisions.rs`) read instruction+variant summaries
   newest-first without materializing snapshots, or one full revision by id,
   through the store's typed history repository — and the Backups
   module's `backups_list` (T-125/T-380, `src-tauri/src/backups.rs`,
   BKP-004): one page of a project's `backup_records` history — date,
   file, size, sync run id and status, every §6.2 CHECK status (§6.4
   keeps the history as status), newest
   first (D-122's ordering) with the whole history's `total` beside
   the page (the `activity_list` paging form: optional `limit`
   defaulting to 50 within 1..=500, `offset` defaulting to 0, both
   validated at the boundary; the page and its total leave one
   `Db::run` read transaction) — through the store's per-project paged
   read (`backup_records::list_for_project`) — an unknown project id is
   the typed `E_VALIDATION`
   refusal, a known project without rows the honest empty page over
   total 0, and
   the no-database answer is the `E_DB_LOCKED`/`NoDatabase` refusal
   the other read commands share — and the Backups module's
   `backup_save` (T-353, BKP-012): the id-addressed export of one
   stored copy — the OS save dialog opens from Rust (SEC-001's
   `dialog_pick_folder` pattern, the suggested name
   `<stem>.backup-<stamp>.<ext>` derived by the core backup-name
   grammar), the copy's bytes are checked against the record's
   `size_bytes`/`sha256` columns (BKP-010's stored oracle) through
   the fs crate's non-destructive streaming verify
   (`eunomia_fs::backup::check_copy_matches`) before the dialog and
   written to the chosen path through the streaming §9.5 atomic
   write (`eunomia_fs::atomic::write_target_file_streaming`, whose
   pre-publish gate re-verifies the written bytes against the same
   record) — both phases O(chunk), never a whole-copy buffer;
   the refusals are the typed
   `E_VALIDATION` for an unknown id, `E_RESTORE_SOURCE_MISSING`
   naming the record's status for a copy gone from disk (the
   terminal statuses, an `ok` row whose file vanished, an entry that
   is not a regular file, or one the OS refuses to read), and the
   §9.5 write's own codes for a refused write or a byte mismatch
   (`E_VERIFY_FAILED`); a cancel answers `null`, the written path on
   success; nothing is journaled, no SYS-005 gate runs, and no row
   changes. Every further command name is fixed by §7.10
   and belongs to its own task.
3. On debug builds the specta `Builder` exports `src/bindings.ts`
   (`specta_typescript::Typescript`). The file is **committed** so the
   frontend type-checks and lints without a Rust toolchain; it is excluded
   from ESLint and Prettier because it is generated.
4. The frontend calls the generated `commands` — never a raw `invoke()`
   (see DECISIONS.md D-003).

**Rule: no raw `invoke()` calls in the frontend.** Always use the generated
`commands` (see DECISIONS.md D-003). Every command returns
`Result<T, AppError>`; database commands reach the one-transaction
executor (`db::Db::run`, see the Storage section), which is what makes
SYS-001/SYS-002 hold for every command alike — the deliberate
exceptions are the recovery group, which by design runs when no
database exists (see the Storage section's recovery paragraph and
D-049), and `app_info`, which has no database work at all (constants,
the process's effective-uid fact, and managed state only, any mode).

The error half of the contract — `AppError` (spec §7.10: every command
returns `Result<T, AppError>`) — lives in `src-tauri/src/errors.rs`: the
twenty-two-code registry of the spec §10 table (`E_SYNC_RUNNING` …
`E_INTERNAL`, including `E_RESTORE_SOURCE_MISSING`, whose row
names `backup_save`'s export as its P0 user; the one remaining P1 code
of that table, `E_IMPORT_INVALID`, is deliberately excluded until its
task lands), the stable default `message_key` per
code, interpolation `params`, and structured `details` carrying the OS
error code/kind/message. It reaches `src/bindings.ts` through the specta
builder's `typ` registration (kept beside the command registration so a
command-set change cannot drop it silently); the recovery commands
return it directly — the first registered fallible commands, with the
§7.10 rejection envelope pinned by `ipc_tests.rs`. `errors_tests.rs`
pins the registration and the exported literal set. DECISIONS.md D-034
records the field design; the SQLite→registry classifier lives in
`db.rs` (D-037), the store-to-wire mapping for the sync-run
tables is that module's one `sync_runs_to_app_error` (T-264 — the
seven per-module copies consolidated; the corrupt-cell arm stays
class-only under SEC-008, and the `BackupRecordsCorrupt` sibling
over the backups table keeps its own label on purpose), and the
store-to-wire mapping for every OTHER multi-copy family —
`LibraryError`, `RevisionError`, `StorageError`,
`BuildSnapshotError` — is the one mapper per enum in
`store_errors.rs` (T-591/D-564): a function per store enum, exhaustive
arms over a command-family parameter (which wire field a refusal
names, whether the caller's id is echoed, which outcomes the family's
commands can honestly refuse), pinned by `store_errors_tests.rs`
including a unity pin that keeps the mappers single-spelled. The
single-copy families stay where D-149 ruled them (`db.rs`'s pair,
`app_support.rs`'s `projects_store_to_app_error`, homed there by
T-593/D-565), and the `eunomia-core` field-validator mappers stay in
their command modules.

## Plugins

Four Tauri plugins are wired in `src-tauri/src/lib.rs` (spec §5.3): dialog,
updater, single-instance, and opener. SEC-001 keeps every one of them on
the Rust side:

- The webview gets no plugin JavaScript packages (`package.json` carries
  only `@tauri-apps/api`, pinned by a `config_tests.rs` test) and the
  capability grants it exactly one conscious extension, the
  event-subscription pair `core:event:allow-listen`/`-unlisten` (the
  T-246/D-116 follow-up to D-024's original empty grant) — application
  commands are not capability-gated, so apart from subscribing to
  backend events this leaves the UI exactly its typed command surface.
- `dialog`, `opener`, and `updater` are invoked from Rust behind the app
  commands (`app_open_data_folder` since T-024 opens the data directory
  through the opener's Rust API; `dialog_pick_folder` (T-073),
  `update_check` (T-134), `update_cancel` / `update_startup_status`
  (T-372), and `update_install` (T-135) are the same shape); no `fs`
  or `shell` plugin is registered or granted
  (`tauri-plugin-fs` reaches the binary only as an unregistered
  transitive dependency of `dialog`, never initialized as a plugin), the
  tray and autostart are out of v1 (D-28), and there are no deep links
  (SEC-004).
- `single-instance` (SYS-006) is registered first — the plugin requires
  it — and is desktop-only (`#[cfg(desktop)]`). Its callback runs inside
  the first instance and restores the `main` window (show if hidden,
  unminimize if minimized) before focusing it; a closed window is logged
  and skipped, never a panic (DECISIONS.md D-025). The inter-process
  mechanism itself (instance lock, second process exiting before any app
  setup, callback dispatch) is a process-level facility and is covered by
  manual smoke runs and the CI build matrix; the handler's window
  selection and missing-window case are unit-tested on the mock runtime.

The `main` window is built by the `setup` hook, not by tauri's config
pass (T-602, DECISIONS.md D-570): the `tauri.conf.json` declaration
keeps the window's facts (label, title, sizes, `preventOverflow`) but
carries `create: false`, and `create_main_window` builds it at the
hook's top — before every mode's early return — through
`WebviewWindowBuilder::from_config` with `on_navigation` attached, the
one thing the config path cannot express. The handler delegates to
`is_app_origin`, an allow-list of exactly the app's own origins
(`tauri://localhost`, `http://tauri.localhost` — portless both, a
ported URL is a different origin — and in dev builds the configured
dev URL, port-exact): every top-level navigation — the initial page
load included — outside those origins is cancelled, so a click on a
link in a preview (the preview's links are already inert at the
sanitizer, same decision) can never replace the app window with a
remote page. The allow-list is unit-tested over a URL table, the
hook wiring by a text pin in `config_tests.rs`; the live click is a
manual smoke item (docs/manual-smoke.md, section 20), with the
real-navigation residual recorded in D-570 for the future verify
skill.

The updater initializes from the live `plugins.updater` section
(DECISIONS.md D-023, D-229): the embedded minisign public key and the one
endpoint of the app's single update channel (stable, REL-004). Everything
updater-side that the app owns lives in `src-tauri/src/updater.rs` (see
the Updater section): the channel/endpoint truth, and — since T-134 —
the `update_check` command (§7.10 System module, UPD-001/002's check
half: the About window's on-demand button plus the startup check the
session tail spawns) with its §10 `E_UPDATE_FAILED` envelope, and the
`update_install` command (T-135, UPD-003/006): the sync gate runs first,
an unconfirmed call answers `needsConfirmation` without touching the
plugin, and a confirmed call re-checks the stable feed before a bounded,
signature-verified download reaches the platform installer. Its typed
answer distinguishes `installed` from `upToDate`; failures use the same
§10 envelope and one logging facade edge.

## Data directory

The data directory is the Tauri default `app_local_data_dir()` —
`local_data_dir/pro.yepbro.eunomiasync` (spec §5.5). At startup, before
any of the app's own code touches the directory, `src-tauri/src/data_dirs.rs`
(`ensure_data_layout`) creates the root and its four subdirectories —
`db/`, `db-backups/`, `backups/`, `logs/` — idempotently, so a first run,
a restart and a partially deleted layout all converge to the same
structure. (The `main` window is built by the hook itself — the
config declaration carries `create: false` and `create_main_window`
builds it at the hook's top, T-602/DECISIONS.md D-570 — so its WebView
data still sits under this root on Windows and Linux, and the webview
layer may create the root first; the layout step is idempotent, so that
is harmless.) The per-OS path table is pinned by
`config_tests.rs` (bundle identifier plus the unset
`appDirectoriesOverride`), and the `setup` wiring — including that the
fallible steps (the window build, path resolution, layout creation,
config loading)
propagate with `?` — by a text pin there. `config.toml` is
not created by the layout — it is the config task's job (spec 5.8,
SYS-011), which only needs the directory to exist first. Logs live in
`logs/` inside the data directory on every OS: on macOS the Tauri
`app_log_dir()` default (`~/Library/Logs/…`) is deliberately not used,
and the logging module (`src-tauri/src/logging.rs`) points its writer
at `<data dir>/logs/` explicitly; a `config_tests.rs` absence pin
(comments stripped, live code only) makes a future `app_log_dir()`
wiring fail a test instead of passing silently (see the Logging section).
If the layout cannot be created (permissions, an occupied path), the
startup aborts: the error propagates out of the `setup` hook and tauri
panics with `Failed to setup app: …`, carrying the path and cause — there
is no meaningful run without it (DECISIONS.md D-027).

On Unix the same layout step enforces spec §13 SEC-007's directory
modes: `backups/` and `db-backups/` are held at exactly `0700`,
re-asserted at every startup (not only set at creation), so an
existing directory with wider bits — restored from a copy, loosened by
a tool — converges back on the next run; a chmod failure aborts the
launch like a creation failure. The other layout directories (`db/`,
`logs/`, the root) keep the OS defaults: SEC-007 names the backups
folders and the DB file only. On Windows nothing is chmod'ed — the
rights are inherited from the user profile (SEC-007).

Manual check, pending until the first GUI smoke run on each OS: on a
clean profile, launch the app once and confirm the four subdirectories
exist under the §5.5 path — Linux
`~/.local/share/pro.yepbro.eunomiasync/`, macOS
`~/Library/Application Support/pro.yepbro.eunomiasync/`, Windows
`%LOCALAPPDATA%\pro.yepbro.eunomiasync\` — that a second launch adds
nothing and changes nothing, and that the first launch creates
`logs/eunomiasync.<date>.log` inside the data directory (see the
Logging section — since T-255 a chatty day continues into
`eunomiasync.<date>.2.log` parts at 10 MB each, at most five log files
in total). On Linux and macOS also confirm the SEC-007 modes
with `stat`: `backups/` and `db-backups/` at `0700`, and — while the
app is running, so the sidecars exist — `db/eunomiasync.sqlite3`, its
`-wal`/`-shm` siblings and the day's `db-backups/daily-*.sqlite3` at
`0600` (or owner-only for the siblings). On Windows there is nothing
to check: the rights are inherited from the user profile (SEC-007).
CI does not execute this assertion on macOS (its leg only builds), so
the manual run is the macOS half of the criterion. The first launch
also writes the day's ERR-001 copy
`db-backups/daily-YYYYMMDD.sqlite3` (see the Storage section), and
pays one full-copy `VACUUM INTO` of I/O doing it — not a hang; a
second launch the same day must leave the copy untouched. The same
first launch must create `config.toml` with the default content
(`log_level = "info"`, SYS-011),
a second launch must leave it untouched, and a deliberately broken
`config.toml` must not prevent startup: the app starts with defaults and
records a warning in the log file (SYS-012), with the file's bytes
preserved.

## Storage

SQLite is accessed with `rusqlite` (feature `bundled`, so no system SQLite
is required) and schema evolution uses `rusqlite_migration`
(DECISIONS.md D-002). The database file is opened by
`eunomia_store::storage::open_db(&Path)`, which applies the spec DB-001
pragma set (`journal_mode=WAL` — verified against the mode SQLite
reports back, `foreign_keys=ON`, `busy_timeout=5000`,
`synchronous=FULL`) on every open, never creates parent directories
(the app-layer data-directory layout, D-027, owns them) and fails the
open when WAL cannot be used (D-030). On Unix the same open sets the
file to owner-only `0600` (spec §13 SEC-007) — immediately after
creation and again on every open, so both a fresh file and a drifted
one (restored with wider bits) converge, and the WAL/-shm siblings
SQLite creates on the WAL switch inherit the mode; every backup copy
is `0600` from the moment its staged temporary exists — the `.tmp` is
pre-created empty at owner-only mode before `VACUUM INTO` writes into
it (D-545; SQLite accepts an existing zero-length target and never
changes an existing file's mode) and the mode is re-asserted before
publication, one shared staging step for both copy schemes — so a
crash mid-copy leaves an owner-only leftover, never a umask-mode one.
On Windows the profile's inherited rights stand.
A mode that cannot be set fails the open (the copy path reports it as
a backup-write failure). Migration files live in
`crates/eunomia-store/migrations/*.sql`, are embedded with
`include_str!`, and applied by
`eunomia_store::storage::run_migrations(&mut Connection, &Path)`, which
brings any database to the latest schema version — each migration in its
own transaction, and, before every migration applied to an existing
database (`user_version > 0`), a `VACUUM INTO` safety copy
`pre-migration-v<N>-<UTC>.sqlite3` into the caller-provided backup
directory (`db-backups/`; D-038). Schema version 1 — the eleven
§6.2 tables with their original constraint set — lives in
`migrations/0001_init.sql` (see DECISIONS.md D-036 for the two
strengthened constraints and the testing contract); version 2
(`migrations/0002_backup_records_pair_index.sql`, T-256) appends the
index-only `ix_backup_records_pair_lookup` over `backup_records
(project_id, source_path, status, created_at)` — the owner-approved
column set serving the per-pair `last_checked` dedup lookup (§9.4
phase 2), which previously scanned the table once per project per
sync run (D-132's follow-up); version 3
(`migrations/0003_assignment_custom_text.sql`, T-331) rebuilds
`project_instructions` with the direct instruction FK, nullable variant,
nullable custom text and the exactly-one-target CHECK (DB-012/MAIN-007),
copying existing variant-backed rows verbatim; version 4
(`migrations/0004_assignment_extend.sql`, T-356) rebuilds the same table
once more to widen the CHECK's third arm — MAIN-034's extend cell, a base
variant BESIDE the supplement (D-203/D-238) — so the one illegal target
shape is "neither", and v3 rows copy verbatim. Version 5
(`migrations/0005_state_floors_and_sync_run_index.sql`, T-622; D-614)
adds `ix_backup_records_sync_run` on `backup_records(sync_run_id)` so
LOG-006's prune (a `sync_runs` delete whose `ON DELETE SET NULL` action
otherwise scans the ever-growing child table) searches it, and makes the
four `*_at ⟺ state` pairs (`archived_at`, `hidden_at`, `deleted_at`,
`finished_at ⟺ terminal`) plus `projects.sort_order >= 1` CHECK floors;
it extends 0003/0004's leaf-only rebuild to the PARENT tables (rename the
old parent away, copy rows, repoint every referencing child's FK, then
drop the unreferenced old parents), recreating the schema-global index
names after their old owners drop. Tests run against in-memory
SQLite and file-backed databases through the public API, including the real
v1→v5 upgrade path and its pre-migration copies (`tests/schema_v2.rs`,
`tests/schema_v3.rs`, `tests/schema_v4.rs` and `tests/schema_v5.rs` build
their source databases from the real 0001/0002/0003/0004 SQL);
broken-step paths go through a private seam with synthetic migration
sets (D-038).

The app side of that storage is `src-tauri/src/db.rs` (DECISIONS.md
D-037): `Db` — the managed state — holds the **one** connection
(SYS-002) behind a `std::sync::Mutex` and is opened by the `setup` hook
from the data directory right after logging — `Db::open` derives both
§5.5 paths through the `data_dirs` helpers (`db/eunomiasync.sqlite3`
and the `db-backups/` the migration run's safety copies go to, D-038)
and, as its **first** step, rejects a database newer than the app
(DB-004/NFR-010): `PRAGMA user_version` is read on a bare connection
and compared with the store's `latest_schema_version()` — before
`open_db`, because the DB-001 WAL switch writes to the file and §10's
`E_DB_TOO_NEW` effect is "The app does not change the database"
(the T-F11 byte-identity criterion). The rejection is a typed
`DbInitError::TooNew` whose `app_error()` is the §7.10 wire form of
`E_DB_TOO_NEW` (path and both schema versions as params); since T-440
it does NOT abort the launch: the hook logs it through the facade
(`logging::db_too_new`, §10 code + params), parks the envelope as the
managed `StartupDbRefusal` and returns `Ok` with no `Db` managed
(D-397) — every database command answers the parked refusal through
`managed_db`, so the frontend startup probe (`projects_list`) receives
the envelope the T-220 "update the app" message screen renders. The
gate's read leaves the file byte-identical, no
`-wal`/`-shm` debris and no safety copies — with the recorded D-040
exceptions, all of them SQLite's own crash recovery during the read
(a WAL file with pending frames is checkpointed; a hot rollback
journal is rolled back), which move bytes while preserving content,
and an "unknown" verdict (unreadable version) degrading the
rejection to the post-pragma backstop. A migration-run failure on a
file that became newer mid-open is classified from the version fact
the same way (the app layer's mapping of the store's
`DatabaseTooFarAhead`, D-038). As the **second** step, the integrity
gate (spec §6.3, DECISIONS.md D-045) runs `PRAGMA quick_check` on an
existing, non-empty file — still on the bare `Connection::open`
connection (reads only), still before `open_db`, so a damaged database
is rejected as the
typed `DbInitError::Corrupt` (wire form `E_DB_CORRUPT` with the path
and SQLite's own finding as params) with the file byte-identical
(T-F11's damaged-DB half); a missing or 0-byte file skips the check
(a valid empty database — nothing to verify, so a first launch pays
nothing), garbage fails it with `SQLITE_NOTADB`, a malformed image
with `SQLITE_CORRUPT`, and any non-corruption read failure
(busy/locked, I/O) degrades to the canonical failure one step later
instead of a false corrupt verdict. §10's "start in recovery mode"
is, since T-024, this typed verdict plus continuation: the hook logs
`logging::db_corrupt` and returns `Ok` with no `Db` managed — see the
recovery paragraph below (DECISIONS.md D-049). Only then do `open_db` +
`run_migrations` run (the store stays the only SQLite/schema owner).
A migration step that fails is rolled back by its own transaction;
the failure surfaces as the typed `DbInitError::Migration` (UPD-004,
D-043): the store's error carries the pre-migration copy of the
unchanged state, the `Display` text names that copy and the
"install the previous app version" instruction, the wire form
(`app_error()`) is `E_UPDATE_FAILED` with the
`errors.update_migration_failed` key and both paths as params, and
the `setup` hook logs it through `logging::db_migration_failed`,
parks the envelope as the managed `StartupDbRefusal` and returns
`Ok` with no `Db` managed — the T-440 posture (D-397), the too-new
verdict's own treatment — while a failure on a database the run
itself created
has no copy and keeps the generic abort. Every
database command runs through `Db::run`: the operation closure executes
on `tauri::async_runtime::spawn_blocking` (SYS-001 — blocking SQLite
work never touches the async workers), inside exactly one deferred
transaction (`unchecked_transaction` … `commit`, rusqlite's `Drop`
sending the `ROLLBACK` on any error, NFR-008), and receives a
`&Transaction`, so its statements join the one transaction by
default and cannot escape the boundary by accident (a deliberate
`execute_batch("COMMIT")` through the Deref remains possible, as
`db.rs` documents). The mutex
serializes operations on the connection and is never held across an
`.await` (the `std` mutex makes that unrepresentable). Errors map to
the §10 contract through the base classifier in the same module
(busy→`E_DB_LOCKED`, corrupt→`E_DB_CORRUPT`, full→`E_DISK_FULL`,
read-only→`E_NO_WRITE_ACCESS`, constraint→`E_VALIDATION`, and the
recorded fallback for the rest); a panicked operation rolls back, the
poisoned guard is recovered (the rollback ran during unwinding), and
the next operation proceeds. `db_tests.rs` proves the acceptance
behavior against real database files: mid-operation failures roll back
everything, concurrent operations serialize on the connection, long
operations leave the async runtime responsive, and a panicking
operation neither commits nor poisons. A busy/locked failure
(`busy_timeout` expired under another connection's lock) is retried
by the executor itself — §10 `E_DB_LOCKED`'s "up to 3 automatic
retries": the whole operation re-runs in a fresh transaction (the
failed attempt rolled back, so the retry is a fresh run — the
operation signature is `FnMut` for exactly that), pausing §9.5's
100/300/900 ms ladder on the blocking thread between attempts and
dropping the connection lock for the pause; after the third retry the
failure surfaces as the `E_DB_LOCKED` §7.10 wire value. Only
SQLite's busy/locked class enters the cycle — the operation's own
errors, constraint violations and the recorded fallback (which also
lands on `E_DB_LOCKED`) surface on their first attempt, their
`details.os_kind` keeping the producers separable on the wire and in
the log — and each retry is admitted by the typed
`AppError::busy_locked_class` marker the base classifier sets, never
by the `os_kind` label (T-631/D-534); each retry is
logged through the facade (`logging::db_busy_retry`, a numeric-only
`warn`; the one thing the executor logs itself, because a retry is
invisible to every other layer).

The same `db-backups/` also holds the daily startup copies (spec §10
ERR-001, DECISIONS.md D-046): after the database is open and
migrated — and before the state is managed — the `setup` hook calls
`Db::ensure_daily_backup(now)`, which locks the one connection and
runs `eunomia_store::storage::daily_backup` into the directory
`Db::open` derived once (`jiff::Timestamp` is the injectable "today"
seam; only its UTC date names the copy `daily-YYYYMMDD.sqlite3`).
At most one copy exists per UTC day (a run that finds the name
present changes nothing — decided by the file name, the copy never
opened), and after a copy is written the newest 7 daily names are
kept, oldest deleted — never the copy just written, so a
clock-set-back directory cannot cost the day its copy; pruning is
best-effort throughout and never turns a successful copy into a
reported failure. `pre-migration-*` names are outside this daily cap;
their retention is the separate T-253 age rule below, not a count. A fresh
first launch gets its copy of the empty
database too ("at every startup" — a cheap, honest baseline). The
publication mechanics are the pre-migration scheme's (D-038): `.tmp`
staging, `hard_link` no-clobber publication, §9.5 retries, and a
per-scheme sweep of stale `.tmp` debris. Failure policy — degrade,
never abort (the deliberate difference from a pre-migration copy
failure, which aborts): the daily copy is extra reliability over a
healthy database, so a failure is returned to the `setup` hook,
logged through the facade (`logging::db_backup_daily_failed`, a
`warn` — the launch continues; a written copy gets one
`logging::db_backup_daily` `info` line, an existing same-day copy
gets none), and every later command runs normally. The step runs
synchronously in `setup`, so the first launch of a day pays one
full-copy `VACUUM INTO` of I/O before the event loop leaves the
`Ready` handler (the whole `setup` — the window build above included
— runs inside it; whatever the webview loads next, the production
assets through the custom protocol or the dev build's page from the
external Vite server, is served only after it returns) — ERR-001's
own cost, not a hang. These
file-log lines remain the whole journal of daily-copy creation: the
`action_log` journal exists (T-026), but LOG-001..004's "backup
creation" is the BKP-001 target-file family, not this database copy
(see the boundary note on `logging::db_backup_daily`).

After the daily copy, the invariants arm and the publication, the
`setup` hook's shared tail spawns the LOG-006 retention task
(spec §7.7, §6.4 "Log and runs",
DECISIONS.md D-054) — after the dirty and watch services' own
spawns, as the tail's third service (D-239's order map):
`src-tauri/src/retention.rs` runs one cleanup
pass immediately (asynchronously — `setup` does not wait) and then
once every 24 h, on `tauri::async_runtime` with `tokio::time::sleep`
as the timer. One pass is one `Db::run` operation: both `log.*`
settings are read and the prune executes in the **same** transaction
(SYS-002 — the limits and the deletes describe one consistent
state). The semantics live in the store
(`eunomia_store::action_log::cleanup`): a journal entry is deleted
when it is outside the newest `log.max_entries` entries (`ts DESC,
id DESC` — the Activity window's ordering) **or** strictly older than
`now − log.max_days` days (an entry exactly at the boundary
survives), and `sync_runs` keeps the last 500 by `started_at DESC,
id DESC` — older runs go with their `sync_run_projects` rows (the
schema's `ON DELETE CASCADE`), `backup_records` rows keep theirs
with a NULL `sync_run_id` (`ON DELETE SET NULL`), and journal
entries naming a pruned run keep the id string (no FK there). The
pass is idempotent and joins its caller's transaction, so a rollback
restores everything. Failure policy — the D-046 shape: a failed pass
is logged through the facade (`logging::db_cleanup_failed`, a `warn`)
and the loop sleeps on to retry next day; a pass that removed
something gets one `logging::db_cleanup` `info` line with the counts,
a no-op gets none. The cleanup writes no `action_log` entry itself
(LOG-001..004 has no housekeeping member — the facade lines are its
whole journal). Honest boundaries, recorded in D-054: the 24 h tick
counts from launch, not UTC midnight; the task has no cancellation
token — process exit drops it, an interrupted pass rolls back with
its transaction, and the next startup re-runs it; the runs cap keeps
the newest 500 regardless of status, so an app whose newest 500 runs
are all failed/aborted loses the rows LOG-007's "overall last
successful sync" would read from the runs table — §6.4 mandates the
cap, so the task that builds LOG-007 must read the overall time from
`projects.last_synced_at`, not from the runs; and the schema's own
comment on `action_log` still says "append-only" — the migration
file is frozen (D-010/D-036), and since T-029 this retention cleanup
is the one deliberate deleter. The startup wiring (open → the §9.4
interrupted-runs sweep → the DB-022 commit hook → daily copy → the
§6.3 invariant check (T-131: `db_verify::startup_check` — one
`Db::run_with_mirror` pass through `block_on`, journals every found
violation at the error level, degrades never aborts) → manage → retention spawn)
is pinned by the two text pins — the
extended `db_tests.rs` one for open → daily copy → manage →
retention spawn, and the `ipc_tests.rs` pin added with the sweep
(T-258) for open → the sweep → the commit hook → manage — both
order-based, so the invariant-check arm between the daily copy and
the manage step leaves them green; the arm's own teeth are the
`db_verify_tests.rs` startup tests (a planted violation journaled,
the launch continuing — the mutation-verified wiring pin).

T-132 (D-239) assembled the whole §5.5 sequence around those pins:
the hook's pre-open half (the §5.5 layout → `config.toml` (SYS-011)
→ file logging → `Db::open`, whose own internal order — the DB-004
too-new gate, the §6.3 quick_check gate, the pragma open, the
migrations with D-038's pre-migration copies — is a second source
pin), then the tail above, then the state services in their spawn
order (the DB-022 dirty recalc's startup pass first — its own
startup permit, D-121; the §5.7 watch listener before the watch
service; the LOG-006 retention task; DB-032's availability recheck
after the listener it emits through exists). T-134 (D-243) landed the
last step from D-239's seam: UPD-001's startup update check now
closes the tail — spawned, never awaited, gated by §6.5's
`update.check_on_start` read through the managed database
(`updater::spawn_startup_check`, `src-tauri/src/updater.rs`), its
failure logged with the §10 `E_UPDATE_FAILED` code and the launch
unaffected. T-372 (D-254) adds the same task's cancellation token and
publishes its terminal verdict for `update_startup_status`; neither adds
blocking or network work to the synchronous tail. The order map, the two
integration batteries (an empty and an existing database, through the real
open path), and the §12.2
window-ready budget on set L live in `startup_tests.rs`; the budget
reading is D-239's — the backend's synchronous share measured against
the 2 s row with the Linux legs' documented CI margin (×2, D-609), the
release verdict a rerun on the reference machine, and the await-class
regression caught by
the structure pin (the tail returns while the first set-L dirty pass
is still running), not by the clock. The startup check's own
structure pin (the bare un-awaited call after the availability
recheck) lives in `updater_tests.rs`, beside its battery.

**Recovery mode** (spec §10 `E_DB_CORRUPT` row, §7.10 command notes;
DECISIONS.md D-049): when the startup open fails the quick_check gate,
the `setup` hook logs the verdict and continues **without** managing a
`Db` — that state (layout up, `DataRoot` and the session states
published, the two service buses parked and unarmed, no database) is
recovery mode, and the §10 screen that replaces the app is what it
exists for. Since T-440 (D-397) the two TYPED refusals share that
database-less continuation with one addition: the too-new (DB-004) and
rolled-back-migration (UPD-004) verdicts park their envelope as the
managed `StartupDbRefusal`, and `managed_db` answers it — every
database command carries the typed refusal (the startup probe's
`projects_list` read routes the frontend onto the T-220 message
screens), while the corrupt verdict alone keeps the anonymous
`NoDatabase` fallback; the generic-open and migration-without-copy
failures keep their D-027 abort. The recovery commands
(`src-tauri/src/commands.rs`, the first registered command group since
D-037) run in exactly that state: they are file operations over the
managed `DataRoot` (`src-tauri/src/recovery.rs`), not `Db::run`
executor work — there is no connection to run anything through. The
read-only pair: `db_backups_list` (the `*.sqlite3` regular files of
`db-backups/` — `name`, `size_bytes`, `modified_utc` UTC ISO-8601,
newest first; staging debris, preserve siblings, foreign files and
symlinks are not copies) and `app_open_data_folder`
(the opener plugin's Rust API; SEC-001 — the webview holds no
`opener:` permission). The destructive pair — `db_recreate`,
`db_restore_backup(backup_name)`
— is guarded three times (a concurrent recovery → `E_VALIDATION` over
an async-mutex gate, taken FIRST; a healthy `Db` already managed →
`E_VALIDATION`, checked under that gate so no recovery can slip
between the check and the publication; and for `db_recreate` alone,
a live file both startup gates accept → `E_VALIDATION` "a working
database is already in place": the empty start never silently
discards a working unmanaged database — the state a restore whose
reopen failed leaves)
and then, inside one `spawn_blocking`: validate the selection (a
plain `*.sqlite3` base name only — no separators, `.`/`..`, `.tmp`
staging debris or `-wal`/`-shm`/`-journal` siblings, a 0-byte
sibling would pass both gates and silently bootstrap an empty
database; missing → `E_VALIDATION`; symlinks not followed), re-run
the startup gates over the chosen copy (`E_DB_TOO_NEW`/`E_DB_CORRUPT`
before anything is touched), **stage the copy**
(`db/eunomiasync.sqlite3.tmp`:
a byte copy, never a hard link — a link would let later writes
mutate the backup — `0600` before publication, fsynced, while the
live file is still in place, so a full disk or a permission leaves `db/`
exactly as it was), preserve the damaged database as
`db-backups/pre-recovery-<UTC>.sqlite3` (renamed, not discarded —
though the T-253 age rule may retire it as an aged copy at a later
open; chmod `0600` before the rename, stale `-journal`/`-wal`/`-shm`
siblings renamed alongside first — though a gate read over the
damaged file already lets SQLite's own crash recovery remove bogus
siblings, the preserve catches what those reads leave — the main
rename as the commit point), publish the staged copy by one rename
(§9.5's staging pattern, parent-directory fsync best-effort), reopen
through the full `Db::open` chain, and run `start_database_session`
(`lib.rs`) — the same tail a healthy startup runs, since T-322/D-186: sweep
any `running` rows a dead process left into `interrupted` (the §9.4 startup
crash recovery, T-258 — recovery mode is the one state where no run can be
live), install the DB-022 commit hook, write the day's ERR-001 copy,
`app.manage` the reopened database, and start the state services over it
(dirty recalculation, target-file watch, availability startup pass, daily
retention). §7.10's "…and reopens it": the app continues without a
restart, armed like a launch. The two service buses' receiving halves are
parked in the managed `StateServices` slot from the `setup` hook until
that tail takes them — once per session; until T-322 the recovery
published a database and nothing else, and the recovered session ran
without its services until a restart. The window in which the database
path is empty is the two renames; the preserve audit line rides the
`on_preserved` callback into it. Every recovery step is audited
through the facade (`recovery_preserved`/
`recovery_recreated`/`recovery_restored`/`recovery_failed`, plus the
opener's two lines — the failure lines carry the code literal, the
params, and the OS facts when the failure had any).
`recovery_tests.rs` pins both card criteria through the real seams,
the escape/gate rejections, the failed-stage window and the
healthy-refusal; `ipc_tests.rs` drives the commands over mock IPC,
including the §7.10 error envelope of a rejected invoke — the D-034
pin. Honest boundaries (D-049): a crash between the two renames
leaves the next startup to bootstrap fresh while the original sits
under its `pre-recovery-` name. The frontend screen landed (T-219,
`src/components/recovery/RecoveryScreen.vue`): the shell mounts it
when its startup probe — the projects store's `projects_list` read —
refuses with the recorded `E_DB_LOCKED`+`NoDatabase` envelope, and the
screen's `recovered` emit re-probes after a resolved restore/recreate.

The protective copies both schemes leave behind are governed by the
T-253 age rule (owner ruling 2026-11-21, `src-tauri/src/retention.rs`):
`pre-migration-*` and `pre-recovery-*` files older than 7 days — aged
by the creation stamp in the file name, never by count or mtime — are
deleted by a best-effort pass that runs once, at the end of a
successful `Db::open` (`db.rs`) — which covers every startup, the
moment a migration run has written its copies, and the reopen after a
recovery. `preserve_damaged` is deliberately not a trigger: a
restore's chosen copy must outlive a failed publish (D-129). The
newest copy of each kind is protected even past the window, the
`daily-*` scheme stays under ERR-001's own count rule beside them, and
a copy deleted by the pass takes its `-journal`/`-wal`/`-shm` sidecar
siblings with it.

Orphaned project-backup copies — `.bak` files under `backups/` that no
`backup_records` row claims (the crash window D-091 records: the copy
is written straight to its final name, the record follows) — are
reported by a read-only pass at the same end-of-open point, never
deleted (the owner ruling of 2026-11-24, T-332, D-190):
`src-tauri/src/backup_orphans.rs` reads every claimed `backup_path`
(through `eunomia_store::backup_records::all_paths`, all statuses),
lists each `backups/<project folder>/` one level deep, and logs one
`logging::backup_orphans` `warn` line with numeric fields only —
`orphan_files`, `orphan_folders`, `unreadable_folders`; no paths and
no folder names, because a folder name carries the project-name slug
(SEC-008). The line is emitted when an orphan was counted or a
project folder could not be listed; when nothing was counted but a
folder could not be listed, it carries a distinct message (the two
counts are a lower bound then), while a mixed pass keeps the orphan
message with `unreadable_folders` beside it. A tree with no orphans
and every folder readable logs nothing. The rule the line
belongs to: the user inspects the folder and deletes a file by hand
when its content is not needed; the app never reclaims the space (a
copy with no row may be the only surviving evidence of a file). A
failed records read or an unlistable root degrades to its own `warn`
line and never fails the open; a project folder that cannot be listed
is counted and the readable ones are still judged.

The `settings` table has a typed repository, `eunomia_store::settings`
(spec §6.5, DECISIONS.md D-039): the fourteen §6.5 keys as a
`SettingKey` enum, values validated per key as JSON
(`SettingValue::from_json` — one parse for reads, writes and the
future IPC), §6.5 defaults applied by reads when a row is missing, and
an explicit `StorageError::Settings` when a stored cell is corrupt —
never a silent default (the table is machine-written, unlike the
hand-editable `config.toml`, SYS-012). `default.*` keys are read only
by project creation; changing them never touches existing projects
(DEF-005). The Settings module's IPC commands (T-030,
DECISIONS.md D-055) serve this repository through the `Db::run`
executor: `settings_get` answers the full map in §6.5 table order
(defaults applied), `settings_set` applies a partial update — the
screen's dirty set — atomically in one transaction, validating every
key/value through the store's own parse and rejecting anything
invalid with `E_VALIDATION` naming the key, the sent value and the
reason. The wire DTO stays string-shaped (dotted key + canonical JSON
text; the `details` precedent) — no type duplication, and
`specta/serde_json` stays disabled. Every changed key writes one
`settings.changed` journal entry inside the operation's transaction
(LOG-001…004, D-051), its entity id the dotted key and no value in
the payload. "Applies without a restart" (DEF-001…004) holds by
construction — no layer caches settings, so the next reader (the
`settings_get` round trip today, the future scanner through the same
repository) sees the committed value.

The `action_log` table has the journal repository,
`eunomia_store::action_log` (spec §7.7 LOG-001…005, DECISIONS.md
D-051): a closed `Action` enum mapped member-by-member onto
LOG-001…004's own list, `Level`/`Visibility`/`Outcome` matching the
§6.2 CHECK vocabularies, and a typed `Details` payload (`Bulk`,
`File`, `Failure`) whose fields are numbers, paths and the
shape-validated `FailureCode` newtype — SEC-008 is structural: no
variant of `Details` accepts free text, so instruction content has no
route into the column, and `FailureCode::new` rejects every
instruction-shaped string (the form check against the §10 registry
shape, not the membership — the member list stays in `errors.rs`).
Transactional semantics, resolved explicitly: a successful operation
writes its entry inside the operation's own transaction (the
`settings::set` shape — a rolled-back operation leaves no entry), and
a failed operation's entry is written **after** the rollback, in the
next transaction (fail-then-log: the error entry must survive the
transaction it describes). The sync pipeline's abort entries are this
rule's named family (T-124/D-223): phase 1's free-space tail, phase
2's backup abort and the P3-4 wrapper's corpse cleanup journal the
run's `sync.run_aborted` INSIDE the abort transaction that commits —
the aborting transaction IS the "next transaction" the failed
phase's error claim lands in, so the two rules are one rule, not
opposites. The run's cancel entry is the user-shaped twin of that
family (T-337/D-234): the one cancel check point's stop transaction
journals `sync.run_cancelled` (info/user/skipped, no details — §10
has no code that names a user decision) beside the `aborted` row it
writes, through the same `run_with_mirror` boundary; the D-25 gate's
stop journals nothing (the decline rides no code path — the row is
the queryable truth). The crash form closes the same bracket
(T-371/D-244): the recovery sweep's one transaction journals
`sync.run_interrupted` (info/user/skipped, the `sync_run` entity and
id column, no details — a process death is nobody's decision, so the
D-234 reuse refusals stand: not `aborted`, not `cancelled`, not
`finished`) per corpse run, the corpse ids selected before the bulk
UPDATE and the entries inserted after the row they describe — the
sweep is the crash fact's producer, so both its callers (the `setup`
hook and the recovery reopen tail) behave alike by construction; the
entry is unmirrored, the file log's own `sync_runs_interrupted`
count line staying the death's carrier. With it the invariant "every
`run_started` that reaches a terminal carries exactly one terminal
journal entry" holds for all four terminals
(finish/abort/cancel/interrupt) — the one deliberate exception
staying the D-25 gate's stop, whose bracket alone is the pinned
truth (the decline rides no code path). Reads come in two
seams with two
orderings: `recent` (newest by insert order — journal replay) and
`list` (the Activity window's query, T-027: filters by inclusive
DB-002 date range, project, actions, result and visibility, paginated
with limit/offset plus a filter-matching `total`, ordered `ts DESC,
id DESC` so equal-millisecond entries page deterministically — both
seams fail with `StorageError::ActionLog` on any cell outside its
vocabulary, a non-JSON `details`, a stored `ts` cell outside the
DB-002 shape, or a date bound that is not the exact DB-002 shape;
that shape is the precondition under which text
comparison over `ts` equals chronological comparison, which is what
makes the range filters correct). The `activity_list` command
(§7.10 History module) serves that query through the `Db::run`
executor with LOG-005 enforced at the IPC boundary: user entries by
default, `diagnostic` only on the explicit `include_diagnostic`
request (D-052 records the DTO design). The journal reaches the file
log through one function, `journal_mirror::action_logged`, which owns
the selection policy: an `error` or `warn` row mirrors whatever its
visibility (an `info` row whose result is an error included), a
diagnostic `info` mirrors, and the one shape that does not is an
`info` + `user` + non-error row — the Activity window's own data,
already in the database journal. The payload is codes and ids only
(the policy reasoning lives with the function). The WHEN is
commit-aware (T-324/D-228): a journaling operation records each entry
it inserts into a `journal_mirror::MirrorBuffer` handed to it by
`Db::run_with_mirror`, and the executor flushes the buffer only
after the transaction commits — a rollback erases the mirror lines
with their rows, and a busy retry's fresh buffer keeps the count at
one line per committed row (D-051's journal semantics extended to the
journal's file-log echo; the acceptance tests in `db_tests.rs` pin
all three halves). LOG-006's retention/cleanup
lives in the same module since T-029: `cleanup(conn, limits, now)`
enforces the §6.4 "Log and runs" row over the caller's transaction
(see the Database section above for the full semantics and the
startup wiring). The first producer is wired (T-030): `settings_set`
writes its `settings.changed` entries through the journal writers'
`info_user_ok` shape (T-638) over the shared `journal_and_record`
pair inside the operation's transaction (T-391)
and records them into its mirror buffer (a
no-op flush for the info+user+ok shape, per
the policy above); the fail-then-log half stays with the first
operation that fails after writing — its error entry rides the next
transaction that commits, whose own buffer flushes by the same rule.

## Config

Configuration format is TOML (serde + `toml`), per DECISIONS.md D-001.
At startup, right after the data-directory layout and before logging and
the database are set up (spec 5.8, SYS-011), the `setup` hook calls
`src-tauri/src/config.rs` (`load_or_create`): a missing `config.toml` is
created with the pinned default content (`log_level = "info"`) — staged
in a `.tmp` sibling renamed into place, so a crash mid-write cannot tear
the file — and an existing file is parsed and **never rewritten**: a
broken TOML, invalid UTF-8 bytes or an invalid `log_level` fall back to
in-memory defaults with a warning and the app still starts (SYS-012),
unknown keys are ignored with a warning naming the key (manual diff of
the parsed `toml::Value`'s top-level keys against the `KNOWN_KEYS` list
— no `serde_ignored` dependency), and only an unreadable/unwritable file
aborts the launch like the layout step does (DECISIONS.md D-028).
Warnings come back as a `Vec<String>` from the seam (the config runs
before any log subscriber exists, SYS-011) and are re-emitted into the
tracing file log after logging initializes; the config itself
is published as managed state, and the logging step reads it via
`app.state::<AppConfig>()` to filter the log — applying `log_level` to
the log output (DECISIONS.md D-029). The
startup wiring is pinned by a `config_tests.rs` text pin (layout →
config → `app.manage` → level → logging → guard → warnings); the seam
behavior is unit-tested in
`config.rs` over `tempfile` roots. User-managed settings stay in SQLite
(spec 6.5) and no library data is ever written to the file.

## Logging

The app writes its `tracing` file log — `tracing` +
`tracing-subscriber`'s fmt layer over a custom writer of
`src-tauri/src/logging.rs` on `tracing-appender`'s non-blocking worker
thread — wired in `logging.rs` (spec §5.3; see DECISIONS.md for the
dependency entry). The file lands
in `<data dir>/logs/eunomiasync.<UTC-date>.log` on every OS (spec §5.5;
the `app_log_dir()` default is deliberately not used — see the Data
directory section). Rotation is two-triggered (owner ruling
2026-11-21, "5 files × 10 MB ≈ 50 MB max"; T-253 shipped the count
half, T-255 the size half): a new UTC day starts a new file, and a
file that can hold no more than 10 MB rolls into a same-day part
(`eunomiasync.<date>.2.log`, `.3.log`, … — the first file of a day
keeps the exact §5.5 name; the ruling is unsatisfiable without
same-day files, and the §5.5 structure block lists primary shapes
only, the T-024 `pre-recovery-*` precedent — see the DECISIONS.md
T-255 entry). The ruling needed an own writer because
`tracing-appender` 0.2.5 rotates on time only and offers no way to
force a mid-day file switch; the writer also runs the retention:
before every rotation (and at every startup — to five when today's
file already exists, to four when it is about to be created) it
prunes the oldest
files beyond **five**, ordering by the (date, part) stamps parsed from
the file names — never mtime — and never touching a file whose name is
not its own canonical grammar. Restarts are idempotent: today's
highest existing part is continued at its true length, and a part
already at the cap rolls on its first write. The maximum level comes
from `config.toml`'s
`log_level` (SYS-012), applied by initializing the subscriber _after_
the config is loaded (SYS-011) — `app.state::<AppConfig>()` is the seam
that hands the level over (D-029). The writer guard is kept alive as
managed state so the non-blocking writer never shuts down early; tauri
exits the process without dropping managed state, so what persists log
lines is the writer thread's per-batch flushing (only lines queued in
the final moments of the process can be lost).

Failure policy: logging is diagnostics, so a broken log file (read-only
directory, full disk) never aborts the launch — `logging::init` degrades
to a stderr subscriber with the same level filter and logs one `error`
event naming the failing path. Both subscribers are built with
`log_internal_errors(false)`: the fmt layer's default writer-error
fallback is an `eprintln!` of its own, which panics on an unusable
stderr (a Windows GUI release build has none) — and the workspace's
`panic = "abort"` would turn that into a process abort; a log line that
cannot be written is dropped instead. The same policy governs the
writer's rotation mid-run: a prune that cannot read or delete, or a
next part file that cannot be opened, is reported once through the
facade and then ignored — the writer keeps writing into the current
file (the 10 MB cap is exceeded, never the launch) and retries every
following write, so a healed disk heals the log. This is deliberately
weaker than the layout/config abort policy (D-027/D-028): those guard
data the app cannot run without. Taking the rolling appender out of
the path (T-255) also retired its `eprintln!`-on-failure sites — the
Windows GUI abort exposure D-129 flagged; the crate's one remaining
`eprintln!` (the worker's final flush at guard-drop shutdown) is
unreachable in the app, which never drops the guard, and every
workspace crate's production code is kept `eprintln!`-free by the
workspace-level clippy gate (`[workspace.lints.clippy]`
`print_stderr`/`print_stdout` in the root `Cargo.toml`, inherited by
each member manifest).

SEC-008 is enforced structurally: every tracing event of the app is
constructed in `logging.rs` from typed parameters (paths, operation
codes, numeric IDs) — the event macros and `#[instrument]` are banned
everywhere else by a `config_tests.rs` text pin, no facade signature
outside the sanctioned, reason-recorded list takes a free-text
`&str`/`String` payload parameter (a second pin beside the macro ban,
D-553: the sync edges take closed enums — the store's
`VerdictMessage`/`AbortDetails` and the facade's
`RetentionLine`/`JournalLine` — and the §10 codes travel as
`ErrorCode`), the §10 failure lines' `params` field is a bounded view
(T-661, D-632: the error envelope's interpolation map renders through
`logging.rs`'s private `bounded_params`, every key and value clamped
at D-553's 1024 code points with the cut named — byte-identical below
the cap, bounded above it, whatever the constructors let in), the
§10 lines' `os_message` is clamped at every dynamic producer through
`errors::bounded_os_message` at the same 1024 code points (T-742,
D-669; the `?`-Debug spelling quotes and control-escapes its text),
every §10 path field uses the house path-field spelling: either built by
`logging.rs`'s crate-internal `bounded_path` (quoted, control-escaped and
clamped at 1024 code points, so a raw newline in a path stays one log
line — the 16 edges plus `LogInitError`'s Display; T-742, D-669 — and
the rotation writer's degradation line `log_rotation_failed`; T-763,
D-669), or — the one `E_BACKUP_FAILED` carve-out (D-669) — Debug-quoted
with its value bounded through `bounded_param` at the same 1024 code
points, and
the facade's
`file_event` primitive has no parameter that could carry instruction
text or file content. The primitive is a tested, still-unused facet
(`#[allow(dead_code)]`, the keep ruling D-163): the sync and backup
tasks landed without it — sync journals its file-write outcomes in
the `action_log` journal mirrored commit-aware through the mirror
buffer (D-051/D-228) plus the `sync_*` diagnostic facets, and the
phase-2 backups record
theirs in `backup_records` rows — and the variant library commands
landed the same way (a restore is a row transition journaled as
`Action::VariantRestored`, no target-file write), so the facet's
remaining prospective consumer is the pending producer of a
target-file write outside the sync journal (`backup_restore`/BKP-007);
the first such producer either adopts the primitive or retires it. The
`logging.rs` tests prove the contract end to end: a file event carries
the path and the ID while the operation's instruction text stays out of
the log. One deliberate exception: config warnings may quote the
offending bytes of `config.toml` itself (D-028 — the machine config is
user-written diagnostics input, not library content). When the first
library crate adopts `tracing`, its task must extend this discipline —
the pin already covers `crates/**` and will force that decision.

Honest testing boundaries: the midnight rollover and the global
subscriber install are not unit-testable (the date cannot be moved in a
test; the global default is process-wide and the suite runs in
parallel) — the dated file name, the per-level filtering, the SEC-008
payload, the size-rotation arithmetic (a small-cap seam over the same
production path, plus a real-constants pin that writes past 10 MB and
asserts the parts), the restart idempotency, the prune verdict and the
degradation policy are (driven through a real subscriber over
`tempfile` roots and directly through the writer, asserted by reading
the real files back); the rollover itself, the production path of the
rotation-degradation warn (it fires on the worker thread, where the
tests' thread-local subscriber does not exist) and the file
location on each OS rest on the manual smoke run — the steps live in
`docs/manual-smoke.md`. A Windows GUI
smoke should confirm: a normal session logs into
`logs/eunomiasync.<date>.log` and rolls into `.2.log` parts past 10 MB
with at most five files total; a read-only `logs/` directory starts
the app in the stderr degradation without aborting; a locked log file
does not crash the prune.

## Watcher

File watching uses `notify` with debouncing through `notify-debouncer-full`
(DECISIONS.md D-004, D-137). Scope: the target files of active, available
projects, display-only — external edits are shown in the UI and overwritten
by the next sync (spec 5.7); a watch event never writes a file. The mechanic
half lives in `eunomia-fs` (`watcher`: one debounced, non-recursive parent-
directory watch per set of target files, name-filtered — the inode-trap
rationale in the module docs), the semantic half in `src-tauri`
(`file_watch`: the SYS-008 re-read-and-compare verdicts behind the
`state://file-changed` event; subscriptions refresh at startup, on
availability events, through the after-sync trigger the sync pipeline
pushes FIRE-AND-FORGET (T-589/D-532: the run row is terminal and the
SYS-004 flag released before it, so the sync's answer never waits on
the watch service — a wedged pass degrades silently, and a failed
pass is the service's own §10 line), and through the BOUNDED awaited
seam after the project
mutations that change the watched set — a wait budget (10 s,
D-156) so the watch pass can no longer hang an interactive answer
on a stuck mount; the mutation flow's own older probe/canonicalize
exposure stays D-144's recorded boundary;
`project_add_manual`'s committed arm today,
the scheme/name/archive/restore commands as they land, D-144; the
watch read itself is gated — a refused resolution is never read
through, a non-regular entry never opened, and a file above a
16 MiB cap never read whole (T-589/D-532, the entry-kind verdict
living in `eunomia-fs`'s `resolve_target_path`); the
verdicts are readable by any caller through the `projects_list`
column carrier). The availability events those subscriptions re-arm
on cannot themselves go silent from one dead mount: since T-606
(D-576) every recheck probes each project's folder on its own task
under a per-project budget (10 s, the D-156/D-575 mechanism), so a
folder whose probe never answers degrades to the `probe_timed_out`
verdict — the other projects keep their events, the pass completes,
and the in-flight slot that coalesces focus storms is released in
bounded time instead of being held forever by the hung pass (the
2026-12-10 audit's part-5 P2). The debounced pass itself carries a healing half
(T-607/D-581): a partial pass whose affected root is unavailable
at pass time schedules ONE delayed (2 s) fire-and-forget full
pass, and if the root is back by then the full pass's unconditional
`set_files` re-arm and re-read un-freeze the verdict without
waiting for a focus or sync anchor (one shot: a root still gone at
the follow-up pass waits for the next anchor). The trigger needs a
watched-name event meeting the unprobing root — a missing `.git`
entry, a folder replaced by a file — while the whole-DIRECTORY
deletion (the fast-recreate-before-the-pass fast-clone shape
included, where the signal's own full pass re-arms the recreated
root and re-reads it without waiting for an anchor) is served by
the watcher's own dir-removal signal since T-695 (D-635): the
`DirRemoved` event, delivered where the backend reports the watched
directory's own removal (inotify's directory-level `Remove`,
FSEvents), and on Windows — whose backend unwatches a deleted
directory without emitting an event — translated since D-641 from
the children's own removals (a watched name's removal whose parent
is gone at flush time becomes the same signal). Two Windows
residuals stay on this D-581 partial-skip/anchor path: a directory
deleted and recreated inside the debounce window reads alive at
flush time (ordinary watched-name events, no signal), and a
deletion whose flush batch carries no watched-name removal delivers
nothing at all (the backend's unwatch is silent, nothing to probe).
On Linux, the
`fs.inotify.max_user_watches` limit must be
respected: an event-queue overflow degrades to one full re-check
through the `Backend` event (SYS-010), while a REFUSED watch (an
unwatchable root, the watch limit itself, or a refused re-arm the
backend's refusal class proves fatal to the watch — D-148's liveness
attribute) leaves the file unwatched — silently for events, but
recorded per full pass as the wanted-but-unwatched set WITH the
refusal class that explains each entry (`set_files`'s own return
value, D-155, D-541): a non-empty changed recording warns once
through the facade
(`logging::file_watch_refused`, one line per degradation episode
with the per-class counts), and the SYS-010 non-blocking notice is
a poll — the `unwatched_reason` field on the `projects_list`
carrier, `None` for watched/archived/unavailable rows, never an
event (D-137's P2-4 loop ruling); neither case ever crashes. The
watcher's other diagnostic edges — the init-failure warn, the
missing-state error (T-765/D-662's P3-3 follow-up:
`logging::file_watch_state_missing` for the three entry points that
resolve the managed state through `SessionState::missing` without
awaiting a caller — the service task start, the availability listener
and the after-sync seam — whose line says no pass ran and the trigger
was skipped), the pass-failure error (`logging::file_watch_pass_failed`
for fire-and-forget triggers, the after-sync permit included since
T-589, when a pass actually ran and failed; an awaited failure's line
is the caller's) and the emit-failure warn — flow
through the same facade (D-155).

## Updater

Auto-updates use `tauri-plugin-updater`, wired in `src-tauri/src/lib.rs`
(DECISIONS.md D-005, D-023, D-229). The plugin initializes from the live
`plugins.updater` section of `tauri.conf.json`: the embedded minisign
public key of the production signing pair (T-229, D-484) — its
password-protected private half lives outside the repository (SEC-011)
in the CI secrets and the owner's offline backup, and everything about
the key's life (generation, CI wiring, rotation, backup) is documented
in `docs/release-keys.md` — and the single endpoint of the app's one
update channel,
`stable`: GitHub Releases `latest.json` under the REL-004 repository.
`src-tauri/src/updater.rs` owns the channel/endpoint truth (the config
is pinned to it by `config_tests.rs`) and is the module the updater
commands land in — the app's only network-adjacent module (NFR-013).
`update_check` (T-134, §7.10 System module) landed there: UPD-002's
on-demand half (the About window's button) answering the announced
version and the manifest's notes (the change list, REL-002) plus the
running version, and UPD-001's startup half as the session tail's last
step — spawned, never awaited, gated by §6.5's `update.check_on_start`
read through the managed database. The startup task publishes its
`notStarted` / `checking` / `disabled` / `completed` / `failed` /
`cancelled` state in session memory; `update_startup_status` (T-372)
reads it without a plugin lookup or network request, so a late About
window sees the verdict without re-asking the feed. A failed check is
the §10 `E_UPDATE_FAILED` envelope (empty params, the plugin's
diagnostic in `details`): the command answers it, the startup spawn
logs and publishes it, and the app continues — exactly the row's
"update not installed; work continues". `update_cancel` (T-372)
aborts the spawned check tasks through their published tokens; an
idle cancel is a no-op, and the confirmed install is deliberately not
in that cancellation set. No signature verification happens at check
time (the plugin verifies at download/install); `update_install` (T-135)
makes confirmation an explicit IPC outcome, checks `sync_running` before
anything else, and invokes the verifying installer only after the
artifact buffer passes. The manifest request keeps its 30-second
budget; the artifact has a separate 15-minute total request budget,
injected into the install seam and proven by a short-timeout loopback
stall test. Three updater residuals are accepted and recorded (D-623,
T-628; the release form lives in `docs/release-checklist.md`): the
plugin buffers the whole artifact before verifying it, so the
15-minute request budget is the only bound — a tampered feed can
exhaust process memory before the signature check, and nothing
installs before verification; the manifest's notes/version are
unsigned display text at check time, bounded at the `check_release`
boundary (D-622: notes 16,384 code points truncated with the count
named, version at the 64-code-point echo cap) but unauthenticated as
content; and the deb path of a confirmed install may request elevation
through `pkexec`/`sudo` inside the plugin — the SEC-012 exception the
owner accepted on 2026-12-13 (the AppImage path never elevates).
Because the plugin's `UpdaterState` is
private and `UpdaterExt` panics on its absence, the `setup` hook
manages an app-side `PluginLive` witness the command and the startup
spawn probe first — mock-runtime harnesses genuinely run without the
plugin (a `mock_context` app cannot initialize it), and the probe
keeps them panic-free with a typed refusal instead.
Artifact signature
verification is structural in the plugin and no configuration switch
can skip it (UPD-003): `Update::install` verifies the bytes before
installing them, and `Update::download` verifies the fully assembled
buffer before returning it — the download progress callback, however,
observes chunks before verification, so the install seam uses no-op
callbacks and trusts only the returned buffer. The app's own
code contains no network code at all — the only HTTP client is the
plugin's own, reached through `UpdaterExt` from the updater module,
pinned by a `config_tests.rs` source scan (NFR-012); the manifest
request is a GET of the fixed URL (no placeholders, no query), so no
project or instruction data enters it (NFR-013) — the plugin sends
only its own fixed transport metadata (`Accept`, its versioned
user-agent). The substituted-endpoint tests of `updater_tests.rs`
drive the plugin's HTTP path against a loopback server through the
plugin's own `UpdaterBuilder::endpoints` override — the app's
configuration is never touched and no test contacts the real feed.
The webview has no path to the release feed (no updater
permission, no network CSP source). The updater is part of the MVP
scope (spec 7.9).

## Testing strategy

| Level       | Scope                                                                                                                                      | Tooling / command                                                                                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit        | Rust crates and Vue components                                                                                                             | `cargo test --workspace` / `pnpm run test` (Vitest)                                                                                                             |
| Integration | `eunomia-store` storage & migrations                                                                                                       | `cargo test -p eunomia-store` (in-memory + file DB)                                                                                                             |
| API         | Tauri runtime behavior (updater init, wiring)                                                                                              | `cargo test -p eunomia-sync` (`tauri::test` mocks)                                                                                                              |
| Executor    | DB transaction/rollback/runtime paths                                                                                                      | `cargo test -p eunomia-sync` (`db_tests.rs`)                                                                                                                    |
| Load        | Spec §12.2 budgets on generated data (seven rows: build, dirty, toggle, sync pipeline, scan walk, startup share, RSS; set L today; M open) | `cargo bench -p eunomia-load` (criterion, D-135/D-159) + `scripts/measure-startup.sh` (startup + RSS, T-140; the in-CI half is `startup_tests.rs`'s Linux test) |
| E2E         | Browser scenarios against Vite server                                                                                                      | `pnpm run e2e` (Playwright, DECISIONS.md D-007)                                                                                                                 |
| Smoke       | App builds on all three platforms                                                                                                          | CI `build` matrix: `tauri build --debug --no-bundle`                                                                                                            |

## CI

GitHub Actions workflow (`.github/workflows/ci.yml`) runs seventeen jobs
(DECISIONS.md D-060, D-074, D-168, D-486):

- **lint** — `cargo fmt --check`, `cargo clippy -D warnings`, ESLint,
  Prettier, TypeScript, the workflow lint (actionlint) and the unit
  tests of the scripts this job itself runs (licenses, actionlint
  delivery, release pipeline — node --test).
- **test-matrix** — `cargo test --workspace` on five OS legs
  (`ubuntu-latest`, `ubuntu-24.04`, `windows-latest`, `macos-15`,
  `macos-15-intel`), `fail-fast: false`; the frontend unit tests
  (Vitest) run on the two Linux legs only (ubuntu-latest and the
  pinned ubuntu-24.04). On the Windows leg a staging step copies the app
  manifest beside every test executable as `<exe>.manifest` — without it
  the manifest-less test harnesses die at load with
  `STATUS_ENTRYPOINT_NOT_FOUND` (D-074; the same note in
  `CONTRIBUTING.md` covers running the tests on a local Windows
  machine).
- **test** — a roll-up gate, not a suite: it fails unless every
  `test-matrix` leg succeeded, keeping the branch-protection context
  literally named `test` stable while the matrix reports one check per
  leg.
- **deny** — `cargo-deny` (licenses, advisories, duplicate crates).
- **e2e** — Playwright against the Vite dev server.
- **build** — `tauri build --debug --no-bundle` on the same five OS
  legs as the test matrix (a compile/link smoke; the macOS legs cover
  both arm64 and x64).
- **package** — `tauri build` (release, bundled) on
  `ubuntu-24.04` (deb + AppImage, the support floor so the artifacts
  install across 24.04→26.04), `macos-15` and `macos-15-intel` (dmg
  for arm64 and x64; the .app rides inside the dmg path), main pushes
  only — the PR cycle keeps the fast build smoke, and every merge
  proves the packages build. The format list lives in
  `tauri.conf.json` `bundle.targets`; the artifacts upload as CI
  artifacts (`if-no-files-found: error`). Installers are unsigned
  (spec §14 P1): the job configures no signing identity or secret,
  and the update-artifact signing seam belongs to the release
  workflow (`.github/workflows/release.yml`, T-234, D-484). Installing
  the artifacts on clean systems is the manual smoke in
  `docs/manual-smoke.md` §17 (spec §15.1's manual-smoke home).

A second workflow, `.github/workflows/release.yml` (T-234, D-514), is
the tag-triggered release pipeline: on a pushed `vX.Y.Z` tag (checked
against the three version manifests and the changelog's released section
before any build) it builds the shipped artifacts on `ubuntu-24.04`,
`macos-15`, `macos-15-intel` and `windows-latest` (the NSIS installer
the package matrix does not build), signs the update artifacts with the
production minisign key (repository secrets — `docs/release-keys.md`),
assembles `latest.json` (the updater's manifest, from the CHANGELOG.md
notes per its documented grammar), and opens a GitHub Release **draft**
with the artifacts and the manifest. A `workflow_dispatch` run without a
tag exercises the pipeline and leaves `latest.json` as a workflow
artifact — on a release-ready tree (a released changelog section
present; the gate fails in seconds otherwise). What the workflow proves
locally (actionlint + the scripts' unit tests) versus what only a real
tag run in CI proves is documented in the workflow file.

A third workflow, `.github/workflows/perf.yml` (T-237, D-527), is the
manual pre-release measurement: a `workflow_dispatch` run of §12.2's
five `cargo bench -p eunomia-load` rows plus the `matrix-scroll-perf`
e2e spec, assembled into one report artifact (the two manual §12.2
rows — startup, memory — are reported as unconfirmed-pending-manual-
verdict, never runner-fabricated). There is no push or tag
trigger on purpose — a measurement run is not a build gate; the run
reddens when a measured row is over budget, and its runner-measured
rows are marked indicative (runner-class): the §12.2 verdict stays the
reference machine's manual run (the workflow header owns this honesty
shape).

A fourth workflow, `.github/workflows/ci-rerun.yml` (T-242, D-078),
auto-heals infrastructure-cancelled CI legs: a `workflow_run` trigger
on a completed CI run of `main` re-runs that run when the strict
cancelled-only discriminator passes — every non-success job has the
`cancelled` conclusion, with one excused case (the `test` roll-up
gate's failure derived from cancelled matrix legs) and a cap of two
auto-reruns per head SHA; real red is never healed. The decision
policy lives in the unit-tested `.github/scripts/ci-rerun/decide.py`,
and `workflow_dispatch` is the manual drill.

## Platform notes

- **Linux:** requires `webkit2gtk-4.1` and other GTK packages
  (see `CONTRIBUTING.md`); the watcher must handle `inotify` watch limits.
- **Windows:** renders through WebView2 (bundled with Windows 10+). The
  application manifest (`src-tauri/windows/app.manifest`, embedded by
  `src-tauri/build.rs` via `WindowsAttributes::app_manifest`) declares
  `longPathAware` (NFR-023) and `requestedExecutionLevel="asInvoker"`
  (SEC-012/NFR-011); long paths additionally require the OS
  `LongPathsEnabled` policy, which the manifest flag alone cannot turn on.
  The custom manifest replaces tauri-build's default wholesale, so it also
  reproduces the default's Common-Controls v6 dependency (needed by the
  dialog plugin). Automated coverage stops at compile+link for the
  application binary itself: `rc.exe` embeds the manifest as opaque bytes
  (no XML validation), and the CI build job never runs the binary — the
  two runtime criteria are verified
  by a manual smoke run: (1) with `LongPathsEnabled=1`, add a project
  whose path exceeds 260 characters and confirm load and save succeed
  (and note the expected failure with the policy off); (2) confirm no UAC
  prompt on launch and that the embedded manifest reports `asInvoker` and
  `longPathAware` (`sigcheck64 -m <exe>` or
  `mt.exe -inputresource:<exe>;#1 -out:manifest.xml`). The CI test
  matrix, however, does exercise manifest loading at runtime on Windows
  — the test executables run with the externally staged v6 manifest
  (D-074), so a manifest regression that breaks process startup is
  caught by the `test-matrix` leg, not only by the manual smoke.
- **macOS:** requires the Xcode Command Line Tools for the Rust/TKG build.
