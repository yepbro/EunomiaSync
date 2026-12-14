-- EunomiaSync database schema, version 5 (task T-622).
--
-- Two schema-floors changes from the 2026-12-10 audit (part-3 P3):
--
-- 1. `ix_backup_records_sync_run` on `backup_records(sync_run_id)`.
--    LOG-006's prune (`action_log::cleanup`) deletes `sync_runs` rows
--    beyond the newest 500; the schema's `ON DELETE SET NULL` then runs
--    one UPDATE per deleted parent row, and SQLite compiles that action
--    as a scan of the child table (`fkActionTrigger`, sqlite3.c 3.54.1
--    ~139058) — without an index on `sync_run_id` every deleted run
--    scanned the whole ever-growing `backup_records` table (audit
--    part-3 P3). The index turns the per-row action into an index
--    search (pinned by the EXPLAIN QUERY PLAN test).
--
-- 2. The `*_at ⟺ state` invariant pairs and the `sort_order` floor,
--    service-code invariants until now (`archive`, `restore`, `hide`,
--    … always stamped/cleared the pair atomically): `projects`
--    (`archived_at IS NOT NULL ⟺ state = 'archived'` and
--    `sort_order >= 1` — DB-005's floor twin for the one order column
--    0001 left unguarded), `library_items` (`hidden_at ⟺ state =
--    'hidden'`), `instruction_variants` (`deleted_at ⟺ state =
--    'deleted'`), `sync_runs` (`finished_at IS NOT NULL ⟺ status !=
--    'running'` — the terminal half of the status vocabulary). The
--    `action_log.action`/`entity_type` CHECK from the same audit
--    finding stays OUT: it rebuilds the largest table and gates
--    version-skew handling — an owner decision, not part of this card.
--
-- Mechanism (SQLite cannot ALTER ADD CHECK): the table rebuild of
-- 0003/0004, extended from the leaf child to PARENT tables. 0003/0004
-- renamed only `project_instructions` — nothing referenced it, so the
-- rename was free. Renaming a parent rewrites the referencing FK
-- clauses (SQLite ≥ 3.25 rename semantics), so each rebuilt parent is
-- followed by a rebuild of every table that referenced it — the child
-- rebuild recreates the FK by name against the new parent. Every old
-- table is dropped only once nothing references it, which keeps
-- `DROP TABLE` a plain drop: with `foreign_keys=ON` (D-030, kept
-- throughout, unlike SQLite's own twelve-step `foreign_keys=OFF`
-- recipe) a DROP of a still-referenced parent runs an implicit
-- `DELETE FROM` whose FK actions would fire (RESTRICT fails the drop;
-- SET NULL/CASCADE corrupt) — dropping the renamed parents last,
-- after all children point at the new tables, never reaches that
-- path. Rows copy with explicit column lists inside the one
-- per-migration transaction (rusqlite_migration 2.7 `goto_up`), and
-- the copies run the new CHECKs row by row: a legacy row that
-- violates an invariant fails the migration (the run rolls back, the
-- database stays at v4, UPD-004's copy points at that state) instead
-- of being silently accepted under a floor. Every writer of these
-- columns has stamped and cleared the pair in one statement since the
-- columns landed (`archive`/`restore`, `hide_item`/
-- `restore_item`, `delete_variant`/`restore_variant`,
-- `finish_run`/`abort_run`/`mark_interrupted_runs`), so a v4
-- database written by this app satisfies every new CHECK.
--
-- Indexes belonging to a rebuilt table are dropped with its renamed
-- old copy (a DROP takes the table's indexes with it) and recreated
-- after it: the names (`ix_items_position`, `ux_variant_main`,
-- `ux_variant_name`, `ix_project_instructions_*`,
-- `ix_backup_records_pair_lookup`) are schema-global, so the old copy
-- must be gone before the new table's indexes take their names back.
-- After this file the schema version is 5.

-- projects: the archived_at pair and the sort_order floor.
ALTER TABLE projects RENAME TO projects_v4;

CREATE TABLE projects (
    id                     TEXT PRIMARY KEY,
    path                   TEXT NOT NULL,
    path_key               TEXT NOT NULL UNIQUE,
    name                   TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
    label                  TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 6),
    color                  TEXT NOT NULL,
    description            TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
    state                  TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'archived')),
    added_via              TEXT NOT NULL CHECK (added_via IN ('manual', 'scan')),
    sort_order             INTEGER NOT NULL CHECK (sort_order >= 1),
    scheme                 TEXT NOT NULL CHECK (scheme IN ('A', 'B', 'C')),
    base_name              TEXT NOT NULL CHECK (base_name IN ('AGENTS.md', 'CLAUDE.md')),
    extra_local_enabled    INTEGER NOT NULL DEFAULT 0 CHECK (extra_local_enabled IN (0, 1)),
    extra_local_position   TEXT NOT NULL DEFAULT 'end' CHECK (extra_local_position IN ('start', 'end')),
    extra_project_enabled  INTEGER NOT NULL DEFAULT 0 CHECK (extra_project_enabled IN (0, 1)),
    extra_project_position TEXT NOT NULL DEFAULT 'end' CHECK (extra_project_position IN ('start', 'end')),
    last_synced_at         TEXT,
    last_synced_hash       TEXT,
    created_at             TEXT NOT NULL,
    updated_at             TEXT NOT NULL,
    archived_at            TEXT,
    CHECK ((archived_at IS NOT NULL) = (state = 'archived'))
);

INSERT INTO projects (
    id, path, path_key, name, label, color, description, state, added_via,
    sort_order, scheme, base_name, extra_local_enabled, extra_local_position,
    extra_project_enabled, extra_project_position, last_synced_at,
    last_synced_hash, created_at, updated_at, archived_at
)
SELECT
    id, path, path_key, name, label, color, description, state, added_via,
    sort_order, scheme, base_name, extra_local_enabled, extra_local_position,
    extra_project_enabled, extra_project_position, last_synced_at,
    last_synced_hash, created_at, updated_at, archived_at
FROM projects_v4;

-- library_items: the hidden_at pair.
ALTER TABLE library_items RENAME TO library_items_v4;

CREATE TABLE library_items (
    id            TEXT PRIMARY KEY,
    kind          TEXT NOT NULL CHECK (kind IN ('instruction', 'heading')),
    position      INTEGER NOT NULL CHECK (position >= 1),
    heading_level INTEGER,
    title         TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
    state         TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'hidden')),
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    hidden_at     TEXT,
    CHECK ((kind = 'heading' AND heading_level IS NOT NULL AND heading_level BETWEEN 2 AND 6)
        OR (kind = 'instruction' AND heading_level IS NULL)),
    CHECK (kind = 'instruction' OR state = 'active'),
    CHECK ((hidden_at IS NOT NULL) = (state = 'hidden'))
);

INSERT INTO library_items (
    id, kind, position, heading_level, title, state, created_at, updated_at, hidden_at
)
SELECT
    id, kind, position, heading_level, title, state, created_at, updated_at, hidden_at
FROM library_items_v4;

-- instruction_variants: the deleted_at pair; the FK retargets to the
-- rebuilt library_items (the rename rewrote the old copy's clause).
ALTER TABLE instruction_variants RENAME TO instruction_variants_v4;

CREATE TABLE instruction_variants (
    id             TEXT PRIMARY KEY,
    instruction_id TEXT NOT NULL REFERENCES library_items(id) ON DELETE RESTRICT,
    name           TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
    content        TEXT NOT NULL DEFAULT '' CHECK (length(content) <= 262144),
    is_main        INTEGER NOT NULL DEFAULT 0 CHECK (is_main IN (0, 1)),
    state          TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'deleted')),
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL,
    deleted_at     TEXT,
    UNIQUE (instruction_id, id),
    CHECK ((deleted_at IS NOT NULL) = (state = 'deleted'))
);

INSERT INTO instruction_variants (
    id, instruction_id, name, content, is_main, state, created_at, updated_at, deleted_at
)
SELECT
    id, instruction_id, name, content, is_main, state, created_at, updated_at, deleted_at
FROM instruction_variants_v4;

-- sync_runs: the finished_at ⟺ terminal pair.
ALTER TABLE sync_runs RENAME TO sync_runs_v4;

CREATE TABLE sync_runs (
    id                  TEXT PRIMARY KEY,
    started_at          TEXT NOT NULL,
    finished_at         TEXT,
    status              TEXT NOT NULL CHECK (status IN
        ('running', 'success', 'partial', 'aborted', 'failed', 'interrupted')),
    projects_total      INTEGER NOT NULL DEFAULT 0,
    projects_written    INTEGER NOT NULL DEFAULT 0,
    projects_unchanged  INTEGER NOT NULL DEFAULT 0,
    projects_skipped    INTEGER NOT NULL DEFAULT 0,
    projects_failed     INTEGER NOT NULL DEFAULT 0,
    error_code          TEXT,
    details             TEXT,
    CHECK ((finished_at IS NOT NULL) = (status != 'running'))
);

INSERT INTO sync_runs (
    id, started_at, finished_at, status, projects_total, projects_written,
    projects_unchanged, projects_skipped, projects_failed, error_code, details
)
SELECT
    id, started_at, finished_at, status, projects_total, projects_written,
    projects_unchanged, projects_skipped, projects_failed, error_code, details
FROM sync_runs_v4;

-- project_instructions: unchanged shape (the 0004 DDL verbatim),
-- rebuilt only to retarget its two FK clauses at the new parents.
ALTER TABLE project_instructions RENAME TO project_instructions_v4;

CREATE TABLE project_instructions (
    project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
    instruction_id TEXT NOT NULL REFERENCES library_items(id) ON DELETE RESTRICT,
    variant_id     TEXT,
    custom_text    TEXT CHECK (custom_text IS NULL OR length(custom_text) <= 262144),
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL,
    PRIMARY KEY (project_id, instruction_id),
    FOREIGN KEY (instruction_id, variant_id)
        REFERENCES instruction_variants(instruction_id, id) ON DELETE RESTRICT,
    CHECK ((variant_id IS NOT NULL AND custom_text IS NULL)
        OR (variant_id IS NULL AND custom_text IS NOT NULL)
        OR (variant_id IS NOT NULL AND custom_text IS NOT NULL))
);

INSERT INTO project_instructions (
    project_id, instruction_id, variant_id, custom_text, created_at, updated_at
)
SELECT
    project_id, instruction_id, variant_id, custom_text, created_at, updated_at
FROM project_instructions_v4;

DROP TABLE project_instructions_v4;

CREATE INDEX ix_project_instructions_instruction_id ON project_instructions(instruction_id);
CREATE INDEX ix_project_instructions_variant_id ON project_instructions(variant_id);

-- sync_run_projects: unchanged shape, rebuilt for the same retargeting.
ALTER TABLE sync_run_projects RENAME TO sync_run_projects_v4;

CREATE TABLE sync_run_projects (
    sync_run_id    TEXT NOT NULL REFERENCES sync_runs(id) ON DELETE CASCADE,
    project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
    status         TEXT NOT NULL CHECK (status IN
        ('written', 'unchanged', 'skipped', 'failed', 'not_started')),
    target_path    TEXT,
    build_hash     TEXT,
    error_code     TEXT,
    error_message  TEXT,
    PRIMARY KEY (sync_run_id, project_id)
);

INSERT INTO sync_run_projects (
    sync_run_id, project_id, status, target_path, build_hash, error_code, error_message
)
SELECT
    sync_run_id, project_id, status, target_path, build_hash, error_code, error_message
FROM sync_run_projects_v4;

DROP TABLE sync_run_projects_v4;

-- backup_records: unchanged shape, rebuilt for the same retargeting;
-- its indexes return after the old copy (which still owns the names)
-- drops, and the new sync_run_id index lands with them.
ALTER TABLE backup_records RENAME TO backup_records_v4;

CREATE TABLE backup_records (
    id           TEXT PRIMARY KEY,
    project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
    sync_run_id  TEXT REFERENCES sync_runs(id) ON DELETE SET NULL,
    source_path  TEXT NOT NULL,
    backup_path  TEXT NOT NULL UNIQUE,
    size_bytes   INTEGER NOT NULL,
    sha256       TEXT NOT NULL,
    status       TEXT NOT NULL CHECK (status IN ('ok', 'pruned', 'missing', 'discarded')),
    created_at   TEXT NOT NULL
);

INSERT INTO backup_records (
    id, project_id, sync_run_id, source_path, backup_path, size_bytes, sha256,
    status, created_at
)
SELECT
    id, project_id, sync_run_id, source_path, backup_path, size_bytes, sha256,
    status, created_at
FROM backup_records_v4;

DROP TABLE backup_records_v4;

CREATE INDEX ix_backup_records_pair_lookup
    ON backup_records (project_id, source_path, status, created_at);
CREATE INDEX ix_backup_records_sync_run
    ON backup_records (sync_run_id);

-- The renamed old parents, now referenced by nothing: plain drops
-- (no implicit DELETE, no FK actions), and the index names they
-- still held return to the new tables. Order: each old parent drops
-- only after every old child that referenced it is gone —
-- instruction_variants_v4 before library_items_v4, the old
-- project/sync_run children before their parents (a still-referenced
-- drop would run the implicit DELETE, as above).
DROP TABLE projects_v4;
DROP TABLE instruction_variants_v4;
CREATE UNIQUE INDEX ux_variant_main ON instruction_variants(instruction_id)
    WHERE is_main = 1 AND state = 'active';
CREATE UNIQUE INDEX ux_variant_name ON instruction_variants(instruction_id, name COLLATE NOCASE)
    WHERE state = 'active';
DROP TABLE library_items_v4;
CREATE INDEX ix_items_position ON library_items(position);
DROP TABLE sync_runs_v4;
