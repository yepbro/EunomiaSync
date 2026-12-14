//! Update feed (UPD-003, UPD-006, NFR-012/NFR-013, SEC-004, REL-004;
//! DECISIONS.md D-005, D-023, D-229): the app's one and only network
//! surface, and the module boundary that owns it.
//!
//! What runs where (NFR-012/NFR-013, SEC-004): the HTTP client itself
//! lives *inside* `tauri-plugin-updater` 2.14.1 — `Updater::check` builds
//! a `reqwest` client and GETs the manifest, `Update::download`/`install`
//! fetch and verify the artifact (`updater.rs` of the plugin: the client
//! is constructed in `check`, verification in `verify_signature`). The
//! app's own code never touches a socket or a client crate (pinned by
//! `config_tests.rs`'s network-code scan). The plugin is reached from
//! here — `UpdaterExt::updater()` on the app handle — so every
//! network-touching call site (`update_check`, T-134;
//! `update_install`, T-135) lands in this module, which is what
//! NFR-013's "both run in a separate module" pins. The webview keeps no updater permission
//! (capabilities/default.json, D-024) and no network CSP source
//! (SEC-001: network belongs to Rust).
//!
//! What the request carries (NFR-013): nothing of the app's. The check
//! is a GET of the fixed manifest URL below; the plugin would expand
//! `{{current_version}}`/`{{target}}`/`{{arch}}`/`{{bundle_type}}`
//! placeholders (in the literal and the percent-encoded spelling) if
//! the URL had them (plugin `updater.rs` `check`), but this URL has
//! none — no query parameters, no body, no project or instruction
//! data in either request. The plugin sends only fixed transport
//! metadata of its own (its `Accept` headers and its
//! `tauri-plugin-updater/<version>` user-agent); nothing about this
//! app or its data enters either request.
//!
//! The channel (REL-004): there is exactly one, `stable`. The plugin has
//! no channel mechanism of its own (2.14.1 `Config` has no channel
//! field; the `RemoteRelease` manifest has no `channels` key — verified
//! against the installed sources), so "one channel" is expressed the
//! only way the plugin supports: exactly one endpoint — the stable
//! channel's manifest URL — and nothing that could ever select a second
//! feed. [`UpdateChannel`] is the typed form of that fact; the endpoint
//! itself is carried by `tauri.conf.json` `plugins > updater` (the
//! plugin reads it there at initialization), and this module's
//! [`STABLE_ENDPOINT`] is the single source of truth that the config is
//! pinned to (`updater_tests.rs`).
//!
//! The public key (UPD-003): `tauri.conf.json`'s `pubkey` is the
//! base64-encoded two-line minisign public key (the exact content of
//! the `.key.pub` file `tauri signer generate` writes) — the format the
//! plugin decodes at verification time (`verify_signature`: base64 →
//! string → `minisign_verify::PublicKey::decode`). Artifact signatures
//! cannot be turned off, and no configuration switch skips the check —
//! a valid pubkey in the config is what makes it pass. The exact
//! ordering, which `update_install` preserves:
//! `Update::install` verifies the bytes before installing them;
//! `Update::download` verifies the fully assembled buffer before
//! returning it — but the download progress callback observes chunks
//! BEFORE verification, so callback bytes must be treated as
//! unverified until the buffer passes (round-1 P3-3). The embedded key
//! is the production pair since D-484 (2026-12-04): password-protected,
//! key id `98F2F4FF312CEA01` — the decoded minisign comment of
//! `tauri.conf.json`'s `pubkey`, cross-checked by the release-key pins.
//! D-229's original dev-grade passwordless pair is retired (nothing
//! was ever signed with it). The private half and its password live
//! outside the repository (SEC-011) — the release workflow's secrets
//! and the owner's offline backup; `docs/release-keys.md` is the
//! runbook.
//!
//! T-133 wired the plugin, the key, the endpoint and the channel;
//! T-134 landed the CHECK half — the `update_check` command (§7.10
//! System module, UPD-002's button) and UPD-001's startup half (the
//! spawned session-tail step). T-372 makes that check genuinely
//! cancellable (`update_cancel` aborts the spawned plugin future) and
//! publishes the startup verdict for a network-free
//! `update_startup_status` read. T-135 landed the INSTALL half:
//! `update_install` makes confirmation an explicit command outcome,
//! gates the operation on `sync_running`, re-checks the stable feed,
//! and runs `Update::download`/`install` only after confirmation.
//!
//! Accepted updater residuals (D-623, T-628): (1) the plugin buffers
//! the whole artifact in memory before verifying it — the app's only
//! bound is the 15-minute request budget ([`ARTIFACT_TIMEOUT`]), so a
//! tampered feed can exhaust memory before the signature check runs;
//! nothing installs before verification. (2) The manifest's notes and
//! version are unsigned display text at check time —
//! [`check_release`] bounds their size (D-622), but the content stays
//! unauthenticated until the artifact signature verifies at install.
//! (3) The deb path of a confirmed install may request elevation
//! (`pkexec`/`sudo` inside the plugin, to install a system package) —
//! the SEC-012 exception the owner accepted on 2026-12-13; the
//! AppImage path needs no privilege.

/// The app's single update channel (REL-004: "There is one update
/// channel (stable)").
///
/// One variant on purpose: the channel set is closed at one, and the
/// type says so. The plugin's 2.14.1 API has no channel mechanism (see
/// the module docs), so this type is the app-side truth — when
/// channel-aware logic arrives, it reads the fact from here instead
/// of a bare string. Nothing reads it today: UPD-005's About channel
/// line landed as static catalog text (T-212/D-326 reading 2) and
/// renders a bare locale string, so the only consumers are the test
/// pins.
#[allow(dead_code)]
// constructed only by updater_tests today (the_only_channel_is_stable pin): UPD-005's About channel line landed as static catalog text (T-212/D-326 reading 2) and reads this module not, so no production reader exists — the live pin over the closed one-variant shape is the justification
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum UpdateChannel {
    /// The one channel this app ships: `stable` (REL-004). Its feed is
    /// [`STABLE_ENDPOINT`].
    Stable,
}

impl UpdateChannel {
    /// The channel's name as spec text spells it (UPD-005's "Update
    /// channel: stable" About line; REL-004's channel table row).
    #[allow(dead_code)] // no production caller: pinned by updater_tests.rs (the_only_channel_is_stable); the About channel line landed as static catalog text (T-212/D-326), never a reader of this type
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Stable => "stable",
        }
    }
}

/// The stable channel's update-manifest endpoint (REL-004: repository,
/// releases and updates live at `https://github.com/yepbro/EunomiaSync`).
///
/// `releases/latest/download/latest.json` is GitHub's stable redirect to
/// the newest non-prerelease release's `latest.json` asset — the
/// manifest the T-234 release workflow will publish. The URL carries no
/// placeholders, so the request the plugin sends is exactly this string
/// (no version, target, or arch leaks into it — see the module docs).
///
/// `tauri.conf.json`'s `plugins > updater > endpoints` must list exactly
/// this URL (the plugin reads its endpoints from there, not from here);
/// `config_tests.rs` pins the two against each other, so they cannot
/// drift apart.
#[allow(dead_code)] // the plugin reads the endpoint from tauri.conf.json and no production code reads this constant — it is the module-owned truth the config pin (config_tests.rs) checks the conf's endpoints against; the About line (UPD-005) landed as static catalog text (T-212/D-326) and is not a reader (the pin's dependence is mutation-proven: deleting this constant fails the tests' compilation)
pub(crate) const STABLE_ENDPOINT: &str =
    "https://github.com/yepbro/EunomiaSync/releases/latest/download/latest.json";

// ---- the check half (T-134, UPD-001/UPD-002, §7.10 `update_check`) ----

use std::future::Future;
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_updater::{Update, Updater, UpdaterExt};

use eunomia_store::settings::{self, SettingKey};

use crate::app_support::{bounded_echo, clamp_code_points, managed_db, reject_during_sync};
use crate::db::join_failure_to_app_error;
use crate::errors::{AppError, ErrorCode, ErrorDetails, d037_fallback};
use crate::logging;
use crate::store_errors::{StorageFamily, storage_to_app_error};

/// One completed check's verdict against the stable feed (§7.10 System
/// module; UPD-001/UPD-002), carried by [`UpdateCheckOutcome::Completed`]
/// and [`UpdateStartupStatus::Completed`] in the shape the About window's
/// update card renders.
///
/// The two-value halves (UPD-002: "The result (version chip, change
/// list, 'Download and install') … is shown in About"): `version` is
/// `Some` exactly when [`Self::available`] is `true` — the plugin's
/// `Ok(None)` (up to date) answers the flat "no-update" shape —
/// while `notes` is `Some` only when the ANNOUNCED manifest carried
/// one (a `notes`-less manifest is a legal available answer: `None`
/// is the honest "the release metadata carries no change list",
/// REL-002's notes being a convention the release task publishes,
/// not a plugin contract; an up-to-date answer is always `None`).
/// `current_version` is answered in both arms: the chip's left half
/// ("0.1.0 → 0.2.0") and the up-to-date line both render it, and its
/// one source is `package_info().version` — the same value the
/// plugin's version comparator read (`UpdaterBuilder::new`, 2.14.1
/// `updater.rs`), so the answer cannot disagree with the verdict.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub(crate) struct UpdateCheckResult {
    /// Whether the feed announced a SemVer-greater version (REL-002)
    /// — the chip, the change list and "Download and install" appear
    /// only when this is `true`.
    pub(crate) available: bool,
    /// The running app's version (the chip's left half; the
    /// up-to-date line).
    pub(crate) current_version: String,
    /// The announced version (the chip's right half), `None` when up
    /// to date. Display-only network text, clamped at the check
    /// boundary to D-115's 64-code-point echo cap (D-622).
    pub(crate) version: Option<String>,
    /// The release notes / changelog from the manifest (REL-002:
    /// "Release notes come from `CHANGELOG.md` and are shown in the
    /// update dialog") — the change list. `None` when no update is
    /// available or the manifest carried no `notes`. Unsigned display
    /// text, clamped at the check boundary to 16,384 code points with
    /// the trimmed count named (D-622).
    pub(crate) notes: Option<String>,
}

/// The `update_check` command's terminal answer (T-372, UPD-001): a
/// completed feed verdict or the user's cancellation. Cancellation is a
/// protocol state, never an `E_UPDATE_FAILED` envelope and never a false
/// up-to-date result.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub(crate) enum UpdateCheckOutcome {
    /// The spawned check finished before cancellation won the slot race;
    /// `result` is the same verdict [`check_release`] returns.
    Completed { result: UpdateCheckResult },
    /// `update_cancel` aborted the spawned task while it was live. No
    /// verdict is claimed and no request is retried.
    Cancelled,
}

/// The session's startup-check state (T-372, §7.10
/// `update_startup_status`). A status command is used instead of a
/// fire-and-forget event so an About window opened after the startup tail
/// finished can still read the verdict without another network request.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(tag = "status", rename_all = "camelCase")]
pub(crate) enum UpdateStartupStatus {
    /// No startup task has been admitted in this process yet (also the
    /// plugin-less mock composition, where production's startup step is
    /// deliberately silent).
    NotStarted,
    /// The startup token is published and its gate/check is running.
    Checking,
    /// §6.5's stored `update.check_on_start` value was false: no request
    /// left the app and no verdict exists.
    Disabled,
    /// `update_cancel` aborted the live startup task.
    Cancelled,
    /// The startup check completed; `result.available` distinguishes the
    /// up-to-date and available arms without a second wire vocabulary.
    Completed { result: UpdateCheckResult },
    /// The startup task failed; `error` is the same §10 envelope it logged.
    Failed { error: AppError },
}

/// The `update_install` command's answer (§7.10 System module; UPD-003/
/// UPD-006): confirmation is a protocol state, not an assumed UI side
/// effect, and a successful install is distinct from a stale check that
/// no longer finds an update.
///
/// The wire form follows the `SyncRunOutcome` house shape: one
/// `outcome` discriminator with camelCase variants. The About window
/// shows its confirmation on [`Self::NeedsConfirmation`] and re-calls
/// with `confirmed=true`; [`Self::Installed`] is the only arm that shows
/// "Installed — restart to apply" (UPD-001).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub(crate) enum UpdateInstallOutcome {
    /// `confirmed` was absent or false: no plugin state was touched and
    /// no request left the app. The UI must ask before re-calling.
    NeedsConfirmation,
    /// The signed artifact was downloaded, verified and accepted by the
    /// plugin's platform installer. A restart applies it on Linux/macOS;
    /// Windows follows the plugin's own restart policy.
    Installed,
    /// The post-confirmation re-check found no newer release. Nothing
    /// was downloaded or installed, and the UI must not claim success.
    UpToDate,
}

/// The app-side witness that the updater plugin is live (managed by
/// the `setup` hook, `lib.rs`).
///
/// Why a witness at all: the plugin's `UpdaterState` is a PRIVATE
/// type (2.14.1 `lib.rs`), so app code cannot `try_state` it — and
/// [`UpdaterExt::updater_builder`] calls `Manager::state`, which
/// PANICS on a missing state. The compositions where the state is
/// missing are real: a `mock_context` harness cannot register the
/// plugin AT ALL (tauri initializes a plugin from
/// `plugins.<name>` of the app config — `tauri` 2.12.6 `plugin.rs`
/// `initialize` — and the mock context's empty plugins map
/// deserializes `null` into the updater `Config`, whose `pubkey`
/// field has no serde default; the app build itself fails — verified
/// by `updater_tests`). Every such harness drives the session tail
/// and the commands, so both halves of this module probe the marker
/// BEFORE touching `UpdaterExt`, and the honest answer when it is
/// absent is the typed refusal, never a panic. In production the
/// marker is unreachable-missing by construction: the same builder
/// chain that registers the plugin (`lib.rs`, D-229) runs the hook
/// that manages the marker.
#[derive(Debug, Clone, Copy)]
pub(crate) struct PluginLive;

/// Which live check a cancel token belongs to. There is deliberately no
/// install member: `update_install` owns a separate sync-gated protocol,
/// and cancelling a check must never abort a confirmed installation.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum UpdateCheckKind {
    Startup,
    OnDemand,
}

/// One live check's cancellation handle. The atomic closes the
/// register-before-spawn gap; the callback is the spawned Tauri task's own
/// Tokio abort handle, so cancelling drops the plugin request future rather
/// than waiting for [`REQUEST_TIMEOUT`].
pub(crate) struct UpdateCheckToken {
    kind: UpdateCheckKind,
    cancelled: AtomicBool,
    abort: Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
}

impl UpdateCheckToken {
    fn new(kind: UpdateCheckKind) -> Self {
        Self {
            kind,
            cancelled: AtomicBool::new(false),
            abort: Mutex::new(None),
        }
    }

    /// Attaches the task after spawn. The check and the store happen under
    /// the same mutex the cancel path uses, so a cancel in the publication
    /// gap either sees this callback or is observed here.
    fn attach(&self, handle: &tauri::async_runtime::JoinHandle<()>) {
        let abort = handle.inner().abort_handle();
        let callback: Arc<dyn Fn() + Send + Sync> = Arc::new(move || abort.abort());
        let cancel_now = {
            let mut slot = self
                .abort
                .lock()
                .expect("the update check abort slot must not be poisoned");
            if self.cancelled.load(AtomicOrdering::Acquire) {
                true
            } else {
                *slot = Some(Arc::clone(&callback));
                false
            }
        };
        if cancel_now {
            callback();
        }
    }

    /// The cancel decision's atomic half. `cancel_all` performs this for
    /// every drained token while it still holds the slot mutex, so `finish`
    /// cannot slip between the drain and the latch.
    fn latch(&self) {
        self.cancelled.store(true, AtomicOrdering::Release);
    }

    /// The effect half, invoked only after the slot lock is released.
    fn abort(&self) {
        let callback = self
            .abort
            .lock()
            .expect("the update check abort slot must not be poisoned")
            .clone();
        if let Some(callback) = callback {
            callback();
        }
    }

    fn is_cancelled(&self) -> bool {
        self.cancelled.load(AtomicOrdering::Acquire)
    }
}

#[cfg(test)]
impl UpdateCheckToken {
    /// Deterministic publication-gap witness for `updater_tests`: the task is
    /// held behind a channel, cancelled before attachment, then released.
    pub(crate) fn new_for_test() -> Self {
        Self::new(UpdateCheckKind::OnDemand)
    }

    pub(crate) fn cancel_for_test(&self) {
        self.latch();
        self.abort();
    }

    pub(crate) fn attach_for_test(&self, handle: &tauri::async_runtime::JoinHandle<()>) {
        self.attach(handle);
    }
}

/// The managed set of LIVE update-check tokens (the scan/sync cancel-slot
/// idiom). A set rather than a one-run mutex preserves `update_check`'s
/// existing re-runnable contract and lets the startup check overlap an
/// About check; `update_cancel` drains and aborts all of them.
#[derive(Default)]
pub(crate) struct UpdateCancelSlot {
    tokens: Mutex<Vec<Arc<UpdateCheckToken>>>,
}

impl UpdateCancelSlot {
    pub(crate) fn new() -> Self {
        Self::default()
    }

    /// Publication is the first step of either check, before spawn or any
    /// await. A cancel that arrives before the abort callback is attached
    /// stays latched on the token and is honored by [`UpdateCheckToken::attach`].
    fn publish(&self, kind: UpdateCheckKind) -> Arc<UpdateCheckToken> {
        let token = Arc::new(UpdateCheckToken::new(kind));
        self.tokens
            .lock()
            .expect("the update cancel slot must not be poisoned")
            .push(Arc::clone(&token));
        token
    }

    /// The check's linearization point: after this returns, a cancel sees
    /// no token and is the no-op for an already-finished check.
    fn finish(&self, token: &Arc<UpdateCheckToken>) {
        self.tokens
            .lock()
            .expect("the update cancel slot must not be poisoned")
            .retain(|current| !Arc::ptr_eq(current, token));
    }

    /// Drains AND latches under the lock, then aborts outside it. Latching
    /// before releasing the slot is the cancel/complete linearization: a
    /// task cannot pass `finish` and publish a verdict after this cancel has
    /// won the slot. Returns whether the startup token was among them,
    /// which decides the startup status.
    fn cancel_all(&self) -> bool {
        let tokens = {
            let mut slot = self
                .tokens
                .lock()
                .expect("the update cancel slot must not be poisoned");
            let tokens = std::mem::take(&mut *slot);
            for token in &tokens {
                token.latch();
            }
            tokens
        };
        let mut startup = false;
        for token in tokens {
            startup |= token.kind == UpdateCheckKind::Startup;
            token.abort();
        }
        startup
    }

    /// Test-only observable for "the background work really stopped".
    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.tokens
            .lock()
            .expect("the update cancel slot must not be poisoned")
            .len()
    }
}

/// RAII cleanup for every task exit, including a panic's unwind. Normal
/// completion calls `finish` explicitly before publishing its terminal
/// result; this drop is the idempotent safety net.
struct UpdateCheckLease<R: Runtime> {
    app: AppHandle<R>,
    token: Arc<UpdateCheckToken>,
}

impl<R: Runtime> Drop for UpdateCheckLease<R> {
    fn drop(&mut self) {
        if let Some(slot) = self.app.try_state::<UpdateCancelSlot>() {
            slot.finish(&self.token);
        }
    }
}

/// Managed session memory behind `update_startup_status`. No database and
/// no network: the startup tail publishes the verdict it already obtained.
pub(crate) struct UpdateStartupState {
    status: Mutex<UpdateStartupStatus>,
}

impl UpdateStartupState {
    pub(crate) fn new() -> Self {
        Self {
            status: Mutex::new(UpdateStartupStatus::NotStarted),
        }
    }

    pub(crate) fn set(&self, status: UpdateStartupStatus) {
        *self
            .status
            .lock()
            .expect("the update startup status must not be poisoned") = status;
    }

    fn status(&self) -> UpdateStartupStatus {
        self.status
            .lock()
            .expect("the update startup status must not be poisoned")
            .clone()
    }
}

/// Maps an updater-plugin failure of a check or install onto the §10
/// `E_UPDATE_FAILED` envelope (the row: "No network, or the update
/// signature is invalid" → "Update not installed; work continues").
///
/// Empty params on purpose — the §10 row names no path, project or
/// field for this situation, and the localized message is the same
/// "the update failed, retry later" whatever the transport reason was.
/// The plugin's own `Display` rides `details` as the raw diagnostic
/// (UI-011's collapsed "why"; class-level text of the plugin, never
/// app content — the `opener_error_to_app_error` shape, D-100).
/// `pub(crate)`: the seam's tests pin the envelope directly.
pub(crate) fn updater_error_to_app_error(error: &tauri_plugin_updater::Error) -> AppError {
    let mut app_error = AppError::new(ErrorCode::UpdateFailed);
    app_error.details = Some(ErrorDetails {
        os_code: None,
        os_kind: Some("UpdaterError".to_owned()),
        os_message: Some(error.to_string()),
    });
    app_error
}

/// The not-live composition's refusal: the plugin-liveness marker is
/// missing, so no updater can exist on this app. The code is the
/// update-failure code ("update not installed; work continues" is
/// exactly the effect), with the diagnostic naming the composition;
/// unreachable in production (see [`PluginLive`]).
fn plugin_not_live() -> AppError {
    let mut error = AppError::new(ErrorCode::UpdateFailed);
    error.details = Some(ErrorDetails {
        os_code: None,
        os_kind: Some("UpdaterPluginMissing".to_owned()),
        os_message: Some("the updater plugin is not live on this app".to_owned()),
    });
    error
}

/// The house missing-managed-state refusal (D-037): setup manages both
/// updater states before anything can fail, so absence is a wiring bug,
/// not a user-facing "nothing to cancel" state.
fn updater_state_missing(os_kind: &str, message: &'static str) -> AppError {
    d037_fallback(os_kind, message)
}

/// A spawned check whose response channel closed without a cancel request
/// (a task panic in a debug harness). It remains an updater failure, never
/// a false cancellation or verdict; release builds abort on panic anyway.
fn update_check_task_ended() -> AppError {
    let mut error = AppError::new(ErrorCode::UpdateFailed);
    error.details = Some(ErrorDetails {
        os_code: None,
        os_kind: Some("UpdateCheckTaskEnded".to_owned()),
        os_message: Some("the update check task ended without an answer".to_owned()),
    });
    error
}

/// The app-side bound on ONE manifest request (the round-1 P2-2 fix):
/// the plugin's default is NO timeout ("When it is not set, the
/// requests do not time out", 2.14.1 `UpdaterBuilder::timeout`), so a
/// black-holed route — the offline failure mode a refused connection
/// is not — would leave the on-demand check's promise unbounded and
/// the spawned startup task alive until the OS's own TCP timeout.
/// Thirty seconds comfortably covers one small JSON manifest; a
/// timeout answer is the `E_UPDATE_FAILED` envelope like any other
/// transport failure. The release task may tune the value.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

/// The artifact download's separate total request budget. Reqwest's
/// `ClientBuilder::timeout` covers connection through the end of the
/// response body, so the manifest's 30-second budget cannot be reused:
/// a multi-MiB installer on a slow but healthy link needs far longer.
/// Fifteen minutes covers a large desktop artifact at modest modem
/// speeds while still bounding a black-holed download. The value is
/// passed into [`install_update_with`] explicitly, which lets the
/// loopback stall test prove the bound with a short test-only budget.
const ARTIFACT_TIMEOUT: Duration = Duration::from_secs(15 * 60);

/// The updater for a live plugin, in the plugin's own configuration:
/// [`UpdaterExt::updater_builder`] builds it from the state the
/// plugin's initialization managed — the `tauri.conf.json` endpoints
/// and pubkey (D-229) — with the one app-side addition of
/// [`REQUEST_TIMEOUT`] (the plugin's default is unbounded). The
/// plugin-liveness probe runs FIRST (see [`PluginLive`] for why the
/// probe is not `try_state` on the plugin's state).
/// `pub(crate)`: the startup spawn and both updater commands share this
/// one construction path.
pub(crate) fn live_updater<R: Runtime>(app: &AppHandle<R>) -> Result<Updater, AppError> {
    if app.try_state::<PluginLive>().is_none() {
        return Err(plugin_not_live());
    }
    app.updater_builder()
        .timeout(REQUEST_TIMEOUT)
        .build()
        .map_err(|error| updater_error_to_app_error(&error))
}

/// The release-notes cap at the check boundary (D-622): 16,384 code
/// points — 16× D-553's 1024-code-point builder clamp and more than
/// 11× the largest `CHANGELOG.md` section at the ruling's HEAD, so any
/// realistic single-release notes ride whole while the IPC/UI text is
/// bounded whatever the feed sends.
const NOTES_MAX_CODE_POINTS: usize = 16_384;

/// Bounds manifest notes to [`NOTES_MAX_CODE_POINTS`] code points, the
/// D-115 device at this cap: the first N code points plus the exact
/// count of the rest (`(+N more code points)`), so the cut is visible
/// in the UI rather than silent. Linear in the input length (one
/// count, one take) — the same stated complexity as the house echo
/// helpers (D-622).
fn bounded_notes(notes: &str) -> String {
    clamp_code_points(notes, NOTES_MAX_CODE_POINTS)
}

/// The check itself, over ONE already-built [`Updater`] — the seam
/// the substituted-endpoint tests drive (the plugin's public
/// `UpdaterBuilder::endpoints` override, 2.14.1 `updater.rs`:
/// "overriding the `endpoints` configuration value"; the loopback
/// harness in `updater_tests.rs` builds its updater through it, so no
/// test contacts the real feed, NFR-012).
///
/// What runs where: `updater.check()` is the plugin's one network act
/// of this half — a GET of the manifest, `204 No Content` or a
/// not-newer version answering `Ok(None)`, a transport or parse
/// failure answering `Err` (the last error "when every endpoint
/// failed", 2.14.1 `updater.rs` `check`). NO signature verification
/// happens at check time: the manifest is read for the version and
/// the notes, the signature travels with the answer and is verified
/// only when `Update::download`/`install` run (T-135, D-229's recorded
/// ordering). The version comparison is the plugin's
/// SemVer-greater default (REL-002).
///
/// The current version in the answer comes from the app handle — the
/// same `package_info().version` the plugin's comparator read, so the
/// answer's left chip and the verdict agree by construction.
///
/// The announced version and notes are unsigned network text, so both
/// are clamped here, at the one construction site feeding the
/// on-demand answer, the startup verdict and `update_startup_status`
/// (D-622): the version at D-115's 64-code-point echo cap
/// ([`bounded_echo`]), the notes at [`NOTES_MAX_CODE_POINTS`] with the
/// trimmed count named. The clamp truncates, never refuses — an
/// oversized display text must not suppress the update notification,
/// and the install half re-checks the feed regardless.
pub(crate) async fn check_release<R: Runtime>(
    app: &AppHandle<R>,
    updater: &Updater,
) -> Result<UpdateCheckResult, AppError> {
    match updater.check().await {
        Ok(Some(update)) => Ok(UpdateCheckResult {
            available: true,
            current_version: app.package_info().version.to_string(),
            version: Some(bounded_echo(&update.version)),
            notes: update.body.as_deref().map(bounded_notes),
        }),
        Ok(None) => Ok(UpdateCheckResult {
            available: false,
            current_version: app.package_info().version.to_string(),
            version: None,
            notes: None,
        }),
        Err(error) => Err(updater_error_to_app_error(&error)),
    }
}

/// Downloads one plugin-owned update, verifies its signature, and only
/// then hands the verified bytes to the installer boundary.
///
/// Production passes `Update::install`; the test battery passes a
/// witness so it can prove the ordering without replacing the current
/// executable or launching an OS installer. The download itself is the
/// plugin's real HTTP path and real minisign verification — only the
/// irreversible platform effect is substituted.
///
/// The no-op callbacks are deliberate: the plugin reports chunks BEFORE
/// it verifies the assembled buffer, so no callback byte is trusted or
/// consumed here (D-245). The returned buffer has passed verification;
/// the production installer verifies it once more inside the plugin.
///
/// What runs where: the download is async network I/O (the plugin's
/// reqwest future) on the async workers; the INSTALL call is blocking
/// work of unbounded duration and runs in ONE
/// [`tauri::async_runtime::spawn_blocking`] hop on the blocking pool
/// (SYS-001, T-627) — the AppImage arm is a rename plus a write, and
/// the deb arm escalates through `pkexec`/`zenity`/`sudo`, waiting out
/// a privilege dialog for as long as the user keeps it open (2.14.1
/// `updater.rs:1375-1412`), so the caller's async worker would be
/// parked for that whole span. That is why the witness bound carries
/// `Send + 'static`: the witness (like the plugin's installer) moves
/// onto the blocking pool, and the borrowed captures the test battery
/// used before T-627 became owned ones.
///
/// # Errors
///
/// Maps a transport, signature or installer failure to the §10
/// `E_UPDATE_FAILED` envelope; the blocking hop's join failure maps
/// through [`db::join_failure_to_app_error`] (the panic/cancellation
/// fallback). The installer is not called when download or
/// verification fails.
pub(crate) async fn install_update_with<F>(
    mut update: Update,
    timeout: Duration,
    install: F,
) -> Result<(), AppError>
where
    F: FnOnce(&Update, &[u8]) -> Result<(), tauri_plugin_updater::Error> + Send + 'static,
{
    // `UpdaterBuilder::timeout` currently does not propagate into the
    // `Update` returned by `check` (2.14.1 `update_from_release` stores
    // `timeout: None`), so the artifact request needs the bound here too.
    update.timeout = Some(timeout);
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|error| updater_error_to_app_error(&error))?;
    tauri::async_runtime::spawn_blocking(move || install(&update, &bytes))
        .await
        .map_err(join_failure_to_app_error)?
        .map_err(|error| updater_error_to_app_error(&error))
}

/// The confirmed install half over one already-built [`Updater`]: a
/// fresh stable-feed check, then the verified download/install seam.
///
/// Re-checking is intentional: the frontend supplies no URL, signature,
/// version or path, and a release may have changed since the About card
/// was rendered. `Ok(None)` is the honest `UpToDate` outcome, never a
/// false "Installed" answer. The installer boundary is explicit so the
/// complete check → download → verify → install composition can be
/// driven with a witness without replacing the test executable.
///
/// # Errors
///
/// Returns `E_UPDATE_FAILED` for a failed check, download, signature
/// verification or platform installation; the blocking hop's join
/// failure maps through [`join_failure_to_app_error`] (the
/// panic/cancellation fallback).
pub(crate) async fn install_release_with<F>(
    updater: &Updater,
    install: F,
) -> Result<UpdateInstallOutcome, AppError>
where
    F: FnOnce(&Update, &[u8]) -> Result<(), tauri_plugin_updater::Error> + Send + 'static,
{
    let Some(update) = updater
        .check()
        .await
        .map_err(|error| updater_error_to_app_error(&error))?
    else {
        return Ok(UpdateInstallOutcome::UpToDate);
    };
    install_update_with(update, ARTIFACT_TIMEOUT, install).await?;
    Ok(UpdateInstallOutcome::Installed)
}

/// Production's installer adapter: the plugin verifies the downloaded
/// bytes again and performs the platform installation. The installer
/// itself runs on the blocking pool ([`install_update_with`]'s
/// spawn_blocking hop — SYS-001, T-627), never on an async worker.
pub(crate) async fn install_release(updater: &Updater) -> Result<UpdateInstallOutcome, AppError> {
    install_release_with(updater, |update, bytes| update.install(bytes)).await
}

/// UPD-002's on-demand half — the "Check for updates" button's command
/// (§7.10 System module `update_check`): one check against the stable
/// feed through the plugin's own configuration, answering the version
/// and the changelog from the release metadata for the About window's
/// update card.
///
/// The check runs in a spawned task whose token is published BEFORE
/// spawn. `update_cancel` can therefore abort the actual plugin future;
/// dropping this IPC answer is no longer the cancellation mechanism. The
/// command answers [`UpdateCheckOutcome::Cancelled`] when cancellation
/// wins, never an error envelope or a fabricated up-to-date verdict.
///
/// No database, no journal: the check touches nothing stored (the
/// request carries nothing of the app's, NFR-013), so there is no
/// `LOG-001` event for it and a successful check logs no routine line
/// (the `app_info` posture — a fact answer is not an event). A
/// failure reaches the log with its §10 code through
/// [`logging::update_check_failed`] — §10's every-error rule — and the
/// command still ANSWERS (the typed `Err`): UPD-001's "no network →
/// `E_UPDATE_FAILED` … work continues" is this envelope, the app
/// unaffected beyond the answer.
#[tauri::command]
#[specta::specta]
pub(crate) async fn update_check<R: Runtime>(
    app: AppHandle<R>,
) -> Result<UpdateCheckOutcome, AppError> {
    let check_app = app.clone();
    update_check_with(&app, async move {
        let updater = live_updater(&check_app)?;
        check_release(&check_app, &updater).await
    })
    .await
    .inspect_err(logging::update_check_failed)
}

/// The cancellable check body over an injected future. Production passes
/// `live_updater` → [`check_release`]; tests pass the same check over a
/// substituted endpoint (or a deterministic pending future). The token is
/// published before spawn, and the task unregisters it before sending the
/// terminal answer — the cancel/complete race's linearization point.
pub(crate) async fn update_check_with<R, F>(
    app: &AppHandle<R>,
    check: F,
) -> Result<UpdateCheckOutcome, AppError>
where
    R: Runtime,
    F: Future<Output = Result<UpdateCheckResult, AppError>> + Send + 'static,
{
    let token = match app.try_state::<UpdateCancelSlot>() {
        Some(slot) => slot.publish(UpdateCheckKind::OnDemand),
        None => {
            return Err(updater_state_missing(
                "UpdateCancelSlotMissing",
                "the update cancel slot was not managed at startup",
            ));
        }
    };
    let (answer_tx, mut answer_rx) = tokio::sync::mpsc::channel(1);
    let task_app = app.clone();
    let task_token = Arc::clone(&token);
    let handle = tauri::async_runtime::spawn(async move {
        let _lease = UpdateCheckLease {
            app: task_app.clone(),
            token: Arc::clone(&task_token),
        };
        let answer = if task_token.is_cancelled() {
            None
        } else {
            Some(check.await)
        };
        if let Some(slot) = task_app.try_state::<UpdateCancelSlot>() {
            slot.finish(&task_token);
        }
        if !task_token.is_cancelled()
            && let Some(answer) = answer
        {
            let _ = answer_tx.send(answer).await;
        }
    });
    token.attach(&handle);
    // Tauri's JoinHandle detaches on drop (Tokio semantics); the token's
    // abort callback, not this handle, owns cancellation.
    drop(handle);

    match answer_rx.recv().await {
        Some(result) => Ok(UpdateCheckOutcome::Completed { result: result? }),
        None if token.is_cancelled() => Ok(UpdateCheckOutcome::Cancelled),
        None => Err(update_check_task_ended()),
    }
}

/// UPD-001's backend cancellation surface (§7.10 `update_cancel`): aborts
/// every live check task and answers the scan_cancel-style idempotent
/// `Ok(())`. With no check live nothing is latched, so a stale window close
/// cannot turn into an error or cancel a later check.
///
/// No SYS-005 gate and no database: cancellation mutates no stored state.
/// The confirmed install protocol is deliberately outside this slot.
#[tauri::command]
#[specta::specta]
pub(crate) async fn update_cancel<R: Runtime>(app: AppHandle<R>) -> Result<(), AppError> {
    async {
        let startup = app.try_state::<UpdateStartupState>().ok_or_else(|| {
            updater_state_missing(
                "UpdateStartupStateMissing",
                "the update startup status was not managed at startup",
            )
        })?;
        let slot = app.try_state::<UpdateCancelSlot>().ok_or_else(|| {
            updater_state_missing(
                "UpdateCancelSlotMissing",
                "the update cancel slot was not managed at startup",
            )
        })?;
        if slot.cancel_all() {
            startup.set(UpdateStartupStatus::Cancelled);
        }
        Ok(())
    }
    .await
    .inspect_err(logging::update_cancel_failed)
}

/// Reads the startup verdict already obtained by the session tail
/// (§7.10 `update_startup_status`). This command performs no plugin lookup,
/// database read or network request, so About can render a badge without
/// re-asking the feed.
#[tauri::command]
#[specta::specta]
pub(crate) async fn update_startup_status<R: Runtime>(
    app: AppHandle<R>,
) -> Result<UpdateStartupStatus, AppError> {
    async {
        let state = app.try_state::<UpdateStartupState>().ok_or_else(|| {
            updater_state_missing(
                "UpdateStartupStateMissing",
                "the update startup status was not managed at startup",
            )
        })?;
        Ok(state.status())
    }
    .await
    .inspect_err(logging::update_status_failed)
}

/// UPD-003/UPD-006's install half — the About window's confirmed
/// "Download and install" command (§7.10 System module).
///
/// The global sync gate is the FIRST act, before confirmation,
/// plugin-liveness probing or network I/O: while a sync holds the flag,
/// the typed `E_SYNC_RUNNING` refusal is the answer whatever the input
/// is (the established SYS-005 gate ordering). Without a sync, an absent
/// or false `confirmed` answers [`UpdateInstallOutcome::NeedsConfirmation`]
/// and starts nothing; only `Some(true)` reaches the plugin.
///
/// No database, journal or frontend-supplied artifact metadata: the
/// command re-checks the configured stable feed and lets the plugin own
/// the URL, signature and verification. Every failure is logged through
/// one facade edge and answered as the typed §10 envelope; the app
/// continues on the error path.
///
/// # Errors
///
/// Returns `E_SYNC_RUNNING` during a sync, or `E_UPDATE_FAILED` when the
/// updater is unavailable, the feed/download fails, the signature is
/// invalid, or the platform installer refuses the verified artifact.
#[tauri::command]
#[specta::specta]
pub(crate) async fn update_install<R: Runtime>(
    app: AppHandle<R>,
    confirmed: Option<bool>,
) -> Result<UpdateInstallOutcome, AppError> {
    update_install_impl(&app, confirmed)
        .await
        .inspect_err(logging::update_install_failed)
}

/// The command body, split so one logging edge covers the sync gate,
/// confirmation, plugin construction, re-check, download and install.
async fn update_install_impl<R: Runtime>(
    app: &AppHandle<R>,
    confirmed: Option<bool>,
) -> Result<UpdateInstallOutcome, AppError> {
    update_install_with(app, confirmed, || async {
        let updater = live_updater(app)?;
        install_release(&updater).await
    })
    .await
}

/// The install command's gate/confirmation body over an injected release
/// future. Production supplies `live_updater` → [`install_release`]; the
/// loopback battery supplies the substituted-endpoint composition. Keeping
/// the gate and the "install is not a check-cancel token" decision in this
/// shared body lets the D-245 exclusion test drive the real command path.
pub(crate) async fn update_install_with<R, F, Fut>(
    app: &AppHandle<R>,
    confirmed: Option<bool>,
    install: F,
) -> Result<UpdateInstallOutcome, AppError>
where
    R: Runtime,
    F: FnOnce() -> Fut,
    Fut: Future<Output = Result<UpdateInstallOutcome, AppError>>,
{
    reject_during_sync(app)?;
    if confirmed != Some(true) {
        return Ok(UpdateInstallOutcome::NeedsConfirmation);
    }
    install().await
}

/// UPD-001's startup half, gated and checked — the awaitable body the
/// session tail spawns and the tests drive. `Ok(None)` is the gate's
/// answer: §6.5's `update.check_on_start` is `false`, nothing ran, no
/// request left the app. `Ok(Some(..))` is one completed check; `Err`
/// is the §10 failure the spawn logs and publishes as its status.
///
/// The gate is read through the managed database — the same state
/// every command reads (the D-239 seam contract: "reading its
/// enablement through the managed database (§6.5's settings, the same
/// state every command reads)") — over the [`crate::db::Db`] executor
/// like every settings read (D-037), so a value the Settings screen
/// just saved is what the next launch's gate reads (§7.2's
/// "applies without a restart" — on the next session, which is the
/// honest limit of a startup gate). The store's §6.5 default (`true`)
/// is the fresh-install gate.
pub(crate) async fn run_startup_check<R: Runtime>(
    app: &AppHandle<R>,
    updater: &Updater,
) -> Result<Option<UpdateCheckResult>, AppError> {
    let database = managed_db(app)?;
    // The gate read through the store's typed accessor (D-537): the
    // key→kind pairing is the store's own rule, refused by the
    // accessor with the one typed `SettingsError::Type` — the corrupt
    // cell and the caller bug surface identically through the shared
    // settings mapper (class-only diagnostic), never a panic, and the
    // startup failure degrades like any logged read failure.
    let enabled = database
        .run(|transaction| {
            settings::get_bool(transaction, SettingKey::UpdateCheckOnStart)
                .map_err(|error| storage_to_app_error(error, StorageFamily::SettingsReads))
        })
        .await?;
    if !enabled {
        return Ok(None);
    }
    check_release(app, updater).await.map(Some)
}

/// The session tail's UPD-001 step (§7.9: "Update check at startup (if
/// turned on in settings)"): SPAWNED, never awaited — a network
/// round-trip on the launch path would breach the same NFR-002 window
/// budget the passes above it are spawned for (D-239's seam contract;
/// §12.2). The returned join handle is the `availability::spawn_recheck`
/// shape: production drops it (the task runs on), nothing waits.
///
/// The plugin-liveness probe runs first (the marker — absent means a
/// harness composition where the plugin cannot exist at all, see
/// [`PluginLive`]; the task returns silently and the status stays
/// `notStarted`). A live task publishes `checking`, runs the configured
/// updater through [`run_startup_check`], and then publishes `disabled`,
/// `completed`, or `failed` in managed memory. Success still logs no
/// routine line; About reads the verdict through
/// [`update_startup_status`] instead of re-asking the feed.
pub(crate) fn spawn_startup_check<R: Runtime>(
    app: AppHandle<R>,
) -> tauri::async_runtime::JoinHandle<()> {
    if app.try_state::<PluginLive>().is_none() {
        return tauri::async_runtime::spawn(async {});
    }
    let check_app = app.clone();
    spawn_startup_check_with(app, async move {
        let updater = live_updater(&check_app)?;
        run_startup_check(&check_app, &updater).await
    })
}

/// The startup spawn over an injected check future. Tests substitute the
/// plugin endpoint here; production's wrapper above supplies the live
/// configuration. Cancellation, status publication, cleanup and logging
/// are shared verbatim.
pub(crate) fn spawn_startup_check_with<R, F>(
    app: AppHandle<R>,
    check: F,
) -> tauri::async_runtime::JoinHandle<()>
where
    R: Runtime,
    F: Future<Output = Result<Option<UpdateCheckResult>, AppError>> + Send + 'static,
{
    let startup = match app.try_state::<UpdateStartupState>() {
        Some(state) => state,
        None => {
            let error = updater_state_missing(
                "UpdateStartupStateMissing",
                "the update startup status was not managed at startup",
            );
            logging::update_check_failed(&error);
            return tauri::async_runtime::spawn(async {});
        }
    };
    let token = match app.try_state::<UpdateCancelSlot>() {
        Some(slot) => slot.publish(UpdateCheckKind::Startup),
        None => {
            let error = updater_state_missing(
                "UpdateCancelSlotMissing",
                "the update cancel slot was not managed at startup",
            );
            startup.set(UpdateStartupStatus::Failed {
                error: error.clone(),
            });
            logging::update_check_failed(&error);
            return tauri::async_runtime::spawn(async {});
        }
    };
    startup.set(UpdateStartupStatus::Checking);
    if token.is_cancelled() {
        // A cancel between publication and the status write won the race;
        // do not overwrite its terminal state with `checking`.
        startup.set(UpdateStartupStatus::Cancelled);
    }
    let task_app = app.clone();
    let task_token = Arc::clone(&token);
    let handle = tauri::async_runtime::spawn(async move {
        let _lease = UpdateCheckLease {
            app: task_app.clone(),
            token: Arc::clone(&task_token),
        };
        let answer = if task_token.is_cancelled() {
            None
        } else {
            Some(check.await)
        };
        if let Some(slot) = task_app.try_state::<UpdateCancelSlot>() {
            slot.finish(&task_token);
        }
        if task_token.is_cancelled() {
            if let Some(startup) = task_app.try_state::<UpdateStartupState>() {
                startup.set(UpdateStartupStatus::Cancelled);
            }
            return;
        }
        match answer {
            Some(Ok(Some(result))) => {
                if let Some(startup) = task_app.try_state::<UpdateStartupState>() {
                    startup.set(UpdateStartupStatus::Completed { result });
                }
            }
            Some(Ok(None)) => {
                if let Some(startup) = task_app.try_state::<UpdateStartupState>() {
                    startup.set(UpdateStartupStatus::Disabled);
                }
            }
            Some(Err(error)) => {
                if let Some(startup) = task_app.try_state::<UpdateStartupState>() {
                    startup.set(UpdateStartupStatus::Failed {
                        error: error.clone(),
                    });
                }
                logging::update_check_failed(&error);
            }
            None => {}
        }
    });
    token.attach(&handle);
    handle
}
