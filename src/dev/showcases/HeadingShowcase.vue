<script setup lang="ts">
// DEV showcase (T-365's skeleton → T-196's payload): the add/rename
// section dialog (MAIN-015…023, LIB-030/031) over the rename arm's
// discriminated payload — the field prefilled with a seed heading's
// name (the pencil flow's fact). The send is the dialog's own (the
// CreateInstructionDialog posture, T-196/D-341): a gallery save
// meets the mock's unknown-id refusal naming `id`, which maps to the
// window's UI-011 region — no state is touched.
import { useI18n } from 'vue-i18n'
import HeadingDialog from '../../components/library/HeadingDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type { HeadingPayload, HeadingResult } from '../../components/library/HeadingDialog.vue'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const dialog = useDialog<HeadingPayload, HeadingResult>()
dialog.show({ mode: 'rename', headingId: 'dev-showcase-heading', initialName: 'Code comments' })
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.heading') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.headingHint') }}</p>
    <HeadingDialog v-if="dialog.open" :dialog="dialog" />
  </section>
</template>

<style scoped>
/* Dev-only wrapper styling (scoped, like the gallery launcher). */
.showcase {
  margin: 16px;
}

.showcase-title {
  font-size: 14px;
  margin: 0 0 8px;
}

.showcase-hint {
  color: var(--ink-muted);
  font-size: 11px;
  margin: 0 0 12px;
}
</style>
