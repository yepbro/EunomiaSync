// The shared Settings number field's pins (T-207/T-208, DEF-001…004; the
// 2026-11-26 architecture review's M4 ruling): the §6.5 boundary
// battery over the REAL range table — the backup limit 1–200 and the
// scan depth 1–20, the minimum and the maximum APPLY (1/200, 1/20),
// one below and one above REFUSE (0 — the «ноль запрещён» pin,
// BKP-005 — and 201/21) — plus the composed error sentence (one key,
// the visible label + the range ends), the per-field independence of
// the error state, and the typed-local-value posture: an invalid
// draft stays in the input, emits nothing, and the stored value keeps
// its place until a valid integer applies. T-208 adds the three Logs
// ranges their section brought live (the revisions 10–1000, the log
// entries 1000–100000, the log days 7–3650) — the battery now covers
// all five §6.5 number fields.
//
// The oracles are the component's rendered DOM and the model value
// the host receives — the range table itself is the range source the
// window serves (D-284), not a mock. The i18n instance is the real
// catalog (the composed sentence is spelled out as an independent
// literal, not read back through t()).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { ref, type Ref } from 'vue'
import SettingNumberField from './SettingNumberField.vue'
import { i18n } from '../../i18n'
import { settingNumberRanges, type SettingNumberRange } from '../../stores/settings/types'

const mounted: VueWrapper[] = []

/** Mounts the field bound to the caller's model ref (the defineModel
 * contract through the explicit prop/event pair). */
const mountField = (model: Ref<number>, label: string, range: SettingNumberRange): VueWrapper => {
  const wrapper = mount(SettingNumberField, {
    props: {
      label,
      range,
      hint: 'hint text',
      modelValue: model.value,
      'onUpdate:modelValue': (value: number) => {
        model.value = value
      },
    },
    global: { plugins: [i18n] },
  })
  mounted.push(wrapper)
  return wrapper
}

/** The field's one input (the .set-number class the window's sections
 * have always carried). */
const input = (wrapper: VueWrapper) => wrapper.get('input')

/** The error line, when visible (the hidden attribute absent). */
const visibleError = (wrapper: VueWrapper) =>
  wrapper.findAll('.ps-error').filter((p) => p.attributes('hidden') === undefined)

beforeEach(() => {
  mounted.splice(0)
})

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

describe('the rendered field', () => {
  it('carries the label, the hint, the §6.5 range attributes and the stored value', () => {
    const model = ref(10)
    const wrapper = mountField(model, 'Backups kept per file', settingNumberRanges.backupRetention)

    expect(wrapper.get('label').text()).toBe('Backups kept per file')
    expect(wrapper.get('.ps-hint').text()).toBe('hint text')
    const inputEl = input(wrapper).element as HTMLInputElement
    expect(inputEl.type).toBe('number')
    expect(inputEl.min).toBe('1')
    expect(inputEl.max).toBe('200')
    expect(inputEl.step).toBe('1')
    expect(inputEl.value).toBe('10')
    expect(inputEl.getAttribute('aria-invalid')).toBe('false')
    // The error line is described (the hint id and the error id both
    // referenced) and hidden at rest.
    expect(inputEl.getAttribute('aria-describedby')).toContain(' ')
    expect(visibleError(wrapper)).toHaveLength(0)
  })

  it('prevents Enter — the form-submit default must never close the window', async () => {
    const model = ref(10)
    const wrapper = mountField(model, 'Backups kept per file', settingNumberRanges.backupRetention)

    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    input(wrapper).element.dispatchEvent(enter)

    expect(enter.defaultPrevented).toBe(true)
    expect(model.value).toBe(10)
  })
})

describe.each([
  {
    name: 'backupRetention (DEF-001, BKP-005: zero is not allowed)',
    label: 'Backups kept per file',
    range: settingNumberRanges.backupRetention,
  },
  {
    name: 'scanDepth (D-04)',
    label: 'Maximum folder depth',
    range: settingNumberRanges.scanDepth,
  },
  {
    name: 'historyRevisions (T-208, DEF-001…004)',
    label: 'Versions per entity',
    range: settingNumberRanges.historyRevisions,
  },
  {
    name: 'logEntries (T-208, LOG-006)',
    label: 'Log entries kept',
    range: settingNumberRanges.logEntries,
  },
  {
    name: 'logDays (T-208, LOG-006)',
    label: 'Days kept in the log',
    range: settingNumberRanges.logDays,
  },
])('the §6.5 boundary battery — $name', ({ label, range }) => {
  // The per-row seed: a value INSIDE this row's range and distinct
  // from all four typed values (min, max, and both neighbours), so
  // every arm is falsifiable against an in-range sentinel — the
  // "refused" arms prove the stored value STAYS (the DEF-001
  // previous-value arm), not merely that an out-of-range constant
  // survived.
  const seed = Math.round((range.min + range.max) / 2)

  it(`accepts the minimum ${range.min} and applies it`, async () => {
    const model = ref(seed)
    const wrapper = mountField(model, label, range)
    await input(wrapper).setValue(String(range.min))
    expect(model.value).toBe(range.min)
    expect(visibleError(wrapper)).toHaveLength(0)
  })

  it(`accepts the maximum ${range.max} and applies it`, async () => {
    const model = ref(seed)
    const wrapper = mountField(model, label, range)
    await input(wrapper).setValue(String(range.max))
    expect(model.value).toBe(range.max)
    expect(visibleError(wrapper)).toHaveLength(0)
  })

  it(`refuses ${range.min - 1}: the error shows, nothing applies`, async () => {
    const model = ref(seed)
    const wrapper = mountField(model, label, range)
    await input(wrapper).setValue(String(range.min - 1))

    expect(model.value).toBe(seed)
    const errors = visibleError(wrapper)
    expect(errors).toHaveLength(1)
    // The composed sentence: the visible label and the range ends (an
    // independent literal — the demo's runtime composition).
    expect(errors[0]?.text()).toBe(`${label}: an integer from ${range.min} to ${range.max} (§6.5).`)
    expect(input(wrapper).attributes('aria-invalid')).toBe('true')
  })

  it(`refuses ${range.max + 1}: the error shows, nothing applies`, async () => {
    const model = ref(seed)
    const wrapper = mountField(model, label, range)
    await input(wrapper).setValue(String(range.max + 1))

    expect(model.value).toBe(seed)
    expect(visibleError(wrapper)).toHaveLength(1)
    expect(input(wrapper).attributes('aria-invalid')).toBe('true')
  })
})

describe("the typed-local-value posture (M4: the draft is the field's own)", () => {
  it('a non-integer draft is refused and stays in the input; the stored value keeps its place', async () => {
    const model = ref(10)
    const wrapper = mountField(model, 'Backups kept per file', settingNumberRanges.backupRetention)

    await input(wrapper).setValue('5.5')

    expect(model.value).toBe(10)
    expect(visibleError(wrapper)).toHaveLength(1)
    // The draft is LOCAL: the input keeps the typed text while the
    // model keeps the stored value (the control shows the intent).
    expect((input(wrapper).element as HTMLInputElement).value).toBe('5.5')
  })

  it('the cleared field is refused (an empty draft is outside the range)', async () => {
    const model = ref(10)
    const wrapper = mountField(model, 'Backups kept per file', settingNumberRanges.backupRetention)

    await input(wrapper).setValue('')

    expect(model.value).toBe(10)
    expect(visibleError(wrapper)).toHaveLength(1)
  })

  it('a valid integer applies canonically — "07" emits 7, not the text', async () => {
    const model = ref(10)
    const wrapper = mountField(model, 'Backups kept per file', settingNumberRanges.backupRetention)

    await input(wrapper).setValue('07')

    expect(model.value).toBe(7)
    expect(visibleError(wrapper)).toHaveLength(0)
  })

  it('the error clears when a valid value returns', async () => {
    const model = ref(10)
    const wrapper = mountField(model, 'Backups kept per file', settingNumberRanges.backupRetention)

    await input(wrapper).setValue('0')
    expect(visibleError(wrapper)).toHaveLength(1)

    await input(wrapper).setValue('50')
    expect(model.value).toBe(50)
    expect(visibleError(wrapper)).toHaveLength(0)
    expect(input(wrapper).attributes('aria-invalid')).toBe('false')
  })
})

describe('the error state is per-field independent (DEF-001…004)', () => {
  it("one field's invalid draft never dims another field", async () => {
    const backupModel = ref(10)
    const depthModel = ref(6)
    const backups = mountField(
      backupModel,
      'Backups kept per file',
      settingNumberRanges.backupRetention,
    )
    const scanning = mountField(depthModel, 'Maximum folder depth', settingNumberRanges.scanDepth)

    // The retention goes invalid; the depth field stays clean.
    await input(backups).setValue('0')
    expect(visibleError(backups)).toHaveLength(1)
    expect(visibleError(scanning)).toHaveLength(0)
    expect(backupModel.value).toBe(10)

    // A valid edit on the other field applies and raises no error of
    // its own — and the first field's error stays.
    await input(scanning).setValue('9')
    expect(depthModel.value).toBe(9)
    expect(visibleError(scanning)).toHaveLength(0)
    expect(visibleError(backups)).toHaveLength(1)
  })
})
