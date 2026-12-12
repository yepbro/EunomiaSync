//! The §9.4 "Closing the window or exiting the app during a sync"
//! machinery (spec §9.4's own paragraph, §9.4 phase 3, §9.5, §7.10's
//! events line and Sync row, §10's pointer; T-123, T-387, T-402; the
//! contract's resolved readings live in DECISIONS.md D-219, D-275 and
//! D-380).
//!
//! §9.4's confirmation guards THREE termination roads, each behind its
//! own interception seam over ONE shared machine (the decision core,
//! the latch, the ask event, the confirm command — T-387's ruling:
//! reuse, never duplicate):
//!
//! - **The window-close road** ([`on_close_requested`]) — the `main`
//!   window's `CloseRequested` event, matched in `lib.rs`'s one
//!   `on_window_event` closure and routed here with the window's
//!   label: with the [`crate::sync::running::SyncRunning`] flag down
//!   the close proceeds UNTOUCHED (§9.4's paragraph begins "during a
//!   sync"); with the flag up the close is PREVENTED (the wiring
//!   calls `api.prevent_close()`) and the
//!   [`SyncCloseConfirmationEvent`] ask is emitted — the dialog is
//!   the unlanded UI wave's half (UI-010's pattern), the event is
//!   this module's contract with it; with the exit already confirmed
//!   ([`SyncCloseState`]'s latch) the close is prevented SILENTLY —
//!   no second ask, the pending exit owns the ending (the process
//!   must survive the wait: the last window's close would end it
//!   mid-wait, defeating exactly what the user confirmed).
//! - **The system-exit road** ([`on_exit_requested`], T-387) — the
//!   event loop's `RunEvent::ExitRequested`, matched in `lib.rs`'s
//!   run-call callback. Routed by the event's `code`: a programmatic
//!   exit (`code: Some` — [`AppHandle::exit`](tauri::AppHandle::exit),
//!   the confirmed flow's OWN ending, and `restart`) proceeds
//!   untouched — holding the machine's own exit would wedge the app
//!   forever, and tauri ignores prevention for restarts anyway; a
//!   user gesture (`code: None`) answers to the SAME shared core as
//!   the close road — pending hold, proceed without a run, the ask
//!   during one — and the wiring calls `api.prevent_exit()` for
//!   every non-`Proceed` answer. The road as tauri 2.12.6 DELIVERS
//!   it, stated honestly (the round-1 review's P1, verified against
//!   the installed sources, D-275): `ExitRequested` is raised for
//!   the last window's destruction (`code: None` — tauri-runtime-wry
//!   2.12.4 `lib.rs:4262-4275`) and for programmatic exits
//!   (`code: Some` — `:4303-4318`), and that is ALL. macOS's Cmd+Q
//!   and Dock Quit — the gesture that motivated the card — never
//!   arrive here: the native `terminate:` selector (the default
//!   menu's Quit item, muda 0.20.0 `platform_impl/macos/mod.rs:944`,
//!   installed by default, tauri 2.12.6 `app.rs:2409-2415`) runs
//!   tao's `applicationWillTerminate:` (tao 0.37.2
//!   `app_delegate.rs:62,131-133` — the delegate implements NO
//!   `applicationShouldTerminate:`) straight into
//!   `LoopDestroyed`/`RunEvent::Exit` (`app_state.rs:271-273`),
//!   bypassing this seam entirely. That half of the widened §9.4 was
//!   recorded UNMET and escalated in D-275, and the owner's ruling
//!   (2026-11-30, option (i)) landed it as the custom Quit-menu road
//!   below — the menu's Cmd+Q and the menu's Quit item now take that
//!   road, while the DOCK's Quit stays on the native `terminate:`
//!   path (the residual this module's docs and the manual smoke list
//!   carry; upstream tracks it as tauri #13778/#9198/#12978). What
//!   this seam guards is the
//!   exit road tauri actually delivers: the belt-and-suspenders
//!   `code: None` arm for a window set emptied by any path (during a
//!   live run the close road holds `main` open, so the common road
//!   into it is an exotic destroy, not a user close — exactly the
//!   case the close seam cannot see), plus the programmatic
//!   discrimination the machine's own ending depends on.
//! - **The custom macOS Quit-menu road** ([`on_quit_menu_item`],
//!   T-402) — the custom Quit item the macOS menu carries in the
//!   native one's place (the wiring builds it in `lib.rs` behind a
//!   `cfg(target_os = "macos")` gate, D-275's owner ruling (i)):
//!   a click or its Cmd+Q key equivalent routes to the seam, which
//!   answers to the SAME shared core — no run and no pending exit
//!   exits immediately through the road's own
//!   [`AppHandle::exit`](tauri::AppHandle::exit) (a `code: Some`
//!   programmatic exit, so it passes the exit road's discrimination
//!   untouched), a live run gets the SAME ask emitted (one dialog,
//!   one confirm command), and a pending exit is absorbed silently
//!   (the confirmed flow owns the ending). The exit is the road's
//!   LAST act, never its first: calling `app_handle.exit()`
//!   unconditionally from the item's handler would race past the
//!   machine — `exit()` arrives as `ExitRequested { code: Some }`,
//!   which the D-275 discrimination ALWAYS lets through, so a
//!   live-sync click would die silently, the very bug the card
//!   names. The residual gap, stated honestly: the DOCK's Quit
//!   (and any other native `terminate:` caller) still bypasses
//!   every seam — upstream tauri #13778/#9198/#12978; the manual
//!   smoke list carries it, and the close/exit roads' pins are
//!   untouched.
//! - **The ask** ([`SyncCloseConfirmationEvent`]) — the spec names
//!   no event (the card: "предложить"); `sync://close-confirmation`
//!   is the proposal, EMPTY payload (`null` on the wire): §9.4,
//!   UI-010 and NFR-021 make the dialog's text static localization
//!   and name no dynamic fact it needs. A refused emission is
//!   display-only degradation ([`logging::
//!   sync_close_confirmation_emit_failed`]): the window stays open
//!   and the user retries the close — the run is unaffected.
//! - **The confirmed exit** ([`sync_confirm_exit`]) — the UI's
//!   answer is a TYPED COMMAND (commands are the only UI→Rust
//!   channel, SEC-001): the first call latches
//!   [`SyncCloseState`], WAITS for the current write through the
//!   managed [`crate::sync::state::SyncWriteGate`] (the in-flight
//!   counter phase 3's per-project guard holds across the §9.5
//!   write AND its verdict/stamp transaction — the DoD's "the file
//!   stamped/verdict recorded" observable), and then exits through
//!   [`ConfirmExitSeams::exit`] — production
//!   [`AppHandle::exit`](tauri::AppHandle::exit), the event-loop
//!   exit path. The wait is BUDGETED (T-605,
//!   [`CONFIRM_EXIT_WAIT_BUDGET`]): §9.5 bounds its ladder's
//!   attempts, not a hung syscall's duration, so a write stuck on a
//!   dead mount (D-156's world) would otherwise park the confirmed
//!   exit forever — past the budget the exit lands without the
//!   write, one warn line through the facade the only diagnostic,
//!   and the mid-write death arm is §9.4's own recovery machinery.
//!   A repeat call converges (one exit); a confirm with
//!   no sync running exits immediately (the user's standing intent —
//!   D-219 point 4): nothing is in flight, so the wait is instant.
//!
//! No SYS-005 gate (the command mutates no project data — the
//! `sync_cancel` posture), no database access (the latch and the
//! gate are the only state read, both managed by `setup` in every
//! mode — the `SessionPaths` posture), and no journal (the §7.7
//! action vocabulary has no member for an exit).
//!
//! The mock runtime boundary, recorded honestly (D-219): the mock
//! runtime delivers no real window events and cannot even construct
//! a `CloseRequested` (its `CloseRequestApi` field is private), so
//! the seam is LABEL-driven — the event matching and
//! `prevent_close` stay in the wiring, marker-pinned by source
//! scans, and the tests here pin the seam's decision table plus the
//! emitted event (the D-025/availability posture). The same holds
//! for the exit road, doubly (T-387): the mock runtime drives no
//! `RunEvent` loop at all, and its `request_exit` — the only way to
//! raise an `ExitRequested` — is `unimplemented!()` (tauri 2.12.6
//! `test/mock_runtime.rs:150-151`), so the exit seam is CODE-driven
//! (the test hands the literal `code`), the run-call arm is
//! marker-pinned by source scans, and the real `AppHandle::exit` is
//! impossible under the mock harness (its `request_exit` is
//! `unimplemented!()`), so the exit is an injected seam the tests
//! record, never a real process exit. The same boundary holds for the
//! quit-menu road, triply (T-402): the mock runtime delivers no menu
//! events either (muda events reach the loop through the proxy
//! `muda::MenuEvent::set_event_handler` installs at build time, tauri
//! 2.12.6 `app.rs:2513-2521`), the menu construction runs through
//! main-thread dispatch the mock loop never serves, and the real exit
//! stays impossible — so the seam is DECISION-driven (the tests drive
//! the states the click reads), the menu build and the run-call arm
//! are marker-pinned by source scans, and the road's exit is the same
//! injected seam the confirm flow's battery records. The quit-menu
//! road adds no IPC surface (no command, no event, no binding — the
//! D-275 zero-surface posture held); `ipc_tests.rs` owns nothing of
//! it, which is why its battery lives here beside the exit road's.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Manager, Runtime};
use tauri_specta::Event;

use crate::errors::{AppError, d037_fallback};
use crate::logging;
use crate::sync::running::SyncRunning;
use crate::sync::state::SyncWriteGate;

/// The window whose close §9.4's paragraph is about — `main`, declared
/// in `tauri.conf.json` from app start (UI-001). This module's own
/// twin of `single_instance.rs`'s constant (that module is
/// `cfg(desktop)`; the close machinery must register on every
/// platform): two constants naming the same declaration, each pinned
/// by its own literal-driven tests. While a sync runs every `main`
/// close attempt is prevented, so `main` stays open for the whole
/// run and no other window can become the last one during it — a
/// non-`main` label (future UI-002 windows) is returned untouched.
const MAIN_WINDOW_LABEL: &str = "main";

/// The id of the custom macOS Quit menu item (T-402, D-275's owner
/// ruling (i)) — the wiring's match key for the item's menu event and
/// the id the item itself is constructed with, ONE constant for both
/// spellings so they cannot drift. Tauri's own internal menu ids
/// carry a `__tauri_` prefix (`WINDOW_SUBMENU_ID`,
/// `HELP_SUBMENU_ID`, tauri 2.12.6 `menu/menu.rs:18-21`); this one
/// carries the app's own prefix instead, namespaced the same way.
/// Every other item of the served menu is either tauri's default
/// (auto-generated muda ids, `util::next_id`, muda
/// `items/predefined.rs:303`) or a predefined item (which emits no
/// event at all, muda `items/predefined.rs:316`), so the id's only
/// event matches are this item's own clicks. Pinned against the
/// recorded literal below, the
/// `the_event_name_is_the_proposed_wire_literal` shape.
pub(crate) const QUIT_MENU_ITEM_ID: &str = "eunomiasync-quit";

/// What the two interception seams decided — the observable seam of
/// the §9.4 guard (the `availability::WindowEventReaction` shape:
/// the reaction value plus the emitted event are what the tests pin;
/// the mock runtime delivers no real close or exit events). The
/// window-close road reads it as [`CloseDecision`] through
/// [`on_close_requested`], the system-exit road through
/// [`on_exit_requested`] as the [`ExitDecision`] alias — one
/// decision table, two names for the two roads' readers. The wiring
/// prevents (the close via `api.prevent_close()`, the exit via
/// `api.prevent_exit()`) for every member but
/// [`CloseDecision::Proceed`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CloseDecision {
    /// No sync runs and no exit is pending: the close proceeds
    /// UNTOUCHED — §9.4's paragraph begins "during a sync", and with
    /// the flag down the default close is exactly what the user
    /// asked for. Nothing was prevented, nothing emitted.
    Proceed,
    /// A sync holds the flag and no exit is pending: the close was
    /// PREVENTED (the wiring's `api.prevent_close()`) and the
    /// [`SyncCloseConfirmationEvent`] ask was emitted — the UI's
    /// dialog (UI-010's pattern, the unlanded UI wave) answers it by
    /// calling [`sync_confirm_exit`] or cancelling UI-side.
    ConfirmationRequested,
    /// The exit is already pending (the user confirmed): the close
    /// was STILL prevented — the process must survive until the
    /// current write finishes, and the last window's close would end
    /// it mid-wait — but SILENTLY: no second ask, no second dialog
    /// (the pending exit owns the ending; D-219 point 7).
    ExitPending,
}

/// The system-exit road's name for [`CloseDecision`] — the same
/// three-outcome table (T-387). The alias exists because the
/// run-call arm must spell its prevent's condition DIFFERENTLY from
/// the close arm: the close machinery's census pins
/// `!= sync::close::CloseDecision::Proceed` at exactly one
/// occurrence in `lib.rs` (the D-219 round-1 P3-3 pin), and the
/// exit arm's own condition is pinned the same way under this
/// spelling — two source-scan pins, one decision table, no third
/// name anywhere. Variant paths resolve through an enum's type
/// alias, so `ExitDecision::Proceed` and `CloseDecision::Proceed`
/// are the same value.
pub(crate) type ExitDecision = CloseDecision;

/// The close-confirmation flow's one-way latch (D-219 point 7): set
/// by the FIRST [`sync_confirm_exit`] call, read by the
/// interception. Once confirmed the app is exiting — the latch never
/// resets, and the state dies with the process (a fresh app starts
/// unlatched, the flag's own posture).
///
/// Managed by `setup` in every mode (recovery included) beside
/// [`SyncRunning`] and the gate, for the same reason they are: the
/// interception must FIND the state before the event loop can serve
/// a close, and in recovery mode no sync can run (phase 0 refuses
/// without a database), so the latch simply stays down there.
#[derive(Debug, Default)]
pub(crate) struct SyncCloseState {
    /// `true` once a confirm was accepted. The swap's Acquire/Release
    /// pair is the flag seam's — no other memory is published through
    /// this latch.
    exit_confirmed: AtomicBool,
}

impl SyncCloseState {
    /// The fresh, unconfirmed state — the state `setup` manages
    /// before anything that could fail. Deliberately not `Default` in
    /// the caller: the constructor names the fresh state in the setup
    /// code.
    pub(crate) fn new() -> Self {
        Self::default()
    }

    /// Takes the latch: `true` iff THIS call is the first confirm
    /// (the caller proceeds to wait and exit), `false` for every
    /// repeat (the converging no-op — one exit, never two; the
    /// idempotence discipline).
    pub(crate) fn confirm_exit(&self) -> bool {
        // The swap's answer is the PREVIOUS state: `false` means this
        // call is the first confirm (the caller proceeds — one exit);
        // `true` means a confirm was already accepted (the converging
        // repeat).
        !self.exit_confirmed.swap(true, Ordering::AcqRel)
    }

    /// Whether an exit is pending — the interception's silent-prevent
    /// arm (a close arriving while the confirmed exit waits for its
    /// write).
    pub(crate) fn exit_pending(&self) -> bool {
        self.exit_confirmed.load(Ordering::Acquire)
    }
}

/// The `sync://close-confirmation` event payload (§7.10's events
/// line, §9.4's "A confirmation is shown"; T-123, D-219 point 2):
/// EMPTY by design — `null` on the wire. §9.4, UI-010 and NFR-021
/// make the dialog's content static localization ("a sync is
/// running; exit after the current write"), and the spec names NO
/// dynamic fact the dialog needs; the UI wave owns the text and may
/// widen the payload with a follow-up if a need is ever shown.
///
/// The event name is the proposal the card asks for (the spec names
/// none): the `sync://` family — the ask exists only because a sync
/// runs — and the name §9.4's own sentence shape ("A confirmation is
/// shown") read as the close-confirmation moment, avoiding tauri's
/// own `ExitRequested` vocabulary. Emitted from Rust only; the
/// webview subscribes through the T-246 listen/unlisten grant
/// (SEC-001 — the generated `emit`/`emitTo` stay capability-denied).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub(crate) struct SyncCloseConfirmationEvent;

impl Event for SyncCloseConfirmationEvent {
    /// The proposed §7.10 wire name (D-219 point 2). Tauri permits
    /// exactly the characters it contains (alphanumeric, `-`, `/`,
    /// `:`, `_`).
    const NAME: &'static str = "sync://close-confirmation";
}

/// Routes one `main`-window close request to the §9.4 decision
/// (T-123): the seam `lib.rs`'s `on_window_event` wiring calls after
/// matching `WindowEvent::CloseRequested` — label-driven because the
/// mock runtime cannot construct the event itself (its
/// `CloseRequestApi` field is private, D-219 point 1), so the tests
/// drive this function with label literals and the wiring's match
/// plus `prevent_close` are pinned by source scans.
///
/// The decision table (each row pinned by the seam's suite; the rows
/// after the label check are the module's shared core
/// [`confirmation_decision`], which the system-exit road
/// [`on_exit_requested`] answers through its own code check — one
/// §9.4 decision, two roads):
///
/// | label | exit pending | flag | decision |
/// | ----- | ------------ | ---- | -------- |
/// | not `main` | — | — | [`Proceed`](CloseDecision::Proceed) (the close is not the app's) |
/// | `main` | yes | — | [`ExitPending`] (prevented silently — the exit owns the ending) |
/// | `main` | no | down | [`Proceed`] (§9.4's case is "during a sync" — the close is the user's) |
/// | `main` | no | up | [`ConfirmationRequested`] (prevented + the ask emitted) |
///
/// The ask's emission happens HERE (the `recheck_and_emit` shape —
/// the wiring only routes); a refused emission is display-only
/// degradation: logged through
/// [`logging::sync_close_confirmation_emit_failed`], never fatal —
/// the window stays open and the user retries the close, the run is
/// unaffected.
///
/// The state lookups are the panicking `app.state` (the
/// `spawn_recheck` posture): both states are managed by `setup`
/// before the event loop can serve a close, so their absence is an
/// uninitialized-app bug that must be loud, not a silently-ignored
/// close.
pub(crate) fn on_close_requested<R: Runtime>(app: &AppHandle<R>, label: &str) -> CloseDecision {
    if label != MAIN_WINDOW_LABEL {
        return CloseDecision::Proceed;
    }
    confirmation_decision(app)
}

/// Routes one event-loop exit request to the §9.4 decision (T-387):
/// the seam `lib.rs`'s run-call callback matches
/// `RunEvent::ExitRequested` for and hands the event's `code` to —
/// code-driven because the mock runtime drives no `RunEvent` loop at
/// all (its `request_exit`, the only way to raise the event, is
/// `unimplemented!()`), so the tests drive this function with
/// `code` literals and the wiring's match plus `prevent_exit` are
/// pinned by source scans. The road is the exit tauri actually
/// delivers through `RunEvent`: the last window's destruction
/// (`code: None` — a belt-and-suspenders case while a run holds
/// `main` open, reachable through an exotic destroy the close road
/// cannot see) and programmatic exits (`code: Some`). macOS's
/// Cmd+Q is not on THIS road (the native `terminate:` path bypasses
/// `ExitRequested`; the verified chain lives in D-275) — it is on
/// the custom quit-menu road ([`on_quit_menu_item`], T-402), and
/// the Dock Quit residual stays off every road, stated honestly in
/// the module docs.
///
/// The decision table (the rows after the code check are the SHARED
/// [`confirmation_decision`] — identical to the close road's; each
/// row pinned by the seam's suite):
///
/// | code | exit pending | flag | decision |
/// | ----- | ------------ | ---- | -------- |
/// | `Some` (programmatic) | — | — | [`Proceed`](CloseDecision::Proceed) — the app's OWN exit |
/// | `None` (user gesture) | yes | — | [`ExitPending`] (prevented silently — the pending exit owns the ending) |
/// | `None` | no | down | [`Proceed`] (§9.4's case is "during a sync" — the exit is the user's) |
/// | `None` | no | up | [`ConfirmationRequested`] (prevented + the ask emitted) |
///
/// The `Some` arm is what keeps the machine self-consistent: the
/// confirmed flow ends with `AppHandle::exit` (its
/// [`ConfirmExitSeams`] production exit), and that exit ARRIVES here
/// as `code: Some` — holding it would wedge the app forever behind
/// a confirmation that already happened. The same arm covers
/// `restart`, whose prevention tauri ignores anyway (2.12.6
/// `app.rs`, `ExitRequestApi::prevent_exit`). A `None` exit after
/// the ask was answered is [`ExitPending`] for the same reason the
/// close road holds: the process must survive the wait, and a
/// second gesture must not end it mid-write — the pending
/// programmatic exit owns the ending.
pub(crate) fn on_exit_requested<R: Runtime>(app: &AppHandle<R>, code: Option<i32>) -> ExitDecision {
    if code.is_some() {
        return CloseDecision::Proceed;
    }
    confirmation_decision(app)
}

/// Routes one custom Quit-menu click to the §9.4 decision (T-402, the
/// owner ruling of 2026-11-30 over D-275's escalation): the seam
/// `lib.rs`'s run-call callback matches `RunEvent::MenuEvent` for and
/// the item's id hands here — decision-driven because the mock
/// runtime delivers no menu events (the module docs' boundary
/// paragraph), so the tests drive this function with the states the
/// click reads and the wiring's match plus the item's construction
/// are pinned by source scans.
///
/// The road's own act: unlike the close and exit roads — whose
/// "prevent" is an event API only the wiring can call — this road's
/// gesture is prevented STRUCTURALLY (the custom item never triggers
/// the native `terminate:`), so what the seam owns is the road's
/// EXIT, and the design trap the card names is that the exit must be
/// the road's LAST act: `AppHandle::exit` arrives back through the
/// loop as `ExitRequested { code: Some }`, which the D-275
/// discrimination lets through UNCONDITIONALLY (holding the machine's
/// own confirmed exit would wedge it forever) — so an exit called
/// ahead of the decision would sail past the guard and kill a live
/// run silently, the very bug this road exists to close. The seam
/// therefore routes FIRST and exits only on the shared core's
/// `Proceed` answer, through the same injected operation the confirm
/// flow's battery records (the real exit is impossible under the mock
/// harness).
///
/// The decision table (the rows are the SHARED
/// [`confirmation_decision`] verbatim — the menu road has NO
/// discrimination of its own; each row pinned by the seam's suite):
///
/// | exit pending | flag | decision | the road's own act |
/// | ------------ | ---- | -------- | ------------------ |
/// | yes | — | [`ExitPending`] | none — the pending programmatic exit owns the ending |
/// | no | down | [`Proceed`] (§9.4's case is "during a sync") | [`AppHandle::exit`](tauri::AppHandle::exit) — the user asked to quit and nothing holds it |
/// | no | up | [`ConfirmationRequested`] | none — the ask was emitted, the dialog answers |
///
/// The latch is READ here, never taken: taking it would make the
/// dialog's own `sync_confirm_exit` converge as a "repeat" and never
/// exit — the same wedge the trap paragraph describes, reached from
/// the other side. A confirmed exit's own `app.exit(0)` then arrives
/// as `code: Some` and passes the exit road untouched (the
/// `a_programmatic_exit_always_proceeds` pin holds — this road
/// depends on it, and adds no exception to it).
pub(crate) fn on_quit_menu_item<R: Runtime>(app: &AppHandle<R>) -> CloseDecision {
    on_quit_menu_item_with(app, production_exit())
}

/// The body of [`on_quit_menu_item`], split the
/// `sync_confirm_exit`/`sync_confirm_exit_with` way: the tests drive
/// the road's exit with a recording operation — the real
/// `AppHandle::exit` is impossible under the mock harness (its
/// `request_exit` is `unimplemented!()`, the same mock-runtime
/// boundary the confirm flow records). Private on purpose: the menu
/// road has no IPC surface (no command, no event — the module docs'
/// zero-surface note), so only this module's own battery drives it.
fn on_quit_menu_item_with<R: Runtime>(app: &AppHandle<R>, exit: ExitOp<R>) -> CloseDecision {
    let decision = confirmation_decision(app);
    if decision == CloseDecision::Proceed {
        exit(app);
    }
    decision
}

/// The two roads' shared decision core — the §9.4 table after each
/// road's own discrimination (the close road's label, the exit
/// road's code): a pending exit is held silently (the confirmed
/// flow owns the ending), a quiet flag lets the user go (§9.4's
/// paragraph is about "during a sync"), a live run gets the
/// [`SyncCloseConfirmationEvent`] ask emitted (the same event, the
/// same dialog, the same confirm command — reuse, T-387's ruling).
/// Private on purpose: the roads' entry points are the seams, the
/// wiring never routes here directly.
fn confirmation_decision<R: Runtime>(app: &AppHandle<R>) -> CloseDecision {
    if app.state::<SyncCloseState>().exit_pending() {
        return CloseDecision::ExitPending;
    }
    if !app.state::<SyncRunning>().is_running() {
        return CloseDecision::Proceed;
    }
    if let Err(error) = SyncCloseConfirmationEvent.emit(app) {
        logging::sync_close_confirmation_emit_failed(&error);
    }
    CloseDecision::ConfirmationRequested
}

/// The confirmed exit's wait budget (T-605, D-219 point 5's clarified
/// reading): the longest [`sync_confirm_exit_with`] waits for the
/// current write unit before the exit stops waiting and proceeds
/// without it. The stuck-mount world (D-156's motivating case, the
/// audit's part-5 P2): §9.5 bounds the rename ladder's ATTEMPTS
/// (three tries with 100/300/900 ms pauses), never a hung syscall's
/// DURATION, so a write parked on a dead mount never completes — and
/// the unbounded wait left the confirmed exit, and with it every
/// later close or quit gesture (absorbed silently by D-219 point 7),
/// unable to land short of killing the process.
///
/// The value is a POLICY constant inside the interactive-patience
/// band (the `MUTATION_REFRESH_BUDGET` shape, D-156), not a proven
/// bound over every healthy unit — two designed duration terms sit
/// above it and are deliberately abandoned on expiry: the verdict
/// transaction's busy_timeout waits (up to `1 + 3` attempts × 5 s
/// plus 1.3 s of pauses ≈ 21.3 s against an EXTERNAL SQLite locker —
/// a world the single-instance app reaches only through an outside
/// tool holding the write lock) and the payload's O(size) I/O on a
/// slow mount (§9.5's write, fsync and verify read-back are unbounded
/// in size). What 15 s does cover, with headroom: every DESIGNED
/// pause term (§9.5's rename ladder 1.3 s + the busy ladder's 1.3 s —
/// ≈6× above, 15 / 2.6 ≈ 5.8), and the common healthy unit's whole
/// duration (a local
/// write plus its transaction is milliseconds to tens of
/// milliseconds — orders of magnitude below). A healthy-but-slow unit
/// abandoned at the budget walks the same mid-write death arm as a
/// crash: §9.5's old-or-new atomicity plus the startup `interrupted`
/// sweep, and the idempotent next run re-syncs. A named constant, not
/// a config key (§5.8/D-129's ruling for this class).
pub(crate) const CONFIRM_EXIT_WAIT_BUDGET: Duration = Duration::from_secs(15);

/// The injected exit operation of [`sync_confirm_exit_with`] (the
/// seam struct's alias — the `SyncRunSeams` `WriteOp`/`AbortClock`
/// shape, generic over the runtime).
type ExitOp<R> = std::sync::Arc<dyn Fn(&AppHandle<R>) + Send + Sync>;

/// The machine's ONE production exit operation — the same
/// [`AppHandle::exit`](tauri::AppHandle::exit) with code 0 for the
/// confirmed flow ([`ConfirmExitSeams::production`]) and for the
/// quit-menu road's `Proceed` row (T-402): one spelling, so the two
/// roads cannot drift apart on WHAT an exit is. The exit is the
/// event-loop path (`RunEvent::ExitRequested { code: Some }` →
/// `RunEvent::Exit`, the discrimination's unconditional-pass road —
/// holding it would wedge the machine's own ending), and it is
/// queue-safe from the main thread: wry's `request_exit` forwards
/// through the event-loop proxy (tauri-runtime-wry 2.12.4
/// `lib.rs:2603-2606`), never the inline main-thread message path
/// that panics on `RequestExit` (`lib.rs:3192`).
fn production_exit<R: Runtime>() -> ExitOp<R> {
    std::sync::Arc::new(|app: &AppHandle<R>| app.exit(0))
}

/// The injected wait operation of [`sync_confirm_exit_with`] (the
/// same alias family).
type WaitOp = std::sync::Arc<dyn Fn(&SyncWriteGate) + Send + Sync>;

/// The injected operations of [`sync_confirm_exit_with`] — the
/// `SyncRunSeams` object-safety shape, generic over the runtime:
/// production waits on the gate's condvar and exits through
/// [`AppHandle::exit`](tauri::AppHandle::exit); the tests interpose
/// (a notification that the wait has ARRIVED — the rendezvous that
/// proves the confirm reached its wait while the write is still in
/// flight — and a recorder instead of the real exit, which is
/// impossible under the mock harness: its `request_exit` is
/// `unimplemented!()`), and shrink the wait's budget so the expiry
/// arm is reachable without the production constant's real seconds
/// (T-605, the D-156 `with_budget` knob posture).
pub(crate) struct ConfirmExitSeams<R: Runtime> {
    /// The exit operation: invoked once, after the wait, with the
    /// app's handle.
    pub(crate) exit: ExitOp<R>,
    /// The wait operation: invoked on the blocking pool with the
    /// managed gate. Production is [`SyncWriteGate::wait_quiet`]
    /// verbatim; a test closure may signal its arrival first (the
    /// D-089 injector pattern — the fault/rendezvous points are the
    /// caller's).
    pub(crate) wait: WaitOp,
    /// The wait's BUDGET (T-605, the D-156 `mutation_budget` knob
    /// shape): the longest the confirm's wait may run before the
    /// exit lands without the in-flight write. Production is
    /// [`CONFIRM_EXIT_WAIT_BUDGET`]; the tests inject a short window —
    /// the knob exists only so the expiry is reachable without
    /// fifteen real seconds (the `MUTATION_REFRESH_BUDGET` posture).
    pub(crate) wait_budget: Duration,
}

impl<R: Runtime> ConfirmExitSeams<R> {
    /// The production seams: the gate's own condvar wait, and
    /// [`AppHandle::exit`] with code 0 — the graceful path
    /// (`RunEvent::ExitRequested` → `RunEvent::Exit`, the event
    /// loop's own cleanup, tauri 2.12.6 `app.rs`) — under the
    /// recorded budget ([`CONFIRM_EXIT_WAIT_BUDGET`], T-605), the
    /// same operation [`production_exit`] spells for the quit-menu
    /// road (T-402).
    pub(crate) fn production() -> Self {
        Self {
            exit: production_exit(),
            wait: std::sync::Arc::new(|gate: &SyncWriteGate| gate.wait_quiet()),
            wait_budget: CONFIRM_EXIT_WAIT_BUDGET,
        }
    }
}

/// Serves the confirmed exit (§7.10 Sync module `sync_confirm_exit`,
/// §9.4's closing paragraph; T-123): the UI's answer to the
/// [`SyncCloseConfirmationEvent`] ask — wait for the current atomic
/// write, then exit.
///
/// The three arms (D-219 points 3–7):
///
/// - **First call** — the latch is taken, the wait runs
///   ([`SyncWriteGate::wait_quiet`] on the blocking pool, SYS-001),
///   and the exit seam fires. The answer is `Ok(())` (the command's
///   contract is one behavior; nothing a consumer would branch on).
/// - **Repeat call** — the latch is already taken: the converging
///   no-op (one exit, never two — the double-click race the
///   idempotence discipline protects).
/// - **No sync running** — the wait is instantly satisfied (nothing
///   is in flight) and the exit proceeds: the confirm answers a
///   dialog that asked "exit after the current write?", and a run
///   ending between the ask and the answer does not cancel the
///   user's exit intent (D-219 point 4 — the standing-intent
///   reading, recorded against the converge alternative).
///
/// The only `Err` is the honest missing-state fallback (the
/// `sync_cancel` shape: the D-037 fallback with a diagnostic naming
/// the state — an uninitialized-app bug, not a panic, and not a
/// silent `Ok` that would hide the wiring gap).
#[tauri::command]
#[specta::specta]
pub(crate) async fn sync_confirm_exit<R: Runtime>(app: AppHandle<R>) -> Result<(), AppError> {
    sync_confirm_exit_with(app, ConfirmExitSeams::production())
        .await
        .inspect_err(logging::sync_confirm_exit_failed)
}

/// The body of [`sync_confirm_exit`], split the `sync_run_with` way:
/// the tests drive the wait-and-exit with a recording exit seam (the
/// real `AppHandle::exit` is impossible under the mock harness).
///
/// The wait is [`SyncWriteGate::wait_quiet`] — the condvar under the
/// gate's mutex, so no wakeup can be missed and NO polling or fixed
/// sleep exists anywhere near it (D-140) — inside
/// `tauri::async_runtime::spawn_blocking` (SYS-001: a blocking wait
/// belongs off the async threads). The wait is BUDGETED (T-605): the
/// whole spawn-and-join region runs under
/// [`ConfirmExitSeams::wait_budget`] (production
/// [`CONFIRM_EXIT_WAIT_BUDGET`]), because §9.5 bounds its ladder's
/// ATTEMPTS, never a hung syscall's duration — a write parked on a
/// dead mount (D-156's world) never completes, and the unbounded wait
/// left the confirmed exit — and every close and quit gesture after
/// it, absorbed silently by the latch — unable to land. On expiry the
/// exit proceeds through the same seam with one warn line through the
/// facade; the mid-write death arm is §9.4's own machinery (§9.5's
/// old-or-new atomicity plus the startup `interrupted` sweep). The
/// gate's region is phase 3's whole per-project unit (the §9.5 write
/// AND its verdict/stamp transaction, D-219 point 5), so the exit
/// observed after the wait provably follows the DoD's "the file
/// stamped/verdict recorded" moment.
pub(crate) async fn sync_confirm_exit_with<R: Runtime>(
    app: AppHandle<R>,
    seams: ConfirmExitSeams<R>,
) -> Result<(), AppError> {
    // The missing-state fallback (the `sync_cancel` shape): the state
    // is managed by `setup` before anything that could fail, so its
    // absence is an uninitialized-app bug — the recorded D-037
    // fallback with a diagnostic naming it.
    let Some(close_state) = app.try_state::<SyncCloseState>() else {
        return Err(sync_close_state_missing());
    };
    // The latch: only the FIRST confirm proceeds (a repeat converges
    // — one exit, the double-click race's protection).
    if !close_state.confirm_exit() {
        return Ok(());
    }
    // The wait: the current atomic write's whole per-project unit,
    // through the seam's injected operation on the blocking pool
    // (SYS-001 — the production closure is the gate's condvar wait,
    // which parks the thread until a guard's drop notifies it; no
    // polling, no fixed sleep, D-140). The gate is managed beside
    // the latch in every mode; the panicking lookup is the
    // wiring-bug-must-be-loud posture. The wait is BUDGETED (T-605):
    // one `tokio::time::timeout` wraps the WHOLE spawn-and-join
    // region, so a blocking pool slow to START the wait degrades at
    // the same budget a parked one does (the D-156 whole-region
    // argument); inside the budget the wait is bounded by the write
    // unit's completion alone.
    let gate = app.state::<SyncWriteGate>().inner().clone();
    let wait = std::sync::Arc::clone(&seams.wait);
    let joined = tauri::async_runtime::spawn_blocking(move || wait(&gate));
    match tokio::time::timeout(seams.wait_budget, joined).await {
        // The quiet path: the write unit completed, and the join is
        // the condvar wait's own infallibility — an Err here is a
        // runtime bug that must be loud.
        Ok(joined) => {
            joined.expect("the write-gate wait task must join (the condvar wait is infallible)");
        }
        // The budget path (T-605, the stuck-mount world D-156
        // recorded): §9.5 bounds its rename ladder's attempts, not a
        // hung syscall's duration, so a write unit still in flight
        // past the budget is one that never completes on its own.
        // The exit proceeds — the user's confirmed intent outranks
        // the wait — through the SAME seam, with ONE warn line
        // through the facade as the only diagnostic (the command's
        // answer stays the exit's own `Ok`). The parked blocking
        // task is left parked: a condvar wait has no cancel seam,
        // the dropped handle detaches it, and the process exit
        // releases the thread. The mid-write death arm is the
        // machinery §9.4 itself defines — §9.5's old-or-new
        // atomicity plus the startup `interrupted` sweep (D-219
        // point 5's boundary (a)).
        Err(_expired) => logging::sync_confirm_exit_wait_expired(seams.wait_budget),
    }
    // The exit — through the seam (production: the event-loop exit
    // path; the tests: the recorder the DoD's ordering assert reads).
    (seams.exit)(&app);
    Ok(())
}

/// The honest missing-state answer of [`sync_confirm_exit`] (the
/// `sync_cancel` shape): the D-037 fallback with the class-only
/// diagnostic naming the state.
fn sync_close_state_missing() -> AppError {
    d037_fallback(
        "SyncCloseStateMissing",
        "the sync close state was not managed at startup",
    )
}

#[cfg(test)]
mod tests {
    //! The seam's own battery (the `single_instance.rs`/`availability.rs`
    //! posture): the decision table over the mock app with the states
    //! managed the way `lib.rs`'s setup manages them, the emitted
    //! event observed through the mounted registry, and the latch's
    //! lifecycle — the close road (T-123) and the system-exit road
    //! (T-387) in one place, the shared core under both. The
    //! ipc-level halves (the DoD's parked-write wait, the
    //! registration census, the wiring's source scans for the close
    //! road) live in `ipc_tests.rs`, which owns the mock app harness
    //! the run machinery needs; the exit road's wiring pin lives
    //! HERE (the harness file is a parallel task's zone, and the pin
    //! needs nothing but the stripped lib source).

    use super::*;
    use tauri::test::{mock_builder, mock_context, noop_assets};
    use tauri_specta::collect_events;

    /// A mock app with the close flow's states managed the way
    /// `setup` manages them (the flag, the latch, the write gate),
    /// the ask event mounted the way the wiring's builder mounts it,
    /// and a listener that records every payload the seam emits.
    fn close_app() -> (
        tauri::App<tauri::test::MockRuntime>,
        std::sync::mpsc::Receiver<SyncCloseConfirmationEvent>,
    ) {
        let app = mock_builder()
            .build(mock_context(noop_assets()))
            .expect("failed to build the mock app");
        app.manage(SyncRunning::new());
        app.manage(SyncCloseState::new());
        app.manage(crate::sync::state::SyncWriteGate::new());
        tauri_specta::Builder::<tauri::test::MockRuntime>::new()
            .events(collect_events![SyncCloseConfirmationEvent])
            .mount_events(&app);
        let (sender, receiver) = std::sync::mpsc::channel();
        SyncCloseConfirmationEvent::listen(&app, move |event| {
            let _ = sender.send(event.payload);
        });
        (app, receiver)
    }

    #[test]
    fn the_event_name_is_the_proposed_wire_literal() {
        // The wire name is the frontend's whole contract (every
        // round-trip test reads the same constant on both sides, so a
        // typo would stay green) — pinned here against the proposed
        // §7.10 spelling recorded in D-219.
        assert_eq!(
            SyncCloseConfirmationEvent::NAME,
            "sync://close-confirmation",
            "the proposed event name (D-219 point 2)"
        );
    }

    #[test]
    fn the_event_payload_serializes_as_the_empty_literal() {
        // The EMPTY payload is the recorded contract (D-219 point 2):
        // `null` on the wire — the dialog needs no dynamic fact. The
        // generated TS type is `null` (specta's unit-struct rule), so
        // the spelling is the frontend's contract.
        let wire = serde_json::to_value(SyncCloseConfirmationEvent)
            .expect("the unit payload must serialize");
        assert_eq!(wire, serde_json::json!(null));
        let back: SyncCloseConfirmationEvent =
            serde_json::from_value(wire).expect("the empty payload must round-trip");
        assert_eq!(back, SyncCloseConfirmationEvent);
    }

    #[test]
    fn a_close_with_no_sync_proceeds_without_asking() {
        // §9.4's paragraph begins "during a sync": with the flag down
        // the close is the user's — nothing prevented, nothing
        // emitted (the wiring's prevent follows the decision, and no
        // ask payload exists for a listener to receive).
        let (app, asks) = close_app();
        let decision = on_close_requested(app.handle(), "main");
        assert_eq!(
            decision,
            CloseDecision::Proceed,
            "no sync, no pending exit — the close proceeds untouched"
        );
        assert!(
            asks.try_recv().is_err(),
            "no confirmation was requested, so no event exists"
        );
        drop(app);
    }

    #[test]
    fn a_close_during_a_sync_is_intercepted_and_the_ask_repeats_after_a_cancel() {
        // The §9.4 case: the flag is up (an externally-held guard, the
        // way the sync-running suite holds it), the close is
        // intercepted — the ask is emitted with the EMPTY payload,
        // and the decision names the prevented-and-asked state. A
        // second close on the SAME state (no confirm yet) asks again:
        // the interception is stateless per event — the user
        // cancelled the dialog and tried again (D-219 point 7's
        // re-ask reading).
        let (app, asks) = close_app();
        let _guard = app
            .state::<SyncRunning>()
            .try_acquire()
            .expect("the flag is free before the run-shaped hold");
        assert_eq!(
            on_close_requested(app.handle(), "main"),
            CloseDecision::ConfirmationRequested,
            "a sync runs — the close is prevented and the ask emitted"
        );
        assert_eq!(
            asks.recv_timeout(std::time::Duration::from_secs(30))
                .expect("the ask must be delivered"),
            SyncCloseConfirmationEvent,
            "the ask carries the empty payload"
        );
        // Cancel-then-retry: nothing latched, the ask repeats.
        assert_eq!(
            on_close_requested(app.handle(), "main"),
            CloseDecision::ConfirmationRequested
        );
        assert!(
            asks.recv_timeout(std::time::Duration::from_secs(30))
                .is_ok(),
            "the retry asks again — the interception is stateless per event"
        );
        drop(_guard);
        drop(app);
    }

    #[test]
    fn a_non_main_window_close_is_not_the_apps() {
        // The label discrimination (the D-025 both-directions pin):
        // a non-`main` label is not the app's close — even with the
        // flag up it proceeds untouched (future UI-002 windows; while
        // a sync runs `main` is pinned open, so another window can
        // never be the last one during a run).
        let (app, asks) = close_app();
        let _guard = app
            .state::<SyncRunning>()
            .try_acquire()
            .expect("the flag is free before the run-shaped hold");
        assert_eq!(
            on_close_requested(app.handle(), "preview"),
            CloseDecision::Proceed,
            "a non-main window's close is not §9.4's case"
        );
        assert!(
            asks.try_recv().is_err(),
            "no ask was made for another window"
        );
        drop(_guard);
        drop(app);
    }

    #[test]
    fn a_close_after_a_confirmed_exit_is_prevented_silently() {
        // The pending-exit arm (D-219 point 7): once a confirm was
        // accepted, a close arriving while the exit waits is STILL
        // prevented (the last window's close would end the process
        // mid-wait) but SILENTLY — no second ask, no second dialog.
        let (app, asks) = close_app();
        let state = app.state::<SyncCloseState>();
        assert!(
            state.confirm_exit(),
            "the first confirm takes the latch (the command's own act)"
        );
        assert_eq!(
            on_close_requested(app.handle(), "main"),
            CloseDecision::ExitPending,
            "the exit owns the ending — the close is absorbed silently"
        );
        assert!(
            asks.try_recv().is_err(),
            "no second ask exists for the pending exit"
        );
        assert!(
            !state.confirm_exit(),
            "the repeat confirm converges (one exit, never two)"
        );
        drop(app);
    }

    #[test]
    fn the_latch_is_fresh_per_app() {
        // The latch dies with the process (the flag's own posture):
        // a fresh app starts unlatched — a stale latch from a prior
        // session would silently swallow every close of the next one.
        let (app, _asks) = close_app();
        assert!(
            !app.state::<SyncCloseState>().exit_pending(),
            "a fresh app has no pending exit"
        );
        drop(app);
    }

    // -- The confirmed exit's wait budget (T-605): the expiry arm.

    #[test]
    fn the_confirm_exit_wait_budget_is_the_recorded_literal() {
        // The literal pin (the `MUTATION_REFRESH_BUDGET` shape): the
        // value is the D entry's recorded POLICY derivation — inside
        // the interactive-patience band, ≈6× above every designed
        // pause term, deliberately below the transaction's
        // busy_timeout worst case (see the constant's doc) — and the
        // pin forces any future change to touch this line and the
        // record together.
        assert_eq!(
            CONFIRM_EXIT_WAIT_BUDGET,
            Duration::from_secs(15),
            "the budget (T-605): the recorded policy value (D-575)"
        );
    }

    #[test]
    fn the_production_confirm_exit_seams_carry_the_wait_budget() {
        // The knob wiring (the `FileWatchState::new` delegation pin,
        // D-156): production must carry the NAMED constant, so the
        // deployed budget is the recorded one and only the tests
        // shrink it — a production seam built from a literal would
        // drift from the constant the D entry records.
        assert_eq!(
            ConfirmExitSeams::<tauri::test::MockRuntime>::production().wait_budget,
            CONFIRM_EXIT_WAIT_BUDGET,
            "the production wait budget is the named constant (T-605)"
        );
    }

    #[test]
    fn an_expired_wait_budget_exits_and_logs_without_the_write() {
        // The T-605 oracle (the audit's part-5 P2): the write unit is
        // in flight and NEVER completes — the gate is held for the
        // whole drive and the production condvar wait parks on it —
        // the stuck-mount world (D-156's motivating case; §9.5 bounds
        // its ladder's attempts, never a hung syscall's duration). The
        // injected budget is the seam's tiny knob; on expiry the
        // confirm body must RETURN, fire the exit seam exactly once,
        // leave the gate STILL held (the exit did not wait for the
        // write — the mid-write death arm is §9.4's own recovery
        // machinery), and record the degradation through the facade.
        // The watchdog (the `sync_phase1_tests` precedent) is the
        // mutation oracle: a regression that drops the budget and
        // restores the unbounded wait hangs the drive, and THIS test
        // fails by name instead of hanging the harness.
        let (app, _asks) = close_app();
        // The hung write: one in-flight unit, never released while
        // the confirm waits.
        let held = app.state::<SyncWriteGate>().enter();
        assert!(
            !app.state::<SyncWriteGate>().is_quiet(),
            "the fixture holds a write unit in flight"
        );
        let (exit, calls) = counting_exit();
        let seams = ConfirmExitSeams {
            exit,
            wait: std::sync::Arc::new(|gate: &SyncWriteGate| gate.wait_quiet()),
            wait_budget: Duration::from_millis(100),
        };
        let handle = app.handle().clone();
        let (settled, watchdog) = std::sync::mpsc::channel::<(bool, String)>();
        let worker = std::thread::spawn(move || {
            // The capture rides the DRIVE thread (`with_default` is
            // thread-local and `block_on` polls the future on the
            // calling thread, so the facade call lands under the
            // subscriber).
            let capture = crate::ipc_tests::WarnCapture::new();
            let subscriber = crate::ipc_tests::warn_capture_subscriber(&capture);
            let answered = tracing::subscriber::with_default(subscriber, || {
                tauri::async_runtime::block_on(sync_confirm_exit_with(handle, seams)).is_ok()
            });
            let _ = settled.send((answered, capture.text()));
        });
        let (answered, log) = match watchdog.recv_timeout(Duration::from_secs(60)) {
            Ok(driven) => driven,
            Err(_) => panic!(
                "the confirm body never returned: the wait budget regressed to an \
                 unbounded wait — the hung-mount drive is stuck on the condvar"
            ),
        };
        assert!(
            answered,
            "the confirm answers Ok — the exit is the one behavior (D-219 point 3)"
        );
        assert_eq!(
            calls.load(std::sync::atomic::Ordering::Relaxed),
            1,
            "the exit seam fired exactly once — the confirmed exit landed WITHOUT the write"
        );
        assert!(
            !app.state::<SyncWriteGate>().is_quiet(),
            "the write unit is still in flight — the exit did not wait for it"
        );
        assert!(
            log.contains(" WARN ")
                && log.contains(
                    "the confirmed exit's write wait exceeded its budget; the exit \
                     stops waiting and proceeds"
                ),
            "the expiry is recorded through the facade as a WARN, got: {log}"
        );
        assert!(
            log.contains("budget_ms=100"),
            "the line carries the injected budget's milliseconds, got: {log}"
        );
        // Release the parked waiter: the guard's drop notifies the
        // condvar, the detached blocking task wakes and finishes — the
        // drive leaves no permanently parked thread behind.
        drop(held);
        drop(app);
        worker.join().expect("the drive worker must not panic");
    }

    #[test]
    fn a_quiet_wait_within_the_budget_exits_without_the_degrade_line() {
        // The expiry line's SILENCE twin (the round-1 F6 fix, the
        // `warn_capture_subscriber` house pattern — "the healthy
        // world's silence then asserts an EMPTY capture"): a confirm
        // over a QUIET gate returns through the wait (nothing is in
        // flight, so the condvar wait is instant) and must emit NO
        // warn line — a mutation that emits the degrade
        // unconditionally, or ahead of the budget check, reddens
        // HERE. The healthy arm's wait-then-exit ordering itself is
        // the ipc DoD battery's (ipc_tests.rs, the production budget
        // far above its rendezvous waits); what only this pin owns is
        // the line's absence.
        let (app, _asks) = close_app();
        assert!(
            app.state::<SyncWriteGate>().is_quiet(),
            "the fixture starts quiet — nothing is in flight"
        );
        let (exit, calls) = counting_exit();
        let seams = ConfirmExitSeams {
            exit,
            wait: std::sync::Arc::new(|gate: &SyncWriteGate| gate.wait_quiet()),
            wait_budget: Duration::from_millis(100),
        };
        let handle = app.handle().clone();
        let (settled, watchdog) = std::sync::mpsc::channel::<(bool, String)>();
        let worker = std::thread::spawn(move || {
            let capture = crate::ipc_tests::WarnCapture::new();
            let subscriber = crate::ipc_tests::warn_capture_subscriber(&capture);
            let answered = tracing::subscriber::with_default(subscriber, || {
                tauri::async_runtime::block_on(sync_confirm_exit_with(handle, seams)).is_ok()
            });
            let _ = settled.send((answered, capture.text()));
        });
        let (answered, log) = match watchdog.recv_timeout(Duration::from_secs(60)) {
            Ok(driven) => driven,
            Err(_) => panic!(
                "the confirm body never returned: the quiet wait must complete \
                 instantly (a regression bound the gate-free wait too)"
            ),
        };
        assert!(
            answered,
            "the confirm answers Ok — the exit is the one behavior"
        );
        assert_eq!(
            calls.load(std::sync::atomic::Ordering::Relaxed),
            1,
            "the exit seam fired exactly once — the quiet wait exited through it"
        );
        assert!(
            log.is_empty(),
            "the healthy arm stays SILENT — no warn line exists without an expiry, \
             got: {log}"
        );
        drop(app);
        worker.join().expect("the drive worker must not panic");
    }

    // -- The system-exit road (T-387): the same table, code-driven.

    #[test]
    fn a_system_exit_with_no_sync_proceeds_without_asking() {
        // The exit road's own §9.4 boundary: the paragraph is about
        // "during a sync", so with the flag down (and no pending
        // exit) the user gesture — `code: None`, the
        // last-window-destroyed exit tauri delivers (on macOS the
        // quit gesture bypasses this road entirely, the D-275
        // record) — is the app's normal ending: nothing held,
        // nothing emitted. (Mutation
        // target: dropping the shared core's live-run condition
        // turns every code-None exit into an ask — THIS test
        // reddens, the no-run exit must never block.)
        let (app, asks) = close_app();
        let decision = on_exit_requested(app.handle(), None);
        assert_eq!(
            decision,
            ExitDecision::Proceed,
            "no sync, no pending exit — the exit proceeds untouched"
        );
        assert!(
            asks.try_recv().is_err(),
            "no confirmation was requested, so no event exists"
        );
        drop(app);
    }

    #[test]
    fn a_system_exit_during_a_sync_is_intercepted_and_asks() {
        // The §9.4 case on the exit road (the card's oracle): the
        // flag is up, the user's exit gesture is intercepted — the
        // SAME ask event the close road emits (one dialog, one
        // answer command; the reuse ruling), observed through the
        // mounted listener with the EMPTY payload. A second gesture
        // on the same state asks again: the interception is
        // stateless per event (the close road's re-ask reading,
        // D-219 point 7). The wiring's `prevent_exit` for this
        // non-Proceed decision is the structural pin's row below.
        let (app, asks) = close_app();
        let _guard = app
            .state::<SyncRunning>()
            .try_acquire()
            .expect("the flag is free before the run-shaped hold");
        assert_eq!(
            on_exit_requested(app.handle(), None),
            ExitDecision::ConfirmationRequested,
            "a sync runs — the exit is held and the ask emitted"
        );
        assert_eq!(
            asks.recv_timeout(std::time::Duration::from_secs(30))
                .expect("the ask must be delivered"),
            SyncCloseConfirmationEvent,
            "the ask carries the empty payload"
        );
        // Retry without confirming: nothing latched, the ask repeats.
        assert_eq!(
            on_exit_requested(app.handle(), None),
            ExitDecision::ConfirmationRequested
        );
        assert!(
            asks.recv_timeout(std::time::Duration::from_secs(30))
                .is_ok(),
            "the retry asks again — the interception is stateless per event"
        );
        drop(_guard);
        drop(app);
    }

    #[test]
    fn a_system_exit_after_a_confirmed_exit_is_held_silently() {
        // The pending-exit arm on the exit road: a gesture arriving
        // while the confirmed exit waits for its write is STILL an
        // exit request — the wiring prevents it — but silently: the
        // pending programmatic exit owns the ending, no second
        // dialog. The flag is DOWN here on purpose: the shared core
        // checks the latch BEFORE the run flag (the close road pins
        // the same order in its own pending test), so a confirm with
        // no run still holds stray gestures until the exit lands.
        let (app, asks) = close_app();
        let state = app.state::<SyncCloseState>();
        assert!(
            state.confirm_exit(),
            "the first confirm takes the latch (the command's own act)"
        );
        assert_eq!(
            on_exit_requested(app.handle(), None),
            ExitDecision::ExitPending,
            "the exit owns the ending — the gesture is absorbed silently"
        );
        assert!(
            asks.try_recv().is_err(),
            "no second ask exists for the pending exit"
        );
        drop(app);
    }

    #[test]
    fn a_programmatic_exit_always_proceeds() {
        // `code: Some` is the app's OWN exit — the confirmed flow's
        // `AppHandle::exit` after its wait, and `restart` — and the
        // seam never holds it: preventing the machine's own ending
        // would wedge the app forever (tauri ignores prevention for
        // restarts anyway, 2.12.6 `app.rs`). The strongest world is
        // pinned: BOTH the run flag and the latch are up, so only
        // the code discriminates. (Mutation target: dropping the
        // `code.is_some()` check turns this Proceed into an ask —
        // THIS test reddens, and with it the app's confirmed exit
        // would never land.)
        let (app, asks) = close_app();
        let _guard = app
            .state::<SyncRunning>()
            .try_acquire()
            .expect("the flag is free before the run-shaped hold");
        assert!(
            app.state::<SyncCloseState>().confirm_exit(),
            "the latch is taken — the confirmed flow is mid-wait"
        );
        assert_eq!(
            on_exit_requested(app.handle(), Some(0)),
            ExitDecision::Proceed,
            "the confirmed exit's own AppHandle::exit passes through"
        );
        assert!(
            asks.try_recv().is_err(),
            "a programmatic exit asks for no confirmation"
        );
        drop(_guard);
        drop(app);
    }

    #[test]
    fn the_exit_road_is_registered_and_wired() {
        // The structural pin (the D-034 census shape, the D-219
        // point-1 posture the mock runtime forces): the mock runtime
        // cannot drive a `RunEvent` loop — its `request_exit`, the
        // event's only raiser, is `unimplemented!()` (tauri 2.12.6
        // `test/mock_runtime.rs:150-151`) — so the run-call arm's match,
        // the seam route and the `prevent_exit` call are pinned as
        // stripped-comment source scans of `lib.rs`, the close
        // road's census shape (`ipc_tests.rs` owns that one; this
        // file owns the exit road's). This pin is ALSO the card's
        // first mutation oracle: removing `api.prevent_exit()` or
        // unwiring the arm reddens HERE — the seam tests cannot see
        // the wiring, by the same boundary the close road recorded.
        let lib = crate::config_tests::strip_comments(include_str!("../lib.rs"));
        assert_eq!(
            lib.matches("RunEvent::ExitRequested").count(),
            1,
            "lib.rs must match the ExitRequested event exactly once (§9.4, T-387)"
        );
        assert_eq!(
            lib.matches("sync::close::on_exit_requested").count(),
            1,
            "lib.rs must route the system exit to the seam exactly once (§9.4, T-387)"
        );
        assert_eq!(
            lib.matches("api.prevent_exit()").count(),
            1,
            "lib.rs must prevent the exit for every non-Proceed decision exactly once (§9.4, T-387)"
        );
        // The prevent's CONDITION, not just its presence (the D-219
        // round-1 P3-3 posture, under the alias the exit arm spells):
        // an unconditional prevent would wedge every exit of a
        // healthy app behind a dialog it never owed.
        assert_eq!(
            lib.matches("!= sync::close::ExitDecision::Proceed").count(),
            1,
            "the exit prevent must sit behind the non-Proceed decision (§9.4, T-387)"
        );
    }

    // -- The custom macOS Quit-menu road (T-402): the same table,
    //    state-driven, plus the road's own exit-only-on-Proceed act.

    #[test]
    fn the_quit_menu_item_id_is_the_recorded_literal() {
        // The id is the wiring's whole match key (the run call's
        // `MenuEvent` arm and the item's construction share the ONE
        // constant, so they cannot drift) — pinned here against the
        // recorded spelling, the `the_event_name_is_the_
        // proposed_wire_literal` shape.
        assert_eq!(
            QUIT_MENU_ITEM_ID, "eunomiasync-quit",
            "the custom Quit menu item's id (T-402, D-380)"
        );
    }

    /// The quit-menu road's recording exit operation: counts its
    /// calls instead of exiting — the observable the road's
    /// exit-only-on-Proceed pin reads (a real exit is impossible
    /// under the mock harness, the same boundary the confirm flow's
    /// battery records).
    fn counting_exit() -> (
        ExitOp<tauri::test::MockRuntime>,
        std::sync::Arc<std::sync::atomic::AtomicUsize>,
    ) {
        let calls = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let counter = std::sync::Arc::clone(&calls);
        let exit: ExitOp<tauri::test::MockRuntime> =
            std::sync::Arc::new(move |_app: &AppHandle<tauri::test::MockRuntime>| {
                counter.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            });
        (exit, calls)
    }

    #[test]
    fn a_quit_menu_item_with_no_sync_exits_immediately() {
        // §9.4's paragraph begins "during a sync": with the flag down
        // and no exit pending, the custom Quit item's answer is the
        // immediate exit — the road's OWN act, through the same
        // production exit operation the confirm flow ends with. The
        // exit arrives as `ExitRequested { code: Some }` and passes
        // the exit road untouched (the `a_programmatic_exit_always_
        // proceeds` pin). (Mutation target: dropping the road's exit
        // call turns this row into a dead item — THIS test reddens.)
        let (app, asks) = close_app();
        let (exit, calls) = counting_exit();
        assert_eq!(
            on_quit_menu_item_with(app.handle(), exit),
            CloseDecision::Proceed,
            "no sync, no pending exit — the menu item's answer is the exit itself"
        );
        assert_eq!(
            calls.load(std::sync::atomic::Ordering::Relaxed),
            1,
            "the exit fired exactly once — the road's own act"
        );
        assert!(
            asks.try_recv().is_err(),
            "no confirmation was requested, so no event exists"
        );
        drop(app);
    }

    #[test]
    fn a_quit_menu_item_during_a_sync_asks_and_holds_the_exit() {
        // The §9.4 case on the menu road (the card's oracle): the
        // flag is up, the click asks — the SAME ask event the close
        // and exit roads emit (one dialog, one answer command; the
        // reuse ruling) with the EMPTY payload — and the road's exit
        // DOES NOT fire: nothing ends the process until the dialog
        // answers, which is the whole point of the fix (the naive
        // handler-exit would sail past the guard — `exit()` is
        // `code: Some`, the always-pass road). A second click on the
        // SAME state asks again: the interception is stateless per
        // event, the close road's re-ask reading. (Mutation target:
        // making the exit unconditional — the trap — reddens HERE
        // twice: the exit count and the ask's delivery.)
        let (app, asks) = close_app();
        let (exit, calls) = counting_exit();
        let _guard = app
            .state::<SyncRunning>()
            .try_acquire()
            .expect("the flag is free before the run-shaped hold");
        assert_eq!(
            on_quit_menu_item_with(app.handle(), std::sync::Arc::clone(&exit)),
            CloseDecision::ConfirmationRequested,
            "a sync runs — the click asks and the exit is held"
        );
        assert_eq!(
            asks.recv_timeout(std::time::Duration::from_secs(30))
                .expect("the ask must be delivered"),
            SyncCloseConfirmationEvent,
            "the ask carries the empty payload"
        );
        assert_eq!(
            calls.load(std::sync::atomic::Ordering::Relaxed),
            0,
            "the road's exit did NOT fire — no exit until the dialog answers"
        );
        // Retry without confirming: nothing latched, the ask repeats,
        // and the exit is still held.
        assert_eq!(
            on_quit_menu_item_with(app.handle(), std::sync::Arc::clone(&exit)),
            CloseDecision::ConfirmationRequested
        );
        assert!(
            asks.recv_timeout(std::time::Duration::from_secs(30))
                .is_ok(),
            "the retry asks again — the interception is stateless per event"
        );
        assert_eq!(
            calls.load(std::sync::atomic::Ordering::Relaxed),
            0,
            "the retry still holds the exit"
        );
        drop(_guard);
        drop(app);
    }

    #[test]
    fn a_quit_menu_item_after_a_confirmed_exit_is_absorbed_silently() {
        // The pending-exit arm on the menu road: a click arriving
        // while the confirmed exit waits for its write is absorbed —
        // no second ask, no road exit — the pending programmatic exit
        // owns the ending. The flag is UP here on purpose (the
        // strongest world, the `a_programmatic_exit_always_proceeds`
        // posture): the shared core checks the latch BEFORE the run
        // flag, so the click under both up cannot re-ask either —
        // pinning that order through this road as well.
        let (app, asks) = close_app();
        let (exit, calls) = counting_exit();
        let _guard = app
            .state::<SyncRunning>()
            .try_acquire()
            .expect("the flag is free before the run-shaped hold");
        assert!(
            app.state::<SyncCloseState>().confirm_exit(),
            "the first confirm takes the latch (the command's own act)"
        );
        assert_eq!(
            on_quit_menu_item_with(app.handle(), exit),
            CloseDecision::ExitPending,
            "the confirmed exit owns the ending — the click is absorbed silently"
        );
        assert!(
            asks.try_recv().is_err(),
            "no second ask exists for the pending exit"
        );
        assert_eq!(
            calls.load(std::sync::atomic::Ordering::Relaxed),
            0,
            "the road's exit did not fire — the pending programmatic exit is the exit"
        );
        drop(_guard);
        drop(app);
    }

    #[test]
    fn the_quit_menu_road_is_registered_and_wired() {
        // The structural pin (the D-034 census shape, the D-219
        // point-1 posture the mock runtime forces): the mock runtime
        // delivers no menu events and no menu construction runs under
        // it, so the run-call arm, the item's construction, the
        // accelerator and the macOS gate are pinned as
        // stripped-comment source scans of `lib.rs` — the close and
        // exit roads' census shape (this file owns the exit road's
        // census; this is the menu road's). The pins are the card's
        // mutation oracles: unwiring the arm, un-gating the install,
        // mistyping the accelerator or swapping the custom item back
        // to the predefined one each redden HERE — the seam tests
        // cannot see the wiring, by the same boundary the other roads
        // recorded.
        let lib = crate::config_tests::strip_comments(include_str!("../lib.rs"));
        assert_eq!(
            lib.matches("RunEvent::MenuEvent").count(),
            1,
            "lib.rs must match the menu event exactly once (§9.4, T-402)"
        );
        assert_eq!(
            lib.matches("sync::close::on_quit_menu_item").count(),
            1,
            "lib.rs must route the custom Quit item's click to the seam exactly once (§9.4, T-402)"
        );
        // The route's CONDITION, not just its tokens (the D-219
        // round-1 P3-3 posture, the exit road's `!= …Proceed` pin's
        // shape): an INVERTED comparison routes every other menu
        // event into the machine — a click on any standard item with
        // no sync running would answer `Proceed` and quit the app —
        // while leaving every token count above identical. The
        // comparison is pinned as a source scan because the mock
        // runtime cannot deliver the event to a behavioral test.
        assert_eq!(
            lib.matches("menu_event.id() == sync::close::QUIT_MENU_ITEM_ID")
                .count(),
            1,
            "the route must match the item's id — an inverted comparison would \
             route every menu event into the machine (§9.4, T-402)"
        );
        assert_eq!(
            lib.matches("sync::close::QUIT_MENU_ITEM_ID").count(),
            2,
            "the item id must serve the route's match and the item's construction (§9.4, T-402)"
        );
        // The platform fact (rule 3): the install is macOS-only —
        // exactly two gates, the function's and the setup call's.
        // Windows and Linux carry no app menu at all (tauri installs
        // its default menu on macOS alone, tauri 2.12.6
        // `app.rs:2409-2414`, and this app never sets
        // `Builder::menu`) — the custom item is absent there a
        // fortiori, and the routing arm is inert off macOS (no
        // custom item exists there). The file-wide count is the
        // census discipline itself: a future macOS gate in `lib.rs`
        // reddens HERE and forces this pin's conscious update — the
        // other roads' count pins work the same way.
        assert_eq!(
            lib.matches("#[cfg(target_os = \"macos\")]").count(),
            2,
            "the quit-menu install must sit behind the macOS gate, twice — the function and the setup call (§9.4, T-402)"
        );
        // The key equivalent: tauri's constructor SWALLOWS an
        // unparseable accelerator (`menu/normal.rs:34,65`), so the
        // literal is the only guard — Cmd+Q is the modifier spelling
        // muda maps to META on macOS (`accelerator/mod.rs:251`).
        assert_eq!(
            lib.matches("\"Cmd+Q\"").count(),
            1,
            "the custom Quit item must carry the Cmd+Q key equivalent (§9.4, T-402)"
        );
        // The fix's core: the served menu's Quit is OURS — this
        // wiring never constructs the predefined one (the NATIVE
        // `terminate:` that bypasses every seam). The default menu's
        // own predefined Quit leaves the menubar with the replaced
        // app submenu, never re-added.
        assert_eq!(
            lib.matches("PredefinedMenuItem::quit").count(),
            0,
            "lib.rs must never construct the predefined Quit — the native terminate path is the bug this road closes (§9.4, T-402)"
        );
        // The base menu stays tauri's default: the other submenus
        // (File/Edit/View/Window/Help — About, Edit, Window included)
        // are the default recipe's own, so the standard items cannot
        // regress by construction.
        assert_eq!(
            lib.matches("Menu::default").count(),
            1,
            "the quit-menu rebuild must start from tauri's default menu — the standard submenus stay the recipe's own (§9.4, T-402)"
        );
        // The road's own three ACTS (the round-2 P2-1 fix): building
        // the item and the replacement submenu pins nothing by
        // itself — a dropped install (or a dropped swap) would leave
        // every token above green and every seam test passing while
        // the SERVED menubar kept the native Quit, silently
        // restoring the D-275 bug. The swap and the install are
        // pinned as source scans the same way (the mock runtime
        // cannot construct the menu, so no behavioral oracle exists).
        assert_eq!(
            lib.matches("menu.remove(&default_app_menu)").count(),
            1,
            "the default's app submenu — the native-Quit carrier — must leave the menubar (§9.4, T-402)"
        );
        assert_eq!(
            lib.matches("menu.prepend(&app_menu)").count(),
            1,
            "the rebuilt app submenu must take the first position (§9.4, T-402)"
        );
        assert_eq!(
            lib.matches("app.set_menu(menu)").count(),
            1,
            "the rebuilt menu must actually be installed — set_menu is the road's install act (§9.4, T-402)"
        );
    }
}
