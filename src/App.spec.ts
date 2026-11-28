import { describe, expect, it } from 'vitest'
import { mountApp } from './mount-app'
import { ipc } from './ipc'

// The shell contract (T-363): the main window renders the root warning
// banner (T-168), the toolbar, the matrix frame and the sync panel.
// The banner's fact is the ONE landed IPC consumption: App.vue reads
// app_info's `running_as_root` once on mount (NFR-023; the backend
// owns the Linux-only gate — D-266 reading 1). The rest of the shell
// data still rides the seed (src/dev/seed) through a DEV-guarded
// dynamic import, which the Vitest environment (DEV) resolves; T-212
// wires projects_list/matrix data back into this window. The mount
// itself (the D-218 seed-timing harness, shared with theme.spec.ts)
// lives in ./mount-app.

// The .vue raw-source scan (the i18n.spec.ts pattern): App.vue must
// not import the generated bindings — components reach the backend
// only through the ipc facade (D-003, the durable rule; the old
// provisional "no IPC at all" pin retired when T-168 landed the
// app_info consumption). The import-statement shape keeps the check
// off App.vue's comments, which talk ABOUT the IPC handover.
const APP_SOURCES: Record<string, string> = import.meta.glob('./App.vue', {
  query: '?raw',
  import: 'default',
  eager: true,
})

describe('App (the main-window shell, T-363)', () => {
  it('renders the toolbar, the matrix frame and the sync panel', async () => {
    const wrapper = await mountApp()
    expect(wrapper.find('header.toolbar').exists()).toBe(true)
    expect(wrapper.find('main.matrix-wrap').exists()).toBe(true)
    expect(wrapper.find('footer.syncbar').exists()).toBe(true)
  })

  it('renders the localized level-1 window heading', async () => {
    const wrapper = await mountApp()
    const heading = wrapper.find('h1')
    expect(heading.exists()).toBe(true)
    expect(heading.text()).toBe('EunomiaSync')
  })

  it('feeds the project filter from the seed (All projects + the tracked set)', async () => {
    const wrapper = await mountApp()
    const options = wrapper.findAll('select.filter option')
    // The seed's eight demo projects plus the "All projects" option.
    expect(options.length).toBe(9)
    expect(options[0]?.text()).toBe('All projects')
    expect(options.map((option) => option.text())).toContain('EunomiaSync')
    expect(options.map((option) => option.text())).toContain('utils/deja-vu')
  })

  it('renders the seed hidden-instruction count next to "Show hidden"', async () => {
    const wrapper = await mountApp()
    // Two concealed rows in the demo library (Docstring format, PR
    // review checklist).
    expect(wrapper.find('.toggle-count').text()).toBe('2')
  })

  it('renders the seed sync facts (last-sync stamp, unsynced counter)', async () => {
    const wrapper = await mountApp()
    expect(wrapper.find('.sync-last strong').text()).toBe('19 Nov 2026, 14:32 (UTC+3)')
    expect(wrapper.find('.sync-counter .badge').text()).toBe('4')
    expect(wrapper.find('.sync-counter').text()).toContain('4 projects with unsynced changes')
  })

  it('keeps the selection cluster hidden while no rows are selected', async () => {
    const wrapper = await mountApp()
    // No selection state in the skeleton (UI-010 is the matrix card's).
    expect(wrapper.find('.selected-chip').attributes('hidden')).toBeDefined()
    expect(wrapper.find('header.toolbar .btn-ghost[hidden]').exists()).toBe(true)
  })

  it('renders the seed library rows — no empty state once rows exist', async () => {
    const wrapper = await mountApp()
    // T-364 renders the seed's library in the frame's tbody (9 headings
    // + 24 instructions); the UI-012 empty state shows only when the
    // row list is empty.
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    expect(wrapper.findAll('.matrix tbody tr')).toHaveLength(33)
    expect(wrapper.find('.matrix tbody .row-heading').text()).toContain('General')
  })

  it('imports no bindings module', () => {
    for (const [file, source] of Object.entries(APP_SOURCES)) {
      // The static import, the re-export and the dynamic-import shapes
      // all violate D-003 (review r1 F6); the global enforcement is the
      // facade's own future ESLint line — this pin is App.vue's charter.
      expect(
        source,
        `${file} must import no generated bindings (D-003: the facade is the access point)`,
      ).not.toMatch(/(from|import)\s*\(?\s*['"][^'"]*bindings[^'"]*['"]/)
    }
    expect(Object.keys(APP_SOURCES).length).toBeGreaterThan(0)
  })

  it('keeps the root warning hidden on the mock app_info arm (not root)', async () => {
    // The mock serves a fixed running_as_root: false (the frozen layer,
    // T-372) — the dev-mock posture never shows the banner.
    const wrapper = await mountApp()
    expect(wrapper.find('.root-warning').exists()).toBe(false)
  })

  it('shows the root warning above the toolbar when app_info reports root', async () => {
    // The true arm through the facade's own seam: a runtime stub of
    // the commands object (no module mocks — D-266 reading 3). The
    // stub's payload is the mock's canned shape with only the flag
    // flipped, so the test isolates exactly the fact under test.
    // The seam's two invariants (review r1 F9): Vitest runs this
    // file's tests sequentially — a concurrent describe would leak the
    // stub into the false arm; and the captured method is called
    // unbound (`real()`), sound because the mock's appInfo reads no
    // `this`.
    const real = ipc.commands.appInfo
    const rootInfo = { ...(await real()), running_as_root: true }
    ipc.commands.appInfo = async () => rootInfo
    try {
      const wrapper = await mountApp()
      const banner = wrapper.find('.root-warning')
      expect(banner.exists()).toBe(true)
      expect(banner.text()).toMatch(/owned by root/)
      // The placement: the shell column's first visible row, above
      // the toolbar (NFR-023's standing warning posture, D-266).
      const after = banner.element.nextElementSibling
      expect(after?.classList.contains('toolbar')).toBe(true)
    } finally {
      ipc.commands.appInfo = real
    }
  })

  it('keeps the shell whole when app_info fails: no banner, the regions intact', async () => {
    // The rejection arm (review r1 F1): D-266 reading 2's "a failed
    // fetch leaves the banner hidden" is behavior — the shell must not
    // break over a warning's fact, so this arm pins both halves: the
    // banner stays hidden AND the shell's three regions still render.
    const real = ipc.commands.appInfo
    ipc.commands.appInfo = async () => {
      throw new Error('app_info failed')
    }
    try {
      const wrapper = await mountApp()
      expect(wrapper.find('.root-warning').exists()).toBe(false)
      expect(wrapper.find('header.toolbar').exists()).toBe(true)
      expect(wrapper.find('main.matrix-wrap').exists()).toBe(true)
      expect(wrapper.find('footer.syncbar').exists()).toBe(true)
    } finally {
      ipc.commands.appInfo = real
    }
  })
})
