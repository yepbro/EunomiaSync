// The §5.5 fresh-database notice's component spec (T-221; the card's
// done-when: "компонентный тест показа по флагу"). The notice renders
// iff the launch fact is true — both arms are the flag's arms, the
// degradation to false lives in the backend (an existing database,
// recovery mode), so the tests drive controlled prop fixtures and pin
// the §5.5 tip's substance on the rendered text.
//
// The shipped stylesheet is asserted as source (the
// RootWarningBanner.spec.ts style — the stylesheet IS the artifact the
// webview renders; vitest stubs CSS imports): the notice paints from
// theme tokens only, so the theme.spec.ts contrast pins (accent on
// surface-2 ≥ 4.5:1 in BOTH themes) cover it wherever it renders, and
// it reaches the webview only through main.css's import — the route is
// pinned too (the SyncPanel.spec pattern: dropping the import would
// unwire the styles with every test green).
//
// @ts-expect-error node builtins are outside the src tsconfig project —
// the theme.spec.ts preamble applies (vitest runs in Node, so the
// import resolves; the cue to remove the directive when node types are
// added).
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import FreshDbNotice from './FreshDbNotice.vue'
import { i18n } from '../../i18n'

const readSource = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8')

const noticeCss = readSource('./fresh-db-notice.css')
// The shipped route: without this import the stylesheet above never
// reaches the webview — the route itself is pinned in the source-pin
// section.
const mainCss = readSource('../../assets/main.css')

const mounted: VueWrapper[] = []

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

/** Mounts the notice with an explicit launch fact and data-dir path. */
function mountNotice(dbCreatedFresh: boolean, dataDir = ''): VueWrapper {
  const wrapper = mount(FreshDbNotice, {
    global: { plugins: [i18n] },
    props: { dbCreatedFresh, dataDir },
  })
  mounted.push(wrapper)
  return wrapper
}

// ---------------------------------------------------------------------------
// The acceptance: показ по флагу — both arms of the launch fact
// ---------------------------------------------------------------------------

describe('FreshDbNotice (§5.5, T-221)', () => {
  it('shows the notice when the launch created the database: role=status, the §5.5 substance', () => {
    const wrapper = mountNotice(true, '/home/dev/.local/share/eunomiasync')
    const notice = wrapper.find('.fresh-db-notice')
    expect(notice.exists()).toBe(true)
    // D-335 reading 5: an informational hint is polite — role="status",
    // not the root banner's warning role="alert".
    expect(notice.attributes('role')).toBe('status')
    // The decorative glyph carries no accessible name (the banner
    // icon's rule): it must not read as part of the announced text.
    expect(notice.get('.fresh-db-notice-icon').attributes('aria-hidden')).toBe('true')
    // §5.5's tip transcribed (spec §5.5's Tip line): the fresh-start
    // sentence and the backups clause, on the rendered text (the
    // catalog keys serve them; UI-020 keeps raw copy out of the
    // template — the i18n coverage test pins the keys' existence).
    const text = notice.text()
    expect(text).toMatch(/created from scratch/i)
    expect(text).toMatch(/starts with an empty database/i)
    expect(text).toMatch(/backups are not picked up without the database/i)
  })

  it('renders the data-folder line with the read path interpolated', () => {
    const wrapper = mountNotice(true, '/home/dev/.local/share/eunomiasync')
    const path = wrapper.find('.fresh-db-notice-path')
    expect(path.exists()).toBe(true)
    // §5.5 IS the Data Directory section: the hint names where the
    // data lives (the recovery screen's "Data folder" label posture).
    expect(path.text()).toBe('Data folder: /home/dev/.local/share/eunomiasync')
  })

  it('keeps the fresh-start and backups lines when the path is empty, hides the path line', () => {
    // A failed or unset read leaves the path empty — the honest
    // unavailable arm (the recovery screen's posture inverted): the
    // notice stands on the flag alone, only the path line hides.
    const wrapper = mountNotice(true)
    expect(wrapper.find('.fresh-db-notice-path').exists()).toBe(false)
    const text = wrapper.find('.fresh-db-notice').text()
    expect(text).toMatch(/created from scratch/i)
    expect(text).toMatch(/backups are not picked up without the database/i)
  })

  it('renders nothing when the flag is false (an existing database, recovery mode)', () => {
    const wrapper = mountNotice(false, '/home/dev/.local/share/eunomiasync')
    expect(wrapper.find('.fresh-db-notice').exists()).toBe(false)
  })

  it('follows the flag live: a flip unmounts the region, a flip back remounts it', async () => {
    // A launch's fact never flips mid-run (the backend owns it), but
    // the component's contract IS the prop — the reactivity arms pin
    // that the v-if reads the live value, not a mount-time snapshot.
    const wrapper = mountNotice(true)
    expect(wrapper.find('.fresh-db-notice').exists()).toBe(true)
    await wrapper.setProps({ dbCreatedFresh: false })
    expect(wrapper.find('.fresh-db-notice').exists()).toBe(false)
    await wrapper.setProps({ dbCreatedFresh: true })
    expect(wrapper.find('.fresh-db-notice').exists()).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Source pins: the shipped stylesheet and its route into the webview
// ---------------------------------------------------------------------------

/** Removes CSS comments so prose cannot fake a declaration. */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

describe('the shipped notice stylesheet (source pins)', () => {
  it('main.css ships the notice stylesheet in the shell family block', () => {
    const css = stripComments(mainCss)
    const notice = css.indexOf("@import '../components/shell/fresh-db-notice.css'")
    expect(notice, 'the notice stylesheet must be imported by main.css').toBeGreaterThan(-1)
    // The import's position after the banner's line is the DOM-order
    // convention — the selectors never overlap, so the order carries
    // no cascade fact (the banner's r1 F4 ruling).
  })

  it('paints from theme tokens only — no hex literal, no CSS color function', () => {
    const css = stripComments(noticeCss)
    // The pairs theme.spec.ts contrast-pins in both themes; the
    // notice's whole look rides them (accent tone — informational,
    // not the warning's --warning).
    expect(css).toContain('color: var(--accent)')
    expect(css).toContain('color: var(--ink-muted)')
    expect(css).toContain('background: var(--surface-2)')
    expect(css).toContain('var(--border)')
    // No color outside the token system: hex and the CSS color
    // functions would all introduce a value the two-theme contrast
    // pins have never seen (the banner's r1 F5 rule).
    expect(css).not.toMatch(
      /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|hwb\(|lab\(|lch\(|oklab\(|oklch\(|color-mix\(|light-dark\(|device-cmyk\(/i,
    )
    // No authored motion (D-257): a standing notice has none, and
    // motion.css's universal gate stays the single motion switch.
    expect(css).not.toMatch(/transition|animation/)
  })
})
