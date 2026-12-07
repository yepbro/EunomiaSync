import { defineConfig, devices } from '@playwright/test'
import process from 'node:process'

export default defineConfig({
  testDir: 'e2e',
  use: {
    baseURL: 'http://localhost:1420',
  },
  // One worker at a time (T-222): the scroll-performance spec measures
  // LIVE frames per second, and a concurrent worker's browser steals
  // the same CPU — measured on the dev machine, the spec sat at the
  // floor and dipped under it (48.8 fps) exactly when the suite grew
  // past ~70 concurrent scans, while isolated runs held 52–60 fps with
  // the same code. Serializing removes the contention noise from the
  // measurement (no assertion is weakened); the suite's wall time
  // grows by a couple of minutes and CI's single e2e job is unchanged
  // in shape.
  workers: 1,
  // Four worlds, four servers (CI 46822674092, D-413; set Z since
  // T-583/D-521): the smoke specs ride set S's facts, the matrix-grid
  // geometry spec rides set M's — since T-444/D-403 the grid's rows are
  // the SERVED tree, and set S serves 12 visible rows (336 px of
  // content), which the content-sized grid (flex: 0 1 auto inside the
  // 600 px-floored app column) fits at every viewport: its scroll
  // premise needs a world whose content exceeds the window — and the
  // scroll-performance spec (T-223) rides set L's, §12.2's upper-limit
  // set the scroll targets name. The S2 scan spec (T-583) rides set Z's:
  // the zero-column world whose shell renders the UI-012 empty state —
  // the "Scan folder" entry the spec drives for real (D-517's showcase
  // stand-in superseded, D-521). Every entry spawns vite
  // directly (the D-018 rule below), and all worlds are pinned for
  // the same round-1 P2-1 reason: an ambient VITE_IPC_FIXTURES (the
  // README's `=m`/`=l` dev commands) must not move a spec's world.
  // TAURI_DEV_HOST is overridden to '' in every spawn: the e2e
  // servers are browser-facing test servers, not `tauri dev` device
  // sessions, and with the variable ambient vite.config's device-dev
  // HMR pin (hmr.port 1421) makes the 1420 server occupy the M
  // server's port (the review round's P3-2, reproduced with the
  // variable set). The override must be an EMPTY STRING, not a
  // deletion: Playwright merges the config env OVER process.env
  // (lib/runner: `{ ...defaults, ...process.env, ...config.env }`),
  // so a key the config env merely omits survives from the parent —
  // only an overwriting value can neutralize it, and vite.config's
  // own read (`const host = process.env.TAURI_DEV_HOST`) is falsy
  // on the empty string, which turns the HMR pin off.
  webServer: [
    {
      // Run vite directly (not via `pnpm run dev`): pnpm 12.6.0 does not
      // forward SIGTERM to script children, so the spawned vite outlives
      // the run, keeps the stdio pipes and the port open, and Playwright's
      // webServer teardown never exits. Revisit on pnpm upgrades
      // (DECISIONS.md D-018).
      command: 'node node_modules/vite/bin/vite.js --port 1420 --strictPort',
      url: 'http://localhost:1420',
      reuseExistingServer: !process.env.CI,
      // Spec §15.1: e2e drives the UI against the Vite dev server with a
      // MOCKED IPC backend — the same VITE_IPC_MOCK flag browser dev and
      // Vitest use (T-141/D-108). Passed here so a plain `pnpm run e2e`
      // (CI included) is mock-backed without remembering the flag.
      env: {
        ...process.env,
        VITE_IPC_MOCK: '1',
        // Pin the fixture world: the smoke pins ride set S's facts (the
        // zero-dirty counter, the null cold start) — an ambient
        // VITE_IPC_FIXTURES (the README's `=m`/`=l` dev commands) must
        // not move them (round-1 P2-1). A locally REUSED dev server
        // keeps the world it was started with; that case stays
        // documented in the smoke spec's header.
        VITE_IPC_FIXTURES: 's',
        // The merge-proof unset (see the webServer comment above).
        TAURI_DEV_HOST: '',
      },
    },
    {
      // The matrix-grid geometry spec's world: set M — §12.2's mid-size
      // scroll set (50 projects, 200 instructions + 20 headings). 15 of
      // the instructions are hidden, so the grid renders 205 visible
      // rows — 5740 px of spacer, far past the ~695 px window at the
      // spec's pinned viewport — and the scroll mechanics the spec pins
      // (the poll's overflow fact, the scroll-move delta) have the
      // overflow they assert. The same direct-vite spawn shape as the
      // S server (D-018). A locally REUSED 1421 server keeps the world
      // it was started with — the same caveat the smoke spec's header
      // documents for 1420; nothing else starts a server on 1421.
      command: 'node node_modules/vite/bin/vite.js --port 1421 --strictPort',
      url: 'http://localhost:1421',
      reuseExistingServer: !process.env.CI,
      env: {
        ...process.env,
        VITE_IPC_MOCK: '1',
        VITE_IPC_FIXTURES: 'm',
        // The merge-proof unset (see the webServer comment above).
        TAURI_DEV_HOST: '',
      },
    },
    {
      // The matrix scroll-performance spec's world (T-223): set L —
      // §12.2's upper-limit scroll set (500 projects, 1000
      // instructions + 100 headings, 100 000 assignments), the data
      // set the "at least 50 frames per second; no more than 3000
      // matrix DOM nodes" targets are measured against. The same
      // direct-vite spawn shape as the S and M servers (D-018); a
      // locally REUSED 1422 server keeps the world it was started
      // with — the same caveat the smoke spec's header documents for
      // 1420; nothing else starts a server on 1422.
      command: 'node node_modules/vite/bin/vite.js --port 1422 --strictPort',
      url: 'http://localhost:1422',
      reuseExistingServer: !process.env.CI,
      env: {
        ...process.env,
        VITE_IPC_MOCK: '1',
        VITE_IPC_FIXTURES: 'l',
        // The merge-proof unset (see the webServer comment above).
        TAURI_DEV_HOST: '',
      },
    },
    {
      // The S2 scan spec's world (T-583, D-521): set Z — the
      // zero-column world (one ARCHIVED project, no active columns, no
      // library) whose shell renders the UI-012 empty state, the
      // shell's ONLY "Scan folder" control. Set S's two active columns
      // keep that state unreachable (the D-517 seam-3 record), which
      // is exactly why this world exists: the spec enters through the
      // REAL empty-state button, and set Z's archived row keeps the
      // scan's `archived` skip-reason class servable. The same
      // direct-vite spawn shape as the S/M/L servers (D-018); a
      // locally REUSED 1423 server keeps the world it was started
      // with — the same caveat the smoke spec's header documents for
      // 1420; nothing else starts a server on 1423.
      command: 'node node_modules/vite/bin/vite.js --port 1423 --strictPort',
      url: 'http://localhost:1423',
      reuseExistingServer: !process.env.CI,
      env: {
        ...process.env,
        VITE_IPC_MOCK: '1',
        VITE_IPC_FIXTURES: 'z',
        // The merge-proof unset (see the webServer comment above).
        TAURI_DEV_HOST: '',
      },
    },
  ],
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    // The WebKit pin (T-587, D-528): the S5 interaction spec doubles
    // as the WebKit hit-test pin — cell content overflows its fixed
    // box (NFR-022 floors + the native select chrome) and a later
    // sibling's box painted over the spill; WebKit put the "+"
    // affordance's click center exactly on the neighbor's edge. The
    // chromium project is untouched; the servers are shared (one
    // webServer start per run serves both projects).
    //
    // LOCAL-ONLY for now: the spread contributes the project off CI —
    // CI's e2e job installs chromium only (ci.yml `playwright install
    // --with-deps chromium`) and .github/** is outside this task's
    // zone, so a committed CI-on webkit project would red on a missing
    // executable. Recorded cost of bringing it into CI (D-528): the
    // webkit browser install (~90 MB + system deps) and the S5 spec's
    // three tests (~1 min on the already-started set-S server) — a
    // follow-up task owns the workflow edit.
    ...(process.env.CI
      ? []
      : [
          {
            name: 'webkit',
            testMatch: /s5-edit-variants\.spec\.ts/,
            use: { ...devices['Desktop Safari'] },
          },
        ]),
  ],
})
