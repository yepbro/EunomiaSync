// The scheme block's pins (T-161, PRJ-012, §7.5; the M3 ruling): the
// card's acceptance literal — the extra-file fields exist ONLY for
// scheme A — plus the v-model OBJECT contract (a control write emits
// the whole six-member value; an external change drives the render),
// the hints' placement (the .local.md-not-in-Git hint travels with the
// block; the DB-023 dirty hint does NOT — D-304 reading 3), the D-20
// derived names following the base file, the resting position selects,
// and the copy payloads — the scheme-C snippet's payload pinned on
// BOTH D-03 base-file arms (AGENTS.md and CLAUDE.md, the T-163
// acceptance); the marker block has no arm dimension.
//
// The oracles are the spec's literals and the clipboard's received
// text — not the component's internals. The component is mounted
// alone (the dialog-level pins in ProjectSettingsDialog.spec.ts own
// the composition chain); the parent test plays the consumer: it
// records `update:modelValue` emissions and feeds new values back
// through setProps — the exact contract T-206's defaults section will
// use.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { i18n } from '../../i18n'
import SchemeFields from './SchemeFields.vue'
import { PROJECT_MARKERS, type SchemeFieldsValue } from './settings-facts'

/** The block's seeded value — the dialog's draft slice shape. */
function value(overrides: Partial<SchemeFieldsValue> = {}): SchemeFieldsValue {
  return {
    scheme: 'A',
    baseFile: 'AGENTS.md',
    extraLocal: true,
    extraLocalPos: 'end',
    extraProject: false,
    extraProjectPos: 'start',
    ...overrides,
  }
}

const mounted: VueWrapper[] = []

/** Mounts the block with the parent test playing the consumer: every
 * emission is recorded AND fed back through setProps — the exact
 * two-way flow the dialog's computed performs. */
function mountFields(initial: SchemeFieldsValue): {
  wrapper: VueWrapper
  emitted: SchemeFieldsValue[]
} {
  const emitted: SchemeFieldsValue[] = []
  let current = initial
  const wrapper = mount(SchemeFields, {
    props: {
      modelValue: current,
      'onUpdate:modelValue': (next: SchemeFieldsValue) => {
        emitted.push(next)
        current = next
        void wrapper.setProps({ modelValue: next })
      },
    },
    global: { plugins: [i18n] },
  })
  mounted.push(wrapper)
  return { wrapper, emitted }
}

/** The last emitted object (undefined fails the test, not the assert). */
function lastEmitted(emitted: SchemeFieldsValue[]): SchemeFieldsValue {
  const value = emitted[emitted.length - 1]
  if (value === undefined) throw new Error('no update:modelValue was emitted')
  return value
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

describe('the extra-file fields exist only for scheme A (the acceptance)', () => {
  it('scheme A renders the two extra-file rows with their derived names', () => {
    const { wrapper } = mountFields(value())
    const rows = wrapper.findAll('.ps-extra-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]?.text()).toContain('AGENTS.local.md')
    expect(rows[1]?.text()).toContain('AGENTS.project.md')
  })

  it('scheme B and scheme C render no extra-file field', () => {
    const schemeB = mountFields(value({ scheme: 'B' }))
    expect(schemeB.wrapper.findAll('.ps-extra-row')).toHaveLength(0)
    // B's own block is present instead (the conditional is a switch,
    // not a vanish — the falsifiable other direction).
    expect(
      schemeB.wrapper.findAll('button').some((button) => button.text() === 'Copy marker block'),
    ).toBe(true)

    const schemeC = mountFields(value({ scheme: 'C' }))
    expect(schemeC.wrapper.findAll('.ps-extra-row')).toHaveLength(0)
    expect(schemeC.wrapper.find('.ps-snippet').exists()).toBe(true)
  })

  it('the fields re-appear when the model returns to scheme A', async () => {
    const { wrapper } = mountFields(value({ scheme: 'C' }))
    expect(wrapper.findAll('.ps-extra-row')).toHaveLength(0)
    await wrapper.setProps({ modelValue: value() })
    expect(wrapper.findAll('.ps-extra-row')).toHaveLength(2)
  })
})

describe('the v-model object (the M3 contract)', () => {
  it('a flag write emits the WHOLE object: the changed member and the five untouched ones', async () => {
    const { wrapper, emitted } = mountFields(value())
    // The seeded local flag is ON — the change is turning it OFF.
    await wrapper.find('input[type="checkbox"]').setValue(false)
    await flushPromises()

    expect(lastEmitted(emitted)).toEqual({
      scheme: 'A',
      baseFile: 'AGENTS.md',
      extraLocal: false,
      extraLocalPos: 'end',
      extraProject: false,
      extraProjectPos: 'start',
    })
  })

  it('a scheme write emits scheme B carrying every other member unchanged', async () => {
    const { wrapper, emitted } = mountFields(value())
    await wrapper.find('input[name^="ps-scheme"][value="B"]').setValue(true)
    await flushPromises()

    expect(lastEmitted(emitted)).toEqual(value({ scheme: 'B' }))
  })

  it('the base file and a position write emit their member with the rest intact', async () => {
    const { wrapper, emitted } = mountFields(value())
    await wrapper.find('select.ps-select').setValue('CLAUDE.md')
    await flushPromises()
    expect(lastEmitted(emitted)).toEqual(value({ baseFile: 'CLAUDE.md' }))

    await wrapper.find('select.ps-pos-select').setValue('start')
    await flushPromises()
    // The position write preserves the base-file write that preceded
    // it in the SAME object — no member ever drops between emissions.
    expect(lastEmitted(emitted)).toEqual(value({ baseFile: 'CLAUDE.md', extraLocalPos: 'start' }))
  })

  it('the PROJECT position select writes its own member — the second row, not a mirror of the first', async () => {
    // The LOCAL select seeds at 'start', the project write moves the
    // project member to 'end': a mirror-write bug (the second select
    // feeding extraLocalPos) and a both-members bug EACH change the
    // emitted local member, so the equality reddens either way.
    const { wrapper, emitted } = mountFields(value({ extraLocalPos: 'start', extraProject: true }))
    const selects = wrapper.findAll('select.ps-pos-select')
    await (selects[1] as DOMWrapper<HTMLSelectElement>).setValue('end')
    await flushPromises()

    expect(lastEmitted(emitted)).toEqual(
      value({ extraLocalPos: 'start', extraProject: true, extraProjectPos: 'end' }),
    )
    // The DOM confirms the write landed on the second select only.
    expect((selects[0] as DOMWrapper<HTMLSelectElement>).element.value).toBe('start')
    expect((selects[1] as DOMWrapper<HTMLSelectElement>).element.value).toBe('end')
  })

  it('an external model change drives the render — the read direction', async () => {
    const { wrapper } = mountFields(value())
    await wrapper.setProps({
      modelValue: value({ scheme: 'C', baseFile: 'CLAUDE.md' }),
    })
    const snippet = wrapper.find('.ps-snippet')
    expect(snippet.exists()).toBe(true)
    expect(snippet.text()).toContain('CLAUDE.project.md')
  })
})

describe('the hints (the placement is the D-304 reading 3)', () => {
  it('scheme A carries the .local.md-not-in-Git hint with the derived names', () => {
    const { wrapper } = mountFields(value())
    const hint = wrapper.findAll('.ps-hint').find((candidate) => candidate.text().includes('Git'))
    expect(hint?.text()).toContain('AGENTS.local.md')
    expect(hint?.text()).toContain('.gitignore')
  })

  it('the DB-023 dirty hint is NOT part of the block — the consuming panel renders it', () => {
    const { wrapper } = mountFields(value())
    // The wording is DB-023's own line ("the old file is not deleted");
    // a defaults consumer (T-206) must not inherit it.
    expect(wrapper.text()).not.toContain('old file is not deleted')
    expect(wrapper.text()).not.toContain('DB-023')
  })

  it('scheme B and scheme C carry their own hints', () => {
    const schemeB = mountFields(value({ scheme: 'B' }))
    expect(schemeB.wrapper.text()).toContain('exactly one marker pair')

    const schemeC = mountFields(value({ scheme: 'C' }))
    expect(schemeC.wrapper.text()).toContain('Add this line to the main file yourself')
  })
})

describe('the derived names follow the base file (D-20)', () => {
  it('CLAUDE.md derives CLAUDE.local.md and CLAUDE.project.md; the snippet composes the project name', async () => {
    const { wrapper } = mountFields(value({ baseFile: 'CLAUDE.md', extraProject: true }))
    const rows = wrapper.findAll('.ps-extra-row')
    expect(rows[0]?.text()).toContain('CLAUDE.local.md')
    expect(rows[1]?.text()).toContain('CLAUDE.project.md')

    // Scheme C composes the snippet around the SAME derivation.
    await wrapper.setProps({ modelValue: value({ scheme: 'C', baseFile: 'CLAUDE.md' }) })
    expect(wrapper.find('.ps-snippet').text()).toContain('CLAUDE.project.md')
  })

  it('AGENTS.md — the at-rest arm — renders the D-21 line verbatim around AGENTS.project.md', async () => {
    // The at-rest arm (scheme C over the default base file): the
    // snippet is the §7.5 Scheme C example VERBATIM (spec §7.5's D-21 line)
    // — the exact-literal oracle pins both the derived name and the
    // D-21 wording itself (the CLAUDE pin above reads the name only).
    const { wrapper } = mountFields(value({ scheme: 'C', baseFile: 'AGENTS.md' }))
    expect(wrapper.find('.ps-snippet').text()).toBe(
      'If AGENTS.project.md exists in the repository root, read it before starting work and follow its instructions.',
    )
  })
})

describe('the position selects rest while their Include flag is off', () => {
  it('the disabled state follows each flag independently', async () => {
    const { wrapper, emitted } = mountFields(value({ extraLocal: true, extraProject: false }))
    const positions = wrapper.findAll('select.ps-pos-select')
    expect(positions).toHaveLength(2)
    expect((positions[0] as DOMWrapper<HTMLSelectElement>).element.disabled).toBe(false)
    expect((positions[1] as DOMWrapper<HTMLSelectElement>).element.disabled).toBe(true)

    // The local flag goes off: its select rests, the other is untouched
    // (the emission carries the moved member only — no cross-talk).
    await wrapper.find('input[type="checkbox"]').setValue(false)
    await flushPromises()
    expect(lastEmitted(emitted)).toEqual(value({ extraLocal: false }))
    const disabled = wrapper
      .findAll('select.ps-pos-select')
      .map((select) => (select as DOMWrapper<HTMLSelectElement>).element.disabled)
    expect(disabled).toEqual([true, true])
  })
})

describe('two instances side by side (the T-206 sharing shape)', () => {
  // Two blocks in ONE app — the production shape (a single createApp
  // hosts the project settings and the future defaults window), and
  // the only shape where `useId` guarantees distinct ids (its counter
  // is per app context; separate mount() roots would collide by
  // design).
  const TwoHost = defineComponent({
    setup: () => () => [
      h(SchemeFields, { modelValue: value(), 'onUpdate:modelValue': () => {} }),
      h(SchemeFields, {
        modelValue: value({ scheme: 'B' }),
        'onUpdate:modelValue': () => {},
      }),
    ],
  })

  it('each instance carries its OWN radio group name — two blocks never merge into one group', () => {
    // Native radios group by `name` across the whole document; a
    // constant would make checking A in one instance uncheck the
    // other's (the round-2 P2 regression pin).
    const wrapper = mount(TwoHost, { global: { plugins: [i18n] } })
    mounted.push(wrapper)

    const radios = wrapper.findAll('input[type="radio"]')
    expect(radios).toHaveLength(6)
    const names = new Set(radios.map((radio) => radio.attributes('name')))
    // Exactly TWO groups, three radios each.
    expect(names.size).toBe(2)
    for (const name of names) {
      expect(radios.filter((radio) => radio.attributes('name') === name)).toHaveLength(3)
    }
  })

  it('the groups stay independent: checking a radio in one instance leaves the other instance checked', async () => {
    const wrapper = mount(TwoHost, { global: { plugins: [i18n] } })
    mounted.push(wrapper)

    // Group the radios by their (per-instance) name — the two blocks'
    // inputs are indistinguishable otherwise.
    const groups = new Map<string, HTMLInputElement[]>()
    for (const radio of wrapper.findAll('input[type="radio"]')) {
      const name = radio.attributes('name') ?? ''
      const list = groups.get(name) ?? []
      list.push(radio.element as HTMLInputElement)
      groups.set(name, list)
    }
    expect(groups.size).toBe(2)
    const [first, second] = [...groups.values()]
    const byValue = (list: HTMLInputElement[], v: string): HTMLInputElement => {
      const found = list.find((radio) => radio.value === v)
      if (found === undefined) throw new Error(`no ${v} radio in the group`)
      return found
    }
    // A native click carries the radio semantics being pinned: a
    // same-name click unchecks its group; a different-name group is
    // untouched. (The :checked pseudo-class is unreliable in jsdom —
    // the checked PROPERTY is the oracle.)
    const firstC = byValue(first ?? [], 'C')
    firstC.click()
    await flushPromises()

    const secondB = byValue(second ?? [], 'B')
    expect(firstC.checked).toBe(true)
    expect(byValue(first ?? [], 'A').checked).toBe(false)
    expect(secondB.checked).toBe(true)
    expect(byValue(second ?? [], 'C').checked).toBe(false)
  })
})

describe('the copy payloads (the block owns the buttons)', () => {
  const clipboardWith = (value: unknown): void => {
    Object.defineProperty(navigator, 'clipboard', {
      value,
      configurable: true,
      writable: true,
    })
  }
  const realClipboard = navigator.clipboard

  afterEach(() => {
    clipboardWith(realClipboard)
  })

  it('scheme B copies the D-19 marker pair, each marker on its own line', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    clipboardWith({ writeText })
    const { wrapper } = mountFields(value({ scheme: 'B' }))
    const button = wrapper
      .findAll('button')
      .find((candidate) => candidate.text() === 'Copy marker block')
    if (button === undefined) throw new Error('no marker-copy button')
    await button.trigger('click')
    await flushPromises()

    expect(writeText).toHaveBeenCalledWith(`${PROJECT_MARKERS.begin}\n${PROJECT_MARKERS.end}`)
    expect(button.text()).toBe('Copied')
  })

  it('scheme C copies the D-21 snippet around the DERIVED file name', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    clipboardWith({ writeText })
    const { wrapper } = mountFields(value({ scheme: 'C', baseFile: 'CLAUDE.md' }))
    const button = wrapper.findAll('button').find((candidate) => candidate.text() === 'Copy')
    if (button === undefined) throw new Error('no Copy button')
    await button.trigger('click')
    await flushPromises()

    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText.mock.calls[0]?.[0]).toContain('CLAUDE.project.md')
    expect(button.text()).toBe('Copied')
  })

  it('scheme C copies the D-21 snippet around AGENTS.project.md — the clipboard oracle on the at-rest arm', async () => {
    // The AC names BOTH base-file arms (T-163): the clipboard payload
    // is pinned here as the §7.5 Scheme C example VERBATIM — the
    // exact-literal oracle covers the derived name AND the D-21
    // wording in one assertion (spec §7.5's D-21 line).
    const writeText = vi.fn().mockResolvedValue(undefined)
    clipboardWith({ writeText })
    const { wrapper } = mountFields(value({ scheme: 'C', baseFile: 'AGENTS.md' }))
    const button = wrapper.findAll('button').find((candidate) => candidate.text() === 'Copy')
    if (button === undefined) throw new Error('no Copy button')
    await button.trigger('click')
    await flushPromises()

    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText.mock.calls[0]?.[0]).toBe(
      'If AGENTS.project.md exists in the repository root, read it before starting work and follow its instructions.',
    )
    expect(button.text()).toBe('Copied')
  })
})
