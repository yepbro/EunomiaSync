// The settings store (T-156): the §6.5 settings behind the wire →
// view-model boundary — the §7.10 Settings module's `settings_get`
// read and `settings_set` write.
//
// The boundary rules (the 2026-11-26 architecture review, per the
// T-153/T-154/T-155 precedents):
// - The store serves ONLY the typed view-model (`Settings`,
//   src/stores/settings/types.ts); the wire's FLAT
//   `SettingItem { key, value }` list is parsed and range-checked by
//   ./mappers and nothing raw crosses out of here (the §7.10 error
//   envelope itself stays the sanctioned raw exception — the error
//   surface's input, the D-272 precedent).
// - Identity is N/A in the id sense: the §6.5 dotted KEY is the
//   identity (keys are identifiers, not content — SEC-008; the wire
//   docs name the key the journal entry's designated carrier).
// - No events: the §7.10 event list names no settings event, and a
//   single-user app has the UI as the only writer (the D-277 posture —
//   library state changes only through its own store's writes). No
//   seam, no buffer; the load machinery is the generation gate alone
//   (the T-154 shape, minus the buffer).
//
// Load posture: `settings_get` under the generation gate — a read
// superseded by a later start (load or save) installs nothing. A failed
// read keeps the last good values and records the §7.10 envelope for
// the region's error surface (UI-011's presentation is the consuming
// card's); a rejection that is not an envelope is outside the wire
// contract (a wiring bug): it marks the failure without pretending to
// be a presentable error. The mapper call sits OUTSIDE the rejection
// catch: a wire lie in the answer propagates loudly instead of
// disguising itself as a load failure (the T-155 round-2 shape).
//
// Write posture: `save(next)` diffs the typed objects (./mappers
// `toChanges`) and calls `settings_set` once — all-or-nothing on the
// wire, the response the FRESH full map read inside the same
// transaction (the wire docs: no second round trip). The write is a
// state fact newer than any in-flight read, so it bumps the generation
// (the T-154 rule) before dialing; its install is generation-gated, and
// a successful save under the newest generation also clears the load
// failure flags — the save's fresh map is the store's most recent wire
// answer, its success the flags' truth too (a stale envelope would
// outlive the recovery; the sync refresh posture). A refusal returns
// `{ ok, error }` to the caller and touches NO state (the library
// store's write posture); the interaction-scoped presentation is the
// calling card's. The range validation of the WRITTEN values stays the
// wire's (the backend's `SettingValue::from_json`): the frontend keeps
// ONE §6.5 range source — the read-side validator table — and does not
// duplicate the write-path checks; a refused value surfaces as the
// typed envelope with the store state untouched (the window's
// "previous value stays until it is fixed", DEF-001, is exactly this).
//
// The empty-diff reading (D-284): the backend REFUSES an empty changes
// list (`E_VALIDATION`, commands.rs `validated_settings_changes` — the
// loud choice: "the screen must call only when something changed"). The
// store owns the diff, so it knows a no-op before dialing and refuses
// it at the seam with the wire's own envelope triple — no round trip
// spent on a call the contract names as a caller bug, one refusal shape
// for the screen either way. The sentence is pinned against the mock's
// empty-list arm through the seam in the store spec (both layers state
// the same contract literal). The wire's duplicate-key arm is NOT
// mirrored: the typed diff cannot produce duplicates (one check per
// unique wire key), and the mock's arm stays contract-covered through
// the seam test instead.

import { ref } from 'vue'
import { defineStore } from 'pinia'
import { ipc } from '../../ipc'
import type { AppErrorWire } from '../../ipc'
import type { SettingItem } from '../../ipc/contract'
import { toChanges, toSettings } from './mappers'
import type { Settings } from './types'

/** The `settings_set` call's outcome, as the calling card consumes it. */
export type SaveOutcome =
  { readonly ok: true } | { readonly ok: false; readonly error: AppErrorWire | null }

/**
 * Is this rejection the §7.10 envelope the contract promises? The
 * discriminative fields all must hold — an envelope without its params
 * record is not one either (a future AppErrorAlert consumer would
 * render `params` as undefined). (Private copy of the T-153 guard, its
 * third store-local twin: the shared extraction awaits its own card —
 * the stores must not import each other for a helper.)
 */
function asAppErrorWire(value: unknown): AppErrorWire | null {
  if (typeof value !== 'object' || value === null) return null
  const candidate = value as { code?: unknown; message_key?: unknown; params?: unknown }
  const paramsIsRecord =
    typeof candidate.params === 'object' &&
    candidate.params !== null &&
    !Array.isArray(candidate.params)
  return typeof candidate.code === 'string' &&
    typeof candidate.message_key === 'string' &&
    paramsIsRecord
    ? (value as AppErrorWire)
    : null
}

/**
 * The empty-save refusal, pre-empted at the store seam: the EXACT
 * envelope the wire answers for an empty changes list (commands.rs
 * `validated_settings_changes` → `rejected_setting("changes", "",
 * "at least one change is required")`; the mock twin's arm is its
 * consistency twin, pinned side by side in the store spec). The
 * `message_key` is the real `ErrorCode::message_key` default for
 * `E_VALIDATION` (src-tauri/src/errors.rs) — no mock-local
 * approximation.
 */
const EMPTY_CHANGES_ERROR: AppErrorWire = {
  code: 'E_VALIDATION',
  message_key: 'errors.validation',
  params: { key: 'changes', value: '', reason: 'at least one change is required' },
  details: null,
}

/** The settings store: call `useSettingsStore()` inside a Pinia scope. */
export const useSettingsStore = defineStore('settings', () => {
  /**
   * The typed §6.5 settings, as the last successful wire answer mapped
   * them; null until the first successful load (the store fabricates no
   * defaults — the DEV seed's demo values are not state). The §7.2
   * window's converting card gates its controls on a settled load.
   */
  const values = ref<Settings | null>(null)
  /** A load() call has settled (successfully or not) under the newest generation. */
  const loaded = ref(false)
  /** The failed read's §7.10 envelope, when the contract held. */
  const loadError = ref<AppErrorWire | null>(null)
  /** A read failed — set even when the rejection was not an envelope. */
  const loadFailed = ref(false)
  /**
   * The read/write generations, for overlap: `load` #N is superseded
   * the moment #N+1 starts, and only the newest generation performs the
   * aftermath. A save bumps the gate too (the T-154 rule): its answer
   * is a write newer than any snapshot an in-flight read can carry.
   */
  let loadGeneration = 0

  /**
   * Loads the settings: `settings_get` under the generation gate,
   * the answer mapped by ./mappers `toSettings` (the flat list parsed,
   * range-checked, validated COMPLETE — a wire lie throws loudly
   * instead of disguising itself as a load failure). A failed read
   * keeps the last good values and records the envelope.
   */
  async function load(): Promise<void> {
    const generation = ++loadGeneration
    try {
      let items: SettingItem[]
      try {
        items = await ipc.commands.settingsGet()
      } catch (caught: unknown) {
        // A superseded read's failure marks nothing: the newest
        // generation's outcome is the state that stands.
        if (generation !== loadGeneration) return
        loadError.value = asAppErrorWire(caught)
        loadFailed.value = true
        return
      }
      if (generation !== loadGeneration) return
      // Outside the rejection catch on purpose (the mapper-throw rule).
      values.value = toSettings(items)
      loadError.value = null
      loadFailed.value = false
    } finally {
      // The aftermath belongs to the newest generation alone.
      if (generation === loadGeneration) loaded.value = true
    }
  }

  /**
   * Saves the next settings: diffs `values` against `next`
   * (./mappers `toChanges`), refuses the empty diff at the seam (the
   * wire's own envelope, no round trip — see the module comment), and
   * applies the changes through `settings_set` — all-or-nothing on the
   * wire, the response the fresh full map installed here.
   *
   * Exits:
   * - empty diff → `{ ok: false, error: EMPTY_CHANGES_ERROR }`, no wire
   *   call, no state touched.
   * - a refused write (an out-of-range value the wire rejects; the
   *   frontend does not duplicate the write-path range checks) →
   *   `{ ok: false, error }`, values and flags untouched.
   * - a non-envelope rejection (a wiring bug) → `{ ok: false, error:
   *   null }` — a failure the contract cannot present.
   * - a superseded save (a newer save or load started after this one)
   *   → `{ ok: true }`: the wire committed, but a newer answer owns
   *   the state, so this response installs nothing and clears no flags.
   * - success → the fresh map installed, the failure flags cleared
   *   (this answer is the store's most recent wire interaction).
   *
   * `values === null` (a save before the first successful load — a
   * settled-but-failed first load leaves the same null) is a wiring
   * bug and THROWS — the diff has no honest answer without the stored
   * baseline, and a silent fabricate-then-save would hide the ordering
   * bug (the MatrixActions loud-stub idiom).
   */
  async function save(next: Settings): Promise<SaveOutcome> {
    const current = values.value
    if (current === null) {
      throw new Error('settings save before the first successful load')
    }
    const changes = toChanges(current, next)
    if (changes.length === 0) {
      return { ok: false, error: EMPTY_CHANGES_ERROR }
    }
    // The write supersedes every read in flight: its answer is newer
    // than any snapshot they can carry (the T-154 rule).
    const generation = ++loadGeneration
    let fresh: SettingItem[]
    try {
      fresh = await ipc.commands.settingsSet(changes)
    } catch (caught: unknown) {
      // A refused write touches NOTHING: the §6.5 window's "the
      // previous value stays" (DEF-001) is this arm.
      return { ok: false, error: asAppErrorWire(caught) }
    }
    if (generation !== loadGeneration) return { ok: true }
    // Outside the rejection catch on purpose (the mapper-throw rule):
    // a wire lie in the fresh map propagates loudly. The window is the
    // recorded honest limit — unreachable through the command family
    // (the wire refuses invalid writes; single-user app), and the last
    // good values stay until the next settled read either way.
    values.value = toSettings(fresh)
    // This save is the store's most recent wire attempt: its success is
    // the failure flags' truth too (a prior failed load's stale
    // envelope would outlive the recovery).
    loadError.value = null
    loadFailed.value = false
    return { ok: true }
  }

  return {
    values,
    loaded,
    loadError,
    loadFailed,
    load,
    save,
  }
})
