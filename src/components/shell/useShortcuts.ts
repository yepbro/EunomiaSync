// The §11.3 window-shortcut layer (T-151): ONE window-level keydown
// dispatch for the main-window shell rows of the §11.3 table — Search
// (Ctrl/Cmd+F), New instruction (Ctrl/Cmd+N), Add project
// (Ctrl/Cmd+Shift+N), Run sync (Ctrl/Cmd+Shift+Enter), Settings
// (Ctrl/Cmd+,), Help (F1). The matrix's own rows (arrows, Space, Enter
// on a cell, Shift+arrows) are the matrix's roving-tabindex machinery,
// not this table. Tray, autostart and global hotkeys are not in v1
// (D-28): everything here lives inside the window.
//
// The dispatch: a static combo table + the platform normalization +
// the single gate + the owner's actions table. App.vue is the OWNER
// (it calls this composable once in its setup and passes the seams);
// this absorbs T-157's direct keydown handler, of which the Add-project
// row was the one direct wiring (D-285's boundary record).
//
// The gate (D-260, the single owner of the UI state of windows): the
// composable itself reads `useAnyDialogOpen()` from BaseModal — every
// dialog is a BaseModal, so one reactive gate spans the app-registry
// windows (useDialogs) and the locally owned ones alike. There is no
// second gate and no parameter to fork one: a caller cannot re-point
// the gate at a ref set (the architecture review's R1 ruling — the
// "any window open" fact comes from ONE owner).
//
// The gate's SCOPE is the spec's own sentence (§11.3, the recorded
// reading in DECISIONS.md): "the library shortcuts — search, New
// instruction, Add project, and Run sync — do not fire while any
// dialog is open; Settings and Help open their windows on top of an
// open dialog". So the four library rows are gated and the
// Settings/Help rows are NOT (they must stack onto an open dialog —
// BaseModal's registry gives exactly that).
//
// Esc ("Close window") is NOT a row of this table: BaseModal's owned
// Esc flow (D-260) is the row's implementation — the topmost open
// window closes itself through the guard flow, already landed and
// pinned by BaseModal's own specs. A shell-level Esc handler would
// race that document-capture owner (and with no window open it could
// only mean closing the MAIN window — the §9.4 close-interception
// path with `sync_confirm_exit`, which is the OS chrome's business,
// not a keyboard shortcut; D-28 rules out global hotkeys). Recorded
// in DECISIONS.md.
//
// Platform normalization (strict): the modifier is Ctrl everywhere and
// Cmd (Meta) on macOS — the OTHER key must be up, so a Ctrl combo on
// macOS and a Cmd combo elsewhere fire nothing (the shortcut the user
// knows is the one that acts; Shift must match the row exactly, and
// Alt must be up). Letters match case-insensitively (Shift+N arrives
// as event.key 'N') and by the physical key as well (`event.code`),
// so a non-Latin layout's Ctrl+F — the layout character in event.key —
// still fires. The Apple test is injectable (`isMac`) so the tests
// pin both branches deterministically; the default sniffs the UA (the
// rule-3 gate: the platform fact stays behind one function).
//
// The actions table is optional per row (the T-157 openSettings
// pattern): a row whose consuming card has not landed has no action —
// the layer then dispatches nothing for it and does NOT preventDefault
// it (the app does not act on a combo it cannot serve, so the UA keeps
// the key). preventDefault happens only when the app acts. The rows
// and their seams (which card completes each — the boundary record is
// DECISIONS.md):
//
// - `search` → AppToolbar's `focusSearch()` — the real input focused;
//   the filtering behavior LANDED with the search card (T-180/D-316:
//   the input binds the owner's `searchQuery`).
// - `addProject` → useAddProjectFlow().start (T-157, landed).
// - `newInstruction` → LANDED (T-185): App.vue binds the
//   create-instruction window's owner (useDialog) — the row
//   dispatches its show(). The window is the library family's
//   CreateInstructionDialog; the row is gated like every library row
//   (it never fires under an open window).
// - `runSync` → pending the sync panel's behavior card: the sync
//   store's run() exists (T-155), but the store's production
//   instantiation (the load + the two event seams) rides the ipc.events
//   facade line that T-155 records, and the panel's own Run button is
//   still skeleton — the shortcut must not run real syncs ahead of its
//   own button and presentation.
// - `openSettings` → LANDED (T-206): App.vue binds the Settings
//   window's owner (useDialog) — the row dispatches its show(). The
//   window is self-contained (the void payload): it reads the
//   settings store itself (the shell-local owner posture, D-317
//   reading 1). The row is ungated: it opens on top of an open
//   dialog, the spec's own sentence.
// - `openHelp` → LANDED (T-214): App.vue binds the Help window's
//   owner (useDialog) — the row dispatches its show(). The window
//   renders the app-resources registry (the seed is not a
//   production fact — the T-212 boundary, D-306 reading 2).
import { onBeforeUnmount, onMounted } from 'vue'
import { useAnyDialogOpen } from '../ui/BaseModal.vue'

/** One shortcut action: the seam the owning card wires (a void thunk). */
export type ShortcutAction = () => void

/**
 * The actions table (§11.3, shell rows): each row's seam, optional
 * until its consuming card lands (see the module header for which card
 * completes which row).
 */
export type ShortcutActions = {
  /** Search — Ctrl/Cmd+F. Today: the toolbar's search input focus. */
  readonly search?: ShortcutAction
  /** New instruction — Ctrl/Cmd+N. Landed: the create-instruction
   * window's show() (T-185). */
  readonly newInstruction?: ShortcutAction
  /** Add project — Ctrl/Cmd+Shift+N. Landed: the manual-add flow. */
  readonly addProject?: ShortcutAction
  /** Run sync — Ctrl/Cmd+Shift+Enter. Pending the sync panel card. */
  readonly runSync?: ShortcutAction
  /** Settings — Ctrl/Cmd+, (ungated: opens on top). Landed: the
   * Settings window's show() (T-206). */
  readonly openSettings?: ShortcutAction
  /** Help — F1 (ungated: opens on top). Landed: the Help window's
   * show() (T-214). */
  readonly openHelp?: ShortcutAction
}

/** One row of the combo table: the key and the exact modifier state. */
type ShortcutRow = {
  readonly id: keyof ShortcutActions
  /**
   * The event.key the combo arrives as (letters match either case).
   * For the LETTER rows the physical key is accepted as well (`code`):
   * a non-Latin layout reports the layout character (a Cyrillic
   * Ctrl+F arrives as key 'а'), and the spec's Ctrl/Cmd+F is the
   * physical shortcut — the fallback matches it on every layout.
   */
  readonly key: string
  /** The physical-key fallback for a letter row ('KeyF', 'KeyN'). */
  readonly code?: string
  /** The platform modifier (Ctrl everywhere, Cmd on macOS) required. */
  readonly modifier: boolean
  /** Shift must be exactly this. */
  readonly shift: boolean
  /** The §11.3 gate scope: the four library rows hold while any dialog
   * is open; Settings/Help stack on top (the recorded reading). */
  readonly gated: boolean
}

/** The §11.3 shell rows, in table order. */
const ROWS: readonly ShortcutRow[] = [
  { id: 'search', key: 'f', code: 'KeyF', modifier: true, shift: false, gated: true },
  { id: 'newInstruction', key: 'n', code: 'KeyN', modifier: true, shift: false, gated: true },
  { id: 'addProject', key: 'n', code: 'KeyN', modifier: true, shift: true, gated: true },
  { id: 'runSync', key: 'Enter', modifier: true, shift: true, gated: true },
  { id: 'openSettings', key: ',', modifier: true, shift: false, gated: false },
  { id: 'openHelp', key: 'F1', modifier: false, shift: false, gated: false },
]

/**
 * The Apple-platform fact, behind one function (the rule-3 gate). The
 * app is desktop-only; every macOS UA carries "Mac", no Windows/Linux
 * UA does. Tests pass the explicit `isMac` option instead.
 */
const isMacPlatform = (): boolean => /Mac/i.test(navigator.userAgent)

/**
 * Whether the keydown matches the row EXACTLY: the platform modifier
 * down (pressed) and the sibling modifier up (released) — strict, the
 * normalization pin —, Shift as the row says, Alt up (an Alt combo is
 * a different shortcut on every platform), and the key matching — by
 * the layout character or, for a letter row, by the physical key
 * (`code`), so a non-Latin layout's Ctrl+F still fires.
 */
function matchesRow(row: ShortcutRow, event: KeyboardEvent, mac: boolean): boolean {
  if (event.altKey) return false
  if (event.shiftKey !== row.shift) return false
  const modifier = mac ? event.metaKey : event.ctrlKey
  const sibling = mac ? event.ctrlKey : event.metaKey
  if (row.modifier) {
    if (!modifier || sibling) return false
  } else if (modifier || sibling) {
    return false
  }
  return (
    event.key.toLowerCase() === row.key.toLowerCase() ||
    (row.code !== undefined && event.code === row.code)
  )
}

export type UseShortcutsOptions = {
  /** The owner's seams (see the module header for the landed rows). */
  readonly actions: ShortcutActions
  /** The Apple-platform override (tests); the default sniffs the UA. */
  readonly isMac?: boolean
}

/**
 * Installs the §11.3 dispatch for the calling component's lifetime:
 * call once inside a component setup (it mounts and unmounts the
 * window keydown with the component). The gate is read live at every
 * keydown, so dialogs that open later gate the rows immediately.
 */
export function useShortcuts(options: UseShortcutsOptions): void {
  const anyDialogOpen = useAnyDialogOpen()
  const mac = options.isMac ?? isMacPlatform()

  function onKeydown(event: KeyboardEvent): void {
    // A keydown another handler already claimed, or one inside an IME
    // composition (the text still being composed, not a command), is
    // not this layer's to act on.
    if (event.defaultPrevented || event.isComposing) return
    for (const row of ROWS) {
      if (!matchesRow(row, event, mac)) continue
      // The first matching row decides (the rows are disjoint combos):
      // the §11.3 gate holds the library rows while any dialog is open,
      // an unserved row dispatches nothing, and only an acting app
      // preventDefaults (the gated keydown stays the UA's business).
      if (row.gated && anyDialogOpen.value) return
      const action = options.actions[row.id]
      if (action === undefined) return
      event.preventDefault()
      action()
      return
    }
  }

  onMounted(() => window.addEventListener('keydown', onKeydown))
  onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
}
