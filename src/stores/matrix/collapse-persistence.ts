// The collapse persistence bridge (T-430, D-394): the one seam between
// the matrix UI-state owner's `collapsedSectionIds` and the §6.5
// settings family's `ui.tree_collapse` key — UI-004's "saving that
// state between launches".
//
// App.vue calls `useCollapsePersistence(matrixUi)` exactly once, right
// where it creates the owner (the same single-owner rule as
// `useMatrixUi` itself: a second bridge would double-write the key).
// The composable composes the settings store itself (the useScanFlow
// idiom — composables compose stores, stores never import each other).
//
// Load posture — ADOPT-ONCE: the settings load starts at bridge setup
// (a read is journal-free; the Settings window's later load-on-open
// supersedes it through the store's generation gate), and the stored
// set is adopted into the owner on the FIRST settled successful read —
// an `immediate` watch over `values`, so a remount re-loads and
// re-adopts (a bridge setup owns its own read). A caret toggle that
// lands DURING the load flight wins: the touched owner keeps its
// session state and the stored set is never re-applied over it (the
// user's live intent outranks the flight; the next toggle persists
// over it through the composer).
//
// Write posture — SAVE-ON-CHANGE: every owner set replacement (the
// caret's wholesale replacement, the D-316 posture) folds into the
// store's `saveTreeCollapse` — the D-304 fold discipline: the composer
// reads `values` once, the diff rides `toChanges`, the wire carries
// only the changed key. The outcome is deliberately unobserved here:
// the caret has no error region, the store's `values` stay untouched
// on a refusal, and the next toggle re-diffs from the truth (D-394's
// write posture). The ADOPTION-caused set replacement is not special-
// cased: it folds in like any write, and the store's empty-diff seam
// refusal absorbs the no-op round trip (the adopted set IS the stored
// set — nothing to send).
//
// The search interplay needs no machinery here: the grid's bypass
// never reads the set and clearing the search restores it (the D-316
// walk) — the persisted set is the same set, so the restore oracle
// carries over unchanged.

import { watch } from 'vue'
import { useSettingsStore } from '../settings/store'
import { fireAndForget } from '../../lib/fire-and-forget'
import type { MatrixUi } from './ui'

/**
 * Wires the owner's collapse set to the settings store (load once,
 * save on change). Call inside App.vue's setup, exactly once, on the
 * ONE owner instance.
 */
export function useCollapsePersistence(matrixUi: MatrixUi): void {
  const settings = useSettingsStore()

  // The startup read (journal-free; each bridge setup starts its own —
  // a remount re-reads, the generation gate makes later loads
  // supersede earlier ones, and the Settings window's load-on-open
  // supersedes both). Fire-and-forget through the helper (D-435): a
  // contract-bug rejection is console-logged at the one seam, never
  // an unhandled rejection.
  fireAndForget(settings.load())

  // The adoption gate: true once the stored set has been applied (or
  // skipped as untimely), true when a toggle landed before any
  // settled read (the touched arm — the session state outranks the
  // flight). Either way the watch never writes twice.
  let settled = false

  // The startup adoption: the first settled successful read's list
  // becomes the owner's set (a fresh Set — the wholesale replacement
  // posture; a stored list round-trips into the same order).
  watch(
    () => settings.values?.ui.treeCollapse,
    (stored) => {
      if (settled || stored === undefined) return
      settled = true
      matrixUi.collapsedSectionIds.value = new Set(stored)
    },
    { immediate: true },
  )

  // The save-on-change half (D-394): the caret's set replacements fold
  // into the composer; the outcome is unobserved (the posture above).
  // A write before the first settled load also marks the gate — the
  // touched owner must not be overwritten by the flight's outcome.
  // The SYNC flush is the touched arm's order-independence (round-1
  // P3-4): `settled` is raised at the WRITE, not at the next flush — a
  // set replacement and the load's settlement landing in the same
  // flush cannot let the adoption watcher (registered first) overwrite
  // the user's toggle before the save watcher raises the gate.
  watch(
    matrixUi.collapsedSectionIds,
    (set) => {
      settled = true
      settings.saveTreeCollapse([...set]).catch(() => {
        // The loud-throw twin (save()'s wire-lie mapper arm) is
        // unreachable through the command family (the wire refuses
        // invalid writes — D-394's posture); a rejection here would
        // surface as an unhandled one, so the arm is dropped under the
        // same unobserved-outcome posture instead (round-1 P3-5).
      })
    },
    { flush: 'sync' },
  )
}
