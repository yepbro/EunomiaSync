// The toolbar's bulk-assignment flow (T-183, §7.4 bulk operations, S6,
// UI-010, NFR-021, D-347): the state machine between the AppToolbar
// "Assign to projects…" entry (the button the selection shows) and the
// settled sends — the shell's flow-composable family (the
// useAddProjectFlow/useScanFlow posture; App.vue is the flow's owner,
// the T-149 owner rule). The windows are the shell-local dialog states
// (BulkAssignDialog the multi-select, BulkConfirmDialog the shared
// renderer — the column flow's exact shape, D-324 reading 6); the
// derivation and the send are the pure module's (row-bulk.ts) and the
// store's (`assignmentsBulk`, one call = one transaction, §7.4's AC).
//
// THE SERVED SEAM (D-347 reading 4 — the T-184 mirror): `start()`
// requires EVERY selected token to resolve to a served instruction row
// (the library store's `byId` — loaded exactly when the matrix is
// store-fed). SINCE T-453/D-428 the seam is FED: the grid writes the
// selection tokens through ui.ts's selectionToken (the served DB-002
// ids in the live app), the resolution succeeds and the flow is live.
// The seed demo world keeps its own posture: its tokens are the demo
// model's names, nothing resolves, the click stays inert — nothing
// opens, nothing sends. The flow's battery pins both worlds over the
// REAL mock IPC; the rendered notice's pin lives in App.spec.ts (the
// real markup — the flow harness's mirror shrank away with this
// wiring, its own comment's recorded promise).
//
// THE ARM ORDER (D-347 reading 7): the derivation runs at APPLY time
// (the dialog's close — fire time, no latch: the then-current facts,
// the column flow's posture). `affectedCount` 0 → nothing sends (the
// no-op posture, D-324 reading 3 — the projection may still settle the
// already-assigned notice); 1–9 → one direct send; ≥ 10 (the shared
// `BULK_CONFIRM_THRESHOLD`) → the confirmation asks with the count and
// the plan SNAPSHOTS (confirm-what-you-saw — the header's `pendingBulk`
// posture: the continue send carries exactly the plan the count stated,
// even if the selection folds in between). The send answers
// fire-and-forget at the store layer: a refusal folds nothing (the
// family's quiet posture, D-314 P2-5) and records into the store's
// writeError — the grid's region alert renders it (D-439); an `ok`
// settles the already-assigned notice (D-347 reading 8) from the
// arm-time projection.
//
// THE MODELS: the dialog's checked-project ids and picked variant ride
// v-model (the ScanDialog posture); the composable resets both at every
// start, and the variant block exists only when exactly one row rides
// (the payload's contract — so the wire's variant-with-one-row rule and
// the flow's shapes stay 1:1; the main choice travels as the wire's
// null, D-314's active-main selector posture).
import { ref, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { BulkAssignPayload, BulkAssignResult } from './BulkAssignDialog.vue'
import type { BulkConfirmPayload, BulkConfirmResult } from './BulkConfirmDialog.vue'
import type { LibraryInstructionRow } from '../../stores/library/types'
import { useLibraryStore } from '../../stores/library/store'
import { useProjectsStore } from '../../stores/projects/store'
import type { MatrixUi } from '../../stores/matrix/ui'
import { columnAvailable } from './row-bulk'
import { useDialog, type Dialog } from '../ui/useDialog'
import { fireAndForget } from '../../lib/fire-and-forget'
import { BULK_CONFIRM_THRESHOLD } from './column-bulk'
import { buildRowBulkPlan, type RowBulkPlan } from './row-bulk'

/** The flow's surface (the owner binds the dialogs and the models). */
export type BulkAssignFlow = {
  /** The toolbar entry's arm (the unresolved-token seam stays inert —
   *  the seed demo's world; the live world's served ids resolve). */
  start(): void
  /** The multi-select window's state (the owner mounts it while open). */
  readonly dialog: Dialog<BulkAssignPayload, BulkAssignResult>
  /** The shared confirmation's state (the owner mounts it while open). */
  readonly confirmDialog: Dialog<BulkConfirmPayload, BulkConfirmResult>
  /** The checked projects' ids (the dialog's v-model). */
  readonly selection: Ref<readonly string[]>
  /** The picked variant's wire id; `null` = the main (the dialog's v-model). */
  readonly variantId: Ref<string | null>
  /** The already-assigned notice's text; null while silent. */
  readonly notice: Ref<string | null>
}

/** The flow's dependencies: the ui owner rides in (the T-153/T-155
 *  idiom — the app passes its owner, the tests pass their own; no
 *  provider coupling inside the composable). */
export type BulkAssignFlowDeps = {
  readonly ui: MatrixUi
}

/** The single selected row's variant choices, the main first (the
 *  demo's display shape): the main row travels as the wire's null (the
 *  active-main selector — no caller picks a main id that could go
 *  stale), each alternative as its own id. */
const variantChoices = (row: LibraryInstructionRow): BulkAssignPayload['variants'] => {
  const main = row.variants.filter((variant) => variant.isMain)
  const rest = row.variants.filter((variant) => !variant.isMain)
  return [
    ...main.map((variant) => ({ id: null, name: variant.name })),
    ...rest.map((variant) => ({ id: variant.id, name: variant.name })),
  ]
}

/**
 * Creates the flow state — App.vue's job, exactly once, inside its
 * setup (the i18n composer and an active Pinia are the caller's).
 */
export function useBulkAssignFlow(deps: BulkAssignFlowDeps): BulkAssignFlow {
  const { ui } = deps
  const { t, n } = useI18n()

  const dialog = useDialog<BulkAssignPayload, BulkAssignResult>()
  const confirmDialog = useDialog<BulkConfirmPayload, BulkConfirmResult>()
  const selection = ref<readonly string[]>([])
  const variantId = ref<string | null>(null)
  const notice = ref<string | null>(null)
  /**
   * The flow's epoch (T-451): every start moves it; a notice settling
   * from an older epoch is dropped — a late answer never buries a
   * fresh start's clean state (the loadGeneration idiom). Plain
   * mutable: nothing here needs reactivity.
   */
  let flowEpoch = 0

  /**
   * The arm the open confirmation stands over — the plan SNAPSHOTTED at
   * the apply arm (confirm-what-you-saw: the continue send carries
   * exactly it). A plain variable on purpose — nothing here needs
   * reactivity (the header's `pendingBulk` posture).
   */
  let pendingPlan: RowBulkPlan | null = null

  /** The toolbar entry (D-347 reading 4): the served seam's guard, the
   *  payload from the served columns and — for exactly one selected
   *  row — its main-first variant choices. FED since T-453/D-428: the
   *  grid's selection tokens are the served ids (selectionToken), so
   *  the resolution below succeeds in the live app; the seed demo's
   *  name tokens resolve to nothing and the start stays inert there. */
  const start = (): void => {
    flowEpoch += 1
    notice.value = null
    const library = useLibraryStore()
    const projects = useProjectsStore()
    const selected = [...ui.selectedRowIds.value]
    const rows: LibraryInstructionRow[] = []
    for (const token of selected) {
      const row = library.byId.get(token)
      // The unresolved-token arm (the seed world: the tokens are
      // names, nothing resolves) — the click stays inert, nothing
      // opens, nothing sends.
      if (row === undefined || row.kind !== 'instruction') return
      rows.push(row)
    }
    if (rows.length === 0) return
    const single = rows.length === 1 ? rows[0] : null
    selection.value = []
    variantId.value = null
    dialog.show({
      projects: projects.columns.map((column) => ({
        id: column.id,
        name: column.name,
        color: column.color,
        // The marking's fact (T-450) through the ONE derivation
        // (row-bulk's exported probe — no second availability machine):
        // the dialog only explains, the apply-time plan re-derives.
        unavailable: !columnAvailable(column.status),
      })),
      variants: single === null ? undefined : variantChoices(single),
    })
  }

  /**
   * The fire-time plan (the apply arm's derivation, D-347 readings
   * 5–7): the checked projects ride the payload's (column) order, the
   * selection rides the store's document order, the cells ride the
   * served `cellFor`.
   */
  const planOf = (): RowBulkPlan => {
    const library = useLibraryStore()
    const projects = useProjectsStore()
    const checkedProjects = projects.columns
      .filter((column) => selection.value.includes(column.id))
      .map((column) => ({ id: column.id, status: column.status }))
    return buildRowBulkPlan({
      selectedIds: [...ui.selectedRowIds.value],
      documentOrderIds: library.rows
        .filter((row) => row.kind === 'instruction')
        .map((row) => row.id),
      checkedProjects,
      variantId: variantId.value,
      variantName:
        dialog.payload?.variants?.find((choice) => choice.id === variantId.value)?.name ?? '',
      cellOf: (instructionId, projectId) => library.cellFor(instructionId, projectId),
    })
  }

  /** The confirmation's count line (D-347 reading 7): the main/default
   *  arm reuses the column flow's exact-fit string; a picked
   *  alternative names it (the frozen matrix.json carries no such key —
   *  the line is the shell's). */
  const countLine = (plan: RowBulkPlan): string =>
    plan.variantId === null
      ? t('matrix.columnBulk.confirmAssign', { count: n(plan.affectedCount) }, plan.affectedCount)
      : t(
          'shell.bulk.variantCountLine',
          { name: plan.variantName, count: n(plan.affectedCount) },
          plan.affectedCount,
        )

  /**
   * The already-assigned notice (D-347 reading 8): the arm-time
   * projection's projects, resolved to their display names in the
   * payload order; a project the store no longer carries is dropped
   * (a stale id is not a name). Custom-only projects were never in the
   * projection (MAIN-007's exclusion — reading 8's scope).
   */
  const settleNotice = (plan: RowBulkPlan, atApply: number): void => {
    // The epoch gate (T-451): a notice from an older flow run is
    // dropped — a late answer never buries a fresh start's clean
    // state.
    if (atApply !== flowEpoch) return
    if (plan.alreadyProjectIds.length === 0) return
    const projects = useProjectsStore()
    const names = plan.alreadyProjectIds
      .map((id) => projects.byId.get(id)?.name)
      .filter((name): name is string => name !== undefined)
    if (names.length === 0) return
    notice.value = t('shell.bulk.alreadyNotice', { names: names.join(', ') })
  }

  /**
   * The one send (§7.4's AC — one transaction). Fire-and-forget at the
   * store layer (the quiet posture, D-314 P2-5: the outcome folds
   * nothing on a refusal and never rejects); SINCE D-439 the refusal
   * records into the store's `writeError` for the grid's region alert
   * (the actions layer's recording shape — this flow's send is the one
   * matrix surface that goes store-direct, so the recording lives at
   * its own send site; the send follows the assign window's close, so
   * the refusal arises while no dialog stands — the region rule).
   * An `ok` settles the notice from the plan's projection.
   */
  const send = async (plan: RowBulkPlan): Promise<void> => {
    const atSend = flowEpoch
    const store = useLibraryStore()
    store.writeError = null
    const outcome = await store.assignmentsBulk(
      plan.instructionIds,
      plan.projectIds,
      true,
      plan.variantId,
    )
    if (!outcome.ok) {
      if (outcome.error !== null) store.writeError = outcome.error
      return
    }
    settleNotice(plan, atSend)
  }

  // The assign window's answer (the T-149 contract: the owner inspects
  // the typed result after the close). 'apply' derives the fire-time
  // plan and arms; 'cancel'/'close' drop everything.
  watch(
    () => dialog.open,
    (open) => {
      if (open) return
      if (dialog.result !== 'apply') return
      const plan = planOf()
      if (plan.affectedCount === 0) {
        // The no-op posture (D-324 reading 3): nothing hits the wire;
        // the projection alone settles the notice (the all-already
        // apply's honest answer), silence when nothing is warned.
        settleNotice(plan, flowEpoch)
        return
      }
      if (plan.affectedCount >= BULK_CONFIRM_THRESHOLD) {
        pendingPlan = plan
        confirmDialog.show({ text: countLine(plan) })
        return
      }
      fireAndForget(send(plan))
    },
  )

  // The confirmation's answer: 'continue' sends the snapshot;
  // 'cancel'/'close' drop it and clear the arm (the header's watcher).
  watch(
    () => confirmDialog.open,
    (open) => {
      if (open) return
      const pending = pendingPlan
      pendingPlan = null
      if (pending === null || confirmDialog.result !== 'continue') return
      fireAndForget(send(pending))
    },
  )

  return {
    start,
    dialog,
    confirmDialog,
    selection,
    variantId,
    notice,
  }
}
