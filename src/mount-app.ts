// Test support for the shell's specs (App.spec.ts, assets/theme.spec.ts).
// Mounting App.vue in Vitest must await the DEV-guarded seed import the
// component kicks off in onMounted (the harness fix of D-218, shared
// here so every shell spec mounts the same way). The barrel spans the
// whole src/dev/seed/ tree, so the module runner resolves it over
// several event-loop turns — more than one flushPromises macrotask.
// Pre-loading the same module here makes the component's import()
// settle from cache within a single flushPromises, deterministically;
// the specs' assertions stay unchanged and still run against the
// rendered DOM. Without the await, a spec that unmounts without
// flushing lets Vitest tear the environment down while the barrel is
// still loading — two unhandled EnvironmentTeardownError rejections
// and exit 1 on a green suite (the theme.spec.ts race, fixed
// 2026-11-26). TEST-ONLY: nothing under src/** outside the *.spec.ts
// files and the test setups may import this module — the full scope,
// of which the original comment-only ban (src/components/** and
// App.vue) was a subset — mechanically enforced by the eslint.config.js
// TEST-ONLY gate: a static import declaration or a dynamic `import()`
// of this module fails `pnpm lint` (D-450) instead of passing
// silently.
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import App from './App.vue'
import { i18n } from './i18n'

/**
 * Every shell this harness mounted that its spec never unmounted. The
 * unattached mounts (the default) accumulate here for the file's
 * lifetime: each carries a LIVE §11.3 shortcut layer on the shared
 * window, so a later combo-firing pin would see its event dispatched
 * by every stale wrapper against whatever stub is installed. The
 * shortcut pins call `unmountAllAppShells()` first — the stale
 * wrappers' unmount hooks tear the layers (and any broadcast-open
 * modal registrations) down, leaving the pin's own shell as the only
 * dispatcher (T-220's mutation battery found the need: without this,
 * the pins went vacuous file-wide).
 */
const liveShells: VueWrapper[] = []

/** Unmounts every harness-mounted shell nobody unmounted yet. */
export function unmountAllAppShells(): void {
  for (const shell of liveShells.splice(0)) {
    try {
      shell.unmount()
    } catch {
      // Already unmounted by its own describe's attached-cleanup —
      // nothing left to tear down.
    }
  }
}

/**
 * The mounted shell, seed rendered, ready to assert on.
 *
 * `attach` (the T-157 flow specs need it): mount INTO document.body —
 * the manual-add flow's windows are native <dialog> elements, and the
 * form method="dialog" submission their buttons drive only runs on a
 * connected tree (happy-dom fact; every native-dialog spec mounts
 * attached, BaseModal.spec/ConfirmDialog.spec alike). Attached mounts
 * MUST be unmounted by the spec (the BaseModal.spec pattern), or the
 * module-level modal registry leaks across tests. Unattached stays the
 * default: the older shell specs assert DOM shape only, and an
 * attached tree they never unmount would accumulate in document.body.
 */
export async function mountApp(
  options: { attach?: boolean; pinia?: ReturnType<typeof createPinia> } = {},
): Promise<VueWrapper> {
  await import('./dev/seed')
  // Pinia joins the plugins since T-157: the shell's manual-add flow
  // consumes the projects store (the refresh seam), which needs the
  // app-level instance — production main.ts installs it the same way.
  // `options.pinia` (T-177): a spec that must reach INTO the app's
  // stores passes its own instance — setActivePinia(instance) before
  // the mount makes useProjectsStore() in the test resolve the same
  // store the mounted shell uses.
  const wrapper = mount(App, {
    attachTo: options.attach === true ? document.body : undefined,
    global: { plugins: [i18n, options.pinia ?? createPinia()] },
  })
  liveShells.push(wrapper)
  await flushPromises()
  return wrapper
}
