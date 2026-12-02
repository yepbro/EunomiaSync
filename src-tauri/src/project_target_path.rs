//! The Projects module's `project_target_path` command (spec §7.10,
//! task T-407): the light read that answers ONLY where the project's
//! target file lives — §9.4 phase 1 step 2's spelling — without
//! building any text (§9.2/§9.3 do not run).
//!
//! The consumer is the "Unsynced changes" dialog (MAIN-026): one
//! target path per dirty row, N rows per opening — a fact that used
//! to ride the full [`crate::project_build_preview`] build per row
//! (the §9.2/§9.3 composition over the §9.1 snapshot, the heaviest
//! §7.10 reads) while one row lookup answers it. The answer is the
//! same `target_path` string the preview's answer carries — ONE join
//! spelling (the D-149 one-spelling law): the stored (canonical) root
//! joined with [`eunomia_core::backup_name::target_file_name`]'s
//! scheme file name, as TEXT through phase 0's single spelling
//! ([`crate::sync_phase0::target_path_text`]). No second copy of the
//! join exists anywhere on this path.
//!
//! # Resource posture
//!
//! The read is the row lookup alone —
//! [`eunomia_store::projects::get`] inside one `Db::run` transaction,
//! NOT the §9.1 snapshot (`build_snapshot::read`): the snapshot drags
//! the whole library world — items, assignments, variants — into a
//! read a path-only answer has no use for, and that weight was
//! exactly the card's complaint. Everything else is the preview's own
//! posture (D-240): **no SYS-005 gate** (§5.4's list is the
//! project-*changing* commands; a read during a live sync is safe),
//! **no journal** (reading is not an event, D-051), **no write of any
//! kind**, and recovery mode answers the honest `NoDatabase` fallback
//! through [`managed_db`] like every database read.
//!
//! The refusal is the preview's envelope verbatim: an id no ACTIVE
//! project answers — unknown, or archived since the row rendered — is
//! the typed `E_VALIDATION` naming `project_id`, the caller's id
//! echoed bounded (D-115's cap), decided inside the transaction where
//! the lookup runs. The store's by-id reader serves archived rows
//! too, so the answer's active-only gate is the row's own state
//! checked in the same transaction — the preview's active-list
//! lookup answers the two arms exactly the same way.
//!
//! Failures reach the log through
//! [`logging::project_target_path_failed`] from the first day (§10's
//! every-error rule; the gap `project_get` carried — since closed by
//! T-418/D-370 — is not repeated here); a successful read logs
//! nothing.

use std::path::Path;

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Runtime};

use eunomia_core::backup_name::target_file_name;
use eunomia_store::build_snapshot::{snapshot_base_name, snapshot_scheme};
use eunomia_store::projects::ProjectState;

use crate::commands::{bounded_echo, managed_db, projects_store_to_app_error, rejected_field};
use crate::errors::AppError;
use crate::logging;
use crate::sync_phase0::target_path_text;

/// The `project_target_path` answer (§7.10): where the project's
/// target file lives — the same string
/// [`crate::project_build_preview::BuildPreview`]'s `target_path`
/// field carries, answered without building the content.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct TargetPath {
    /// The target file's path — §9.4 phase 1 step 2's spelling: the
    /// stored (canonical) project root joined with the scheme's file
    /// name, BEFORE any symlink resolution (the command is a read; it
    /// never touches the filesystem). UTF-8 TEXT by construction —
    /// the stored path was validated at its write boundary and the
    /// file name is one of four static ASCII literals.
    pub(crate) target_path: String,
}

/// Answers where the project's target file lives (spec §7.10
/// `project_target_path`, T-407): the §9.4 phase 1 step 2 path — the
/// one join spelling — and nothing else. No §9.2/§9.3 text is built.
///
/// A read: no SYS-005 gate (the `project_build_preview`/`sync_status`
/// posture), no journal, no write of any kind. The one refusal
/// besides the executor's own is the preview's envelope: an id no
/// ACTIVE project answers — unknown, or archived — is the typed
/// `E_VALIDATION` envelope naming `project_id` with the caller's id
/// echoed bounded (D-115's cap), and nothing is looked up further.
/// Recovery mode answers the honest `NoDatabase` fallback.
///
/// Failures reach the log with their §10 code
/// ([`logging::project_target_path_failed`]); a successful read is
/// never journaled and logs nothing (reading is not an event — the
/// `activity_list` rationale).
#[tauri::command]
#[specta::specta]
pub(crate) async fn project_target_path<R: Runtime>(
    app: AppHandle<R>,
    project_id: String,
) -> Result<TargetPath, AppError> {
    project_target_path_impl(app, project_id)
        .await
        .inspect_err(logging::project_target_path_failed)
}

/// The body of [`project_target_path`], split the
/// `project_build_preview` way so the one logging edge covers every
/// failure path — including the id refusal, which fires inside the
/// transaction.
///
/// Complexity over untrusted input: the id is one indexed lookup
/// (the `project_get` shape); the answer is one join of the row's own
/// stored text with a static ASCII literal, copied out as TEXT.
async fn project_target_path_impl<R: Runtime>(
    app: AppHandle<R>,
    project_id: String,
) -> Result<TargetPath, AppError> {
    managed_db(&app)?
        .run(move |tx| {
            // The light lookup the card names: the row alone, not the
            // §9.1 snapshot. The store serves archived rows too, so
            // the state check answers the refusal both ways the
            // preview's active-list lookup answers them — unknown, or
            // archived since the row rendered. The envelope is the
            // preview's verbatim: `project_id`, the caller's id
            // echoed bounded, the class-only reason.
            let project = eunomia_store::projects::get(tx, &project_id)
                .map_err(projects_store_to_app_error)?
                .filter(|row| row.state == ProjectState::Active)
                .ok_or_else(|| {
                    rejected_field(
                        "project_id",
                        &bounded_echo(&project_id),
                        "no active project has this id",
                    )
                })?;
            // The ONE join spelling (D-149): root joined with the
            // scheme's file name — the same two seams
            // `project_build_preview` spells its answer's field with —
            // as TEXT through phase 0's single spelling. The
            // store→core vocabulary mapping is `build_snapshot`'s own
            // (widened, not duplicated); building no text here is the
            // card's whole point.
            let target = Path::new(&project.path).join(target_file_name(
                snapshot_scheme(project.scheme),
                snapshot_base_name(project.base_name),
            ));
            Ok(TargetPath {
                target_path: target_path_text(&target)?,
            })
        })
        .await
}
