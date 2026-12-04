#!/usr/bin/env bash
# The staging helpers of the real-IPC smoke scenarios (T-538; D-472
# reading 5) — sourced by a scenario's `stage` hook, which runs BEFORE
# any launch: it wipes its scratch, prepares throwaway git repos, and
# seeds the database through the repo's own migrations plus INSERT rows.
# The seeded schema is byte-identical to what the app creates on a first
# launch (the same four files, the same user_version), so the app opens
# the world as its own; what a seed staged versus what the UI walked is
# recorded in the scenario's pass lines (rule 11).
#
# Requires the launcher's exported environment (SMOKE_*); runs with no
# DISPLAY — nothing here touches the drivers.

set -euo pipefail

TS="2026-12-04T00:00:00.000Z" # the seed stamp (DB-002's fixed format)

# stage_dirs — (re)create the scratch layout; a stale run's leftovers die.
stage_dirs() {
  rm -rf "$SMOKE_DATA" "$SMOKE_REPOS" "$SMOKE_SHOTS" "$SMOKE_LOGS"
  mkdir -p "$SMOKE_DATA" "$SMOKE_REPOS" "$SMOKE_SHOTS" "$SMOKE_LOGS" \
    "$(dirname "$SMOKE_DB")"
}

# make_repo <path> — the checklist's common preparation: a throwaway
# scheme-A repository, `git init` plus one commit, never a live one.
make_repo() {
  local path=$1
  mkdir -p "$path"
  git -C "$path" init -q -b main
  git -C "$path" -c user.email=smoke@example.com -c user.name=smoke \
    commit -q --allow-empty -m "smoke seed"
}

# apply_migrations — the store's own migration files, in order, then the
# version stamp the migration runner leaves (user_version = the file
# count, storage.rs:89-98's MIGRATIONS length). Applied with the sqlite3
# CLI: statements separated by `;`, no transaction wrapping beyond each
# file's own — the end state equals the app's first-launch schema.
apply_migrations() {
  local file count=0
  for file in "$SMOKE_MIGRATIONS"/*.sql; do
    count=$((count + 1))
  done
  {
    for file in "$SMOKE_MIGRATIONS"/*.sql; do
      cat "$file"
      echo
    done
    echo "PRAGMA user_version = $count;"
  } | sqlite3 "$SMOKE_DB"
  if [[ "$(sqlite3 "$SMOKE_DB" "PRAGMA user_version;")" != "$count" ]]; then
    echo "FAIL: the seeded database is not at user_version $count" >&2
    return 1
  fi
}

# seed_sql <sql-text> — run one batch of INSERT rows against the seeded DB.
seed_sql() {
  sqlite3 "$SMOKE_DB" "$1"
}
