<script setup lang="ts">
// DEV showcase (T-365 skeleton; the flow owner is the History panel
// since T-195): the restore-variant confirmation (LIB-027) over a
// static name — the window is presentational (D-303 reading 5); the
// panel opens it over the snapshot name and runs the store's
// variant_restore on its verdict.
import { useI18n } from 'vue-i18n'
import RestoreVariantDialog from '../../components/library/RestoreVariantDialog.vue'
import { useDialog } from '../../components/ui/useDialog'
import type {
  RestoreVariantPayload,
  RestoreVariantResult,
} from '../../components/library/RestoreVariantDialog.vue'

defineOptions({ inheritAttrs: false })

const { t } = useI18n()

const dialog = useDialog<RestoreVariantPayload, RestoreVariantResult>()
dialog.show({ variantName: 'Old wording' })
</script>

<template>
  <section class="showcase">
    <h2 class="showcase-title">{{ t('dev.showcase.restoreVariant') }}</h2>
    <p class="showcase-hint">{{ t('dev.showcase.restoreHint') }}</p>
    <RestoreVariantDialog v-if="dialog.open" :dialog="dialog" />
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
