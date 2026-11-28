// The NFR-023 root-warning banner's component spec (T-168; the card's
// done-when: "компонентный тест показа по флагу"). The banner renders
// iff the launch fact is true — both arms are the flag's arms, the
// platform gate lives in the backend (D-266 reading 1), so the tests
// drive controlled prop fixtures and pin the spec's literals on the
// rendered text.
//
// The shipped stylesheet is asserted as source (the theme.spec.ts /
// SyncPanel.spec.ts style — the stylesheet IS the artifact the webview
// renders; vitest stubs CSS imports): the banner paints from theme
// tokens only, so the theme.spec.ts contrast pins (warning-on-surface-2
// ≥ 4.5:1 in BOTH themes) cover it wherever it renders, and it reaches
// the webview only through main.css's import — the route is pinned too
// (the SyncPanel.spec pattern: dropping the import would unwire the
// styles with every test green).
//
// @ts-expect-error node builtins are outside the src tsconfig project —
// the theme.spec.ts preamble applies (vitest runs in Node, so the
// import resolves; the cue to remove the directive when node types are
// added).
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import RootWarningBanner from './RootWarningBanner.vue'
import { i18n } from '../../i18n'

const readSource = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8')

const bannerCss = readSource('./root-warning-banner.css')
// The shipped route: without this import the stylesheet above never
// reaches the webview — the route itself is pinned in the source-pin
// section.
const mainCss = readSource('../../assets/main.css')

const mounted: VueWrapper[] = []

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

/** Mounts the banner with an explicit launch fact (the flag under test). */
function mountBanner(runningAsRoot: boolean): VueWrapper {
  const wrapper = mount(RootWarningBanner, {
    global: { plugins: [i18n] },
    props: { runningAsRoot },
  })
  mounted.push(wrapper)
  return wrapper
}

// ---------------------------------------------------------------------------
// The acceptance: показ по флагу — both arms of the launch fact
// ---------------------------------------------------------------------------

describe('RootWarningBanner (NFR-023, T-168)', () => {
  it('shows the warning when the launch runs as root: role=alert, the spec literals', () => {
    const wrapper = mountBanner(true)
    const banner = wrapper.find('.root-warning')
    expect(banner.exists()).toBe(true)
    // D-266 reading 4: the region is the visible message itself, an
    // insertion the assistive technology announces (the AppErrorAlert
    // precedent).
    expect(banner.attributes('role')).toBe('alert')
    // The decorative glyph carries no accessible name (review r1 F8):
    // it must not read as part of the announced text.
    expect(banner.get('.root-warning-icon').attributes('aria-hidden')).toBe('true')
    // NFR-023's two substantive phrases, on the rendered text (the
    // catalog key serves them; UI-020 keeps raw copy out of the
    // template — the i18n coverage test pins the key's existence).
    const text = banner.text()
    expect(text).toMatch(/running as root/i)
    expect(text).toMatch(/owned by root/)
  })

  it('renders nothing when the flag is false (off-Linux, or a user launch)', () => {
    const wrapper = mountBanner(false)
    expect(wrapper.find('.root-warning').exists()).toBe(false)
  })

  it('follows the flag live: a flip unmounts the region, a flip back remounts it', async () => {
    // A launch's fact never flips mid-run (the uid is fixed), but the
    // component's contract IS the prop — the reactivity arms pin that
    // the v-if reads the live value, not a mount-time snapshot.
    const wrapper = mountBanner(true)
    expect(wrapper.find('.root-warning').exists()).toBe(true)
    await wrapper.setProps({ runningAsRoot: false })
    expect(wrapper.find('.root-warning').exists()).toBe(false)
    await wrapper.setProps({ runningAsRoot: true })
    expect(wrapper.find('.root-warning').exists()).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Source pins: the shipped stylesheet and its route into the webview
// ---------------------------------------------------------------------------

/** Removes CSS comments so prose cannot fake a declaration. */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

describe('the shipped banner stylesheet (source pins)', () => {
  it('main.css ships the banner stylesheet in the shell family block', () => {
    const css = stripComments(mainCss)
    const banner = css.indexOf("@import '../components/shell/root-warning-banner.css'")
    expect(banner, 'the banner stylesheet must be imported by main.css').toBeGreaterThan(-1)
    // The banner's position in the import list is an authoring
    // convention — DOM order of the family, not a cascade fact (review
    // r1 F4): only the import's presence is behavior, and only it is
    // pinned here.
  })

  it('paints from theme tokens only — no hex literal, no CSS color function', () => {
    const css = stripComments(bannerCss)
    // The pairs theme.spec.ts contrast-pins in both themes; the
    // banner's whole look rides them.
    expect(css).toContain('color: var(--warning)')
    expect(css).toContain('background: var(--surface-2)')
    expect(css).toContain('var(--border)')
    // No color outside the token system: hex and the CSS color
    // functions (the sRGB trio, the modern C-family, color-mix,
    // light-dark) would all introduce a value the two-theme contrast
    // pins have never seen (review r1 F5; r2 P3-1 widened the family
    // to match the title). The token pins carry the value side.
    expect(css).not.toMatch(
      /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|hwb\(|lab\(|lch\(|oklab\(|oklch\(|color-mix\(|light-dark\(|device-cmyk\(/i,
    )
    // No authored motion (D-257): a standing warning has none, and
    // motion.css's universal gate stays the single motion switch.
    expect(css).not.toMatch(/transition|animation/)
  })
})
