// The R5 draft composable's unit spec (T-192): the drafts, the
// verbatim unsaved-changes verdict, and the §6.9 live validation — the
// LIB-002 sentence's inline and live marking. The oracles are the
// backend's own arms (the validator's order and character classes,
// D-296 reading 6): the primitives are the mock twins lifted into
// variant-text.ts (pinned against the mock layer's source by the
// dialog spec), so these tests assert the RULES through hand-counted
// literals, never the implementation's spelling. The save refusals'
// field mapping is the envelope contract's own vocabulary
// (`params.field`, the code split — §10).
import { describe, expect, it } from 'vitest'
import { mockAppError } from '../../ipc/mock/errors'
import { refusalToFieldError, useInstructionDraft } from './useInstructionDraft'

/** No siblings: the uniqueness clauses stay out of the way unless a
 * test states them. */
const NO_CONTEXT = { instructionNames: [], variantNames: [] }

describe('useInstructionDraft — the drafts and the baselines', () => {
  it('keyInstruction re-keys the name draft AND its baseline — the dirty flag stays clean', () => {
    const draft = useInstructionDraft()
    draft.keyInstruction('Be concise')
    expect(draft.instructionName.value).toBe('Be concise')
    expect(draft.isDirty.value).toBe(false)
  })

  it('keyVariant re-keys the name and clears BOTH text fields — the transient window reads clean', () => {
    // D-290 reading 2's clear-first posture with the baseline riding:
    // the fetch has not landed, so the text field shows '' — and the
    // baseline shows '' too, or the guard would fire on a window the
    // user typed nothing into.
    const draft = useInstructionDraft()
    draft.keyVariant('Variant 1')
    expect(draft.variantName.value).toBe('Variant 1')
    expect(draft.text.value).toBe('')
    expect(draft.isDirty.value).toBe(false)
  })

  it('a selection switch after a fetched body re-keys the baseline too — no phantom dirty', () => {
    // The baseline rides the re-key: had it kept the previous
    // variant's fetched body, the cleared text would read dirty
    // before the next fetch landed — a window the user typed nothing
    // into must never ask.
    const draft = useInstructionDraft()
    draft.keyVariant('Main')
    draft.keyText('The first variant body.')
    expect(draft.isDirty.value).toBe(false)
    draft.keyVariant('Variant 1')
    expect(draft.text.value).toBe('')
    expect(draft.isDirty.value).toBe(false)
  })

  it('keyText re-keys the text draft and its baseline — the fetch landing is not a change', () => {
    const draft = useInstructionDraft()
    draft.keyVariant('Main')
    draft.keyText('Stored body.\n')
    expect(draft.text.value).toBe('Stored body.\n')
    expect(draft.isDirty.value).toBe(false)
  })
})

describe('useInstructionDraft — isDirty is verbatim (D-296 reading 5)', () => {
  it('each field makes the window dirty against its own baseline', () => {
    const draft = useInstructionDraft()
    draft.keyInstruction('Title')
    draft.keyVariant('Main')
    draft.keyText('Body')

    expect(draft.isDirty.value).toBe(false)

    draft.instructionName.value = 'Renamed'
    expect(draft.isDirty.value).toBe(true)
    expect(draft.dirtyFields.value.instructionName).toBe(true)
    expect(draft.dirtyFields.value.variantName).toBe(false)
    expect(draft.dirtyFields.value.text).toBe(false)

    draft.instructionName.value = 'Title'
    draft.variantName.value = 'Renamed variant'
    expect(draft.isDirty.value).toBe(true)
    expect(draft.dirtyFields.value.variantName).toBe(true)
    expect(draft.dirtyFields.value.instructionName).toBe(false)

    draft.variantName.value = 'Main'
    draft.text.value = 'Typed.'
    expect(draft.isDirty.value).toBe(true)
    expect(draft.dirtyFields.value.text).toBe(true)
    expect(draft.dirtyFields.value.variantName).toBe(false)
  })

  it('a difference the backend would fold away is STILL dirty — trailing space, pasted CRLF', () => {
    // The field shows something the stored bytes do not hold; closing
    // would lose it, so the question must ask (the save converges to
    // the trimmed/folded truth — that is the save's re-key, not the
    // dirty flag's business).
    const draft = useInstructionDraft()
    draft.keyInstruction('Title')
    draft.instructionName.value = 'Title '
    expect(draft.isDirty.value).toBe(true)

    const pasted = useInstructionDraft()
    pasted.keyVariant('Main')
    pasted.keyText('Body\n')
    pasted.text.value = 'Body\r\n'
    expect(pasted.isDirty.value).toBe(true)
  })
})

describe('useInstructionDraft — the instruction-name verdicts (§6.9, the validator order)', () => {
  it('empty after the Rust trim — plain, NBSP-only, U+0085-only', () => {
    // U+0085 is Unicode White_Space (Rust strips it, JS trim keeps
    // it); the BOM is the reverse — the third case below. A `.trim()`
    // spelling would make the U+0085 case legal and the BOM case
    // empty — both diverge from the validator.
    const draft = useInstructionDraft()
    for (const empty of ['', '   ', '\u{00A0}', '\u{0085}']) {
      draft.instructionName.value = empty
      expect(draft.validate(NO_CONTEXT).instructionName?.key).toBe(
        'library.editor.errInstructionName',
      )
    }
  })

  it('the BOM-padded name is NOT empty — Rust trim keeps U+FEFF, JS trim would strip it', () => {
    const draft = useInstructionDraft()
    draft.instructionName.value = '\u{FEFF}Style'
    expect(draft.validate(NO_CONTEXT).instructionName).toBeNull()
  })

  it('the length bound is 200 CODE POINTS over the trimmed form', () => {
    const draft = useInstructionDraft()
    draft.instructionName.value = 'a'.repeat(200)
    expect(draft.validate(NO_CONTEXT).instructionName).toBeNull()
    draft.instructionName.value = 'a'.repeat(201)
    expect(draft.validate(NO_CONTEXT).instructionName?.key).toBe(
      'library.editor.errInstructionName',
    )
    // The pad does not count: 200 content characters fit inside pads.
    draft.instructionName.value = `  ${'a'.repeat(200)}  `
    expect(draft.validate(NO_CONTEXT).instructionName).toBeNull()
    // An astral character counts one, its UTF-16 units two: 200
    // emoji are legal, 201 are not — a UTF-16 count would refuse the
    // legal half.
    draft.instructionName.value = '\u{1F600}'.repeat(200)
    expect(draft.validate(NO_CONTEXT).instructionName).toBeNull()
    draft.instructionName.value = `\u{1F600}${'a'.repeat(200)}`
    expect(draft.validate(NO_CONTEXT).instructionName?.key).toBe(
      'library.editor.errInstructionName',
    )
  })

  it('one line, no NUL — the first offending character names the arm', () => {
    const draft = useInstructionDraft()
    draft.instructionName.value = 'a\rb'
    expect(draft.validate(NO_CONTEXT).instructionName?.key).toBe(
      'library.editor.errInstructionNameLine',
    )
    draft.instructionName.value = 'a\nb'
    expect(draft.validate(NO_CONTEXT).instructionName?.key).toBe(
      'library.editor.errInstructionNameLine',
    )
    // NUL wins when it comes first — the shared scan reports whichever
    // is FIRST, not the line break.
    draft.instructionName.value = 'a\0b\nc'
    expect(draft.validate(NO_CONTEXT).instructionName?.key).toBe(
      'library.editor.errInstructionNameNul',
    )
  })

  it('the duplicate clause folds ASCII-only — a Unicode twin does not collide', () => {
    const draft = useInstructionDraft()
    draft.instructionName.value = 'BE CONCISE'
    expect(
      draft.validate({ instructionNames: ['be concise'], variantNames: [] }).instructionName?.key,
    ).toBe('library.editor.errInstructionNameDuplicate')
    // SQLite NOCASE folds ASCII letters only: É/é is a different name
    // to the backend's store query, so the live marking must agree.
    draft.instructionName.value = 'ÉTUI'
    expect(
      draft.validate({ instructionNames: ['étui'], variantNames: [] }).instructionName,
    ).toBeNull()
    // The comparison trims the Rust set first (a padded twin still
    // collides).
    draft.instructionName.value = '  Be Concise '
    expect(
      draft.validate({ instructionNames: ['be concise'], variantNames: [] }).instructionName?.key,
    ).toBe('library.editor.errInstructionNameDuplicate')
  })
})

describe('useInstructionDraft — the variant-name verdicts (§6.9, 1–100)', () => {
  it('the length bound is 100 code points', () => {
    const draft = useInstructionDraft()
    draft.variantName.value = 'a'.repeat(100)
    expect(draft.validate(NO_CONTEXT).variantName).toBeNull()
    draft.variantName.value = 'a'.repeat(101)
    expect(draft.validate(NO_CONTEXT).variantName?.key).toBe('library.editor.errVariantName')
  })

  it('one line, no NUL, and the NOCASE duplicate within the instruction', () => {
    const draft = useInstructionDraft()
    draft.variantName.value = 'a\0b'
    expect(draft.validate(NO_CONTEXT).variantName?.key).toBe('library.editor.errVariantNameNul')
    draft.variantName.value = 'a\nb'
    expect(draft.validate(NO_CONTEXT).variantName?.key).toBe('library.editor.errVariantNameLine')
    draft.variantName.value = 'VARIANT 2'
    expect(
      draft.validate({ instructionNames: [], variantNames: ['variant 2'] }).variantName?.key,
    ).toBe('library.editor.errVariantNameDuplicate')
    // The own name is the context's exclusion (the dialog derives the
    // siblings): a name among the siblings collides, the own does not
    // — the context here simply does not list it.
    draft.variantName.value = 'Variant 1'
    expect(
      draft.validate({ instructionNames: [], variantNames: ['Variant 2'] }).variantName,
    ).toBeNull()
  })
})

describe('useInstructionDraft — the text verdicts (DB-016, the NUL rule)', () => {
  it('a NUL anywhere refuses — the measured index rides the message', () => {
    const draft = useInstructionDraft()
    draft.text.value = 'a\0b'
    const verdict = draft.validate(NO_CONTEXT).text
    expect(verdict?.key).toBe('library.editor.errTextNul')
    // The measured fact is the CODE-POINT index (the backend's
    // chars().position unit) — 'ab\0cd' puts the NUL at 2.
    draft.text.value = 'ab\0cd'
    expect(draft.validate(NO_CONTEXT).text?.params['index']).toBe('2')
    // An astral prefix separates the code-point count from the UTF-16
    // index: the emoji is two UTF-16 units but ONE code point, so the
    // NUL after it sits at index 1 — a raw UTF-16 index (or a
    // constant) would answer 2 here.
    draft.text.value = '\u{1F600}\0'
    expect(draft.validate(NO_CONTEXT).text?.params['index']).toBe('1')
    // Empty is legal (D-13)...
    draft.text.value = ''
    expect(draft.validate(NO_CONTEXT).text).toBeNull()
    // ...and the over-limit arm is deliberately absent: the field's
    // own counter and warning carry it (T-189/D-262), one fact one
    // display — a draft past the limit gains no second message here.
    draft.text.value = 'a'.repeat(262_145)
    expect(draft.validate(NO_CONTEXT).text).toBeNull()
  })

  it('a plain and a padded reserved marker line mark the field', () => {
    const draft = useInstructionDraft()
    draft.text.value = 'Be brief.\n<!-- EUNOMIASYNC:END -->'
    expect(draft.validate(NO_CONTEXT).text?.key).toBe('library.editor.errTextReserved')
    expect(draft.validate(NO_CONTEXT).text?.params['line']).toBe('2')
    // classify_line's padding: ASCII spaces and tabs around the
    // literal still match — LEADING padding included (a trailing run
    // would also fall to the scan's own trailing trim, so the leading
    // arm is the one that isolates the padding rule; Unicode padding
    // does NOT match, exactly as it does not on the backend).
    draft.text.value = '\t <!-- EUNOMIASYNC:BEGIN -->'
    expect(draft.validate(NO_CONTEXT).text?.key).toBe('library.editor.errTextReserved')
    expect(draft.validate(NO_CONTEXT).text?.params['line']).toBe('1')
    draft.text.value = '<!-- EUNOMIASYNC:BEGIN -->\t \t'
    expect(draft.validate(NO_CONTEXT).text?.params['line']).toBe('1')
  })

  it('the line number counts the BUILT form — a leading BOM and blank lines are the leading edge', () => {
    // The BOM run and the empty leading lines drop (interleaved
    // fixed-point passes): the marker lands on built-form line 1, the
    // same number the envelope's `line` carries — the live marking and
    // the refusal must agree.
    const draft = useInstructionDraft()
    draft.text.value = '\u{FEFF}\n\n<!-- EUNOMIASYNC:BEGIN -->\nrest'
    expect(draft.validate(NO_CONTEXT).text?.params['line']).toBe('1')
    // A BOM after a blank line is still leading.
    draft.text.value = '\n\u{FEFF}\n<!-- EUNOMIASYNC:END -->'
    expect(draft.validate(NO_CONTEXT).text?.params['line']).toBe('1')
    // A marker NOT at the leading edge keeps its real line number.
    draft.text.value = 'one\ntwo\n<!-- EUNOMIASYNC:BEGIN -->'
    expect(draft.validate(NO_CONTEXT).text?.params['line']).toBe('3')
  })
})

describe('refusalToFieldError — the envelope maps to the field it names (D-296 reading 3)', () => {
  it('E_VALIDATION field vocabulary: name, variant_name, variant_text', () => {
    const name = mockAppError('E_VALIDATION', 'errors.validation', {
      field: 'name',
      value: 'Be concise',
      reason: 'duplicate',
    })
    expect(refusalToFieldError(name)?.field).toBe('instructionName')
    expect(refusalToFieldError(name)?.key).toBe('library.editor.errInstructionName')

    const variantName = mockAppError('E_VALIDATION', 'errors.validation', {
      field: 'variant_name',
      reason: 'a variant name is at most 100 characters',
      length: '101',
    })
    expect(refusalToFieldError(variantName)?.field).toBe('variantName')

    const text = mockAppError('E_VALIDATION', 'errors.validation', {
      field: 'variant_text',
      reason: 'variant text is at most 262144 characters',
      length: '262145',
    })
    expect(refusalToFieldError(text)?.field).toBe('text')
    expect(refusalToFieldError(text)?.key).toBe('library.editor.errTextLength')
    expect(refusalToFieldError(text)?.params['length']).toBe('262145')
  })

  it('the variant-text arms ride the measured params: length, index, neither', () => {
    const nul = mockAppError('E_VALIDATION', 'errors.validation', {
      field: 'variant_text',
      reason: 'variant text must not contain NUL',
      index: '4',
    })
    expect(refusalToFieldError(nul)?.key).toBe('library.editor.errTextNul')
    expect(refusalToFieldError(nul)?.params['index']).toBe('4')

    // Neither measured fact: the generic rule message.
    const generic = mockAppError('E_VALIDATION', 'errors.validation', { field: 'variant_text' })
    expect(refusalToFieldError(generic)?.key).toBe('library.editor.errVariantText')
  })

  it('E_CONTENT_RESERVED maps to the text field with the line', () => {
    const reserved = mockAppError('E_CONTENT_RESERVED', 'errors.content_reserved', {
      field: 'variant_text',
      line: '2',
      marker: '<!-- EUNOMIASYNC:END -->',
    })
    const mapped = refusalToFieldError(reserved)
    expect(mapped?.field).toBe('text')
    expect(mapped?.key).toBe('library.editor.errTextReserved')
    expect(mapped?.params['line']).toBe('2')
  })

  it('a refusal naming no editor field maps to null — the error region takes it', () => {
    // The id refusals (unknown/stale ids), the custom text's field,
    // and every other code: none is an editor field.
    const staleId = mockAppError('E_VALIDATION', 'errors.validation', {
      field: 'id',
      value: 'no-such-id',
      reason: 'no variant with this id',
    })
    expect(refusalToFieldError(staleId)).toBeNull()

    const customText = mockAppError('E_CONTENT_RESERVED', 'errors.content_reserved', {
      field: 'custom_text',
      line: '1',
      marker: '<!-- EUNOMIASYNC:BEGIN -->',
    })
    expect(refusalToFieldError(customText)).toBeNull()

    const locked = mockAppError('E_DB_LOCKED', 'errors.db_locked', {})
    expect(refusalToFieldError(locked)).toBeNull()
  })
})
