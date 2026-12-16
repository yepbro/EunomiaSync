# EunomiaSync — Agent Instructions Manager

EunomiaSync helps developers maintain accurate and up-to-date `AGENTS.md` files across multiple projects. It brings shared instructions and project-specific variations into one manageable system, accounting for differences in tech stacks, development methodologies, conventions, and workflows. It also makes it easy to introduce new rules across all relevant projects without manually updating each file.

It is a cross-platform desktop client built in Rust, running natively on Windows, macOS, and Linux.

<p align="center">
  <img src="logo.png" alt="EunomiaSync — Agent Instructions Manager" width="100%">
</p>

### Why the name EunomiaSync?

**Eunomia** comes from Greek mythology and represents good order, sound governance, and the proper arrangement of things.

This reflects the core purpose of the application: bringing order to a growing collection of project instructions, keeping shared rules consistent while respecting the unique needs of each project.

**Sync** represents keeping `AGENTS.md` files across projects aligned with their source instructions, making it easy to roll out new rules and keep everything up to date as projects evolve.

Together, **EunomiaSync** represents order, consistency, and effortless rule management across multiple projects — without forcing them all to follow exactly the same rules.

### Tech Stack

| Component         | Technology         |
| ----------------- | ------------------ |
| Backend           | Rust               |
| Desktop framework | Tauri 2            |
| Frontend          | Vue 3 + TypeScript |
| UI                | Tailwind CSS       |
| Database          | SQLite             |
| Markdown          | pulldown-cmark     |
| Diff              | similar            |
| File watching     | notify             |
| Config            | serde + TOML       |

### Development without Rust (mock IPC)

The whole frontend talks to Tauri through one facade, `src/ipc`, and that
facade can swap the real backend for an in-browser mock layer backed by
deterministic fixtures — no Rust, no database, just `pnpm`:

```sh
VITE_IPC_MOCK=1 pnpm dev              # UI in a plain browser, mock backend
VITE_IPC_MOCK=1 VITE_IPC_FIXTURES=l pnpm dev   # spec §12.2 set L (500 projects /
                                        # 1000 instructions / 100 000 assignments) for scroll work
pnpm e2e                              # Playwright, mock-backed (playwright.config.ts
                                        # passes the flag to its Vite dev server)
pnpm run e2e e2e/smoke.spec.ts        # targeted run: pass files directly, NO `--`
                                        # (`pnpm run e2e -- <files>` leaves a literal `--`;
                                        # Playwright swallows everything after it, so the
                                        # full suite runs and filters/options are ignored)
                                        # or: pnpm exec playwright test <files>
pnpm exec playwright install webkit   # one-time: the local webkit pin (the
                                        # playwright.config.ts webkit project) needs the
                                        # browser; without it that project fails at launch
```

- `VITE_IPC_MOCK=1` — every generated command in `src/bindings.ts` is served
  by the mock layer (`src/ipc/mock/`); writes mutate an in-memory store that
  reads back honestly, and error arms reject with the §7.10 `AppError` shape.
  Component tests run under this flag automatically (`test.env` in
  `vite.config.ts`). Unset (production, `tauri dev`), the real commands run.
- `VITE_IPC_FIXTURES` — which fixture profile the mock store builds: `s`
  (default), `m` or `l` (spec §12.2 sets), `z` (the zero-column world —
  no active projects, one archived row; the shell's empty state). Fixtures
  are seeded and reproducible: the same profile always yields the same data.
- **Adding data**: extend the generator (`src/ipc/fixtures/generator.ts`) —
  profiles are plain objects; `resetMockState(profile)` in tests seeds a
  custom world. A command added to `bindings.ts` must gain a mock in
  `src/ipc/mock/commands.ts` (the typecheck enforces it) and fixtures to
  serve.

Components never call `invoke()` directly and never import
`src/bindings.ts` — everything goes through `src/ipc` (D-003).

### Real-IPC smoke runs (the desktop app)

The scenario runs S1–S7, S9, S10 have real-IPC halves the mock cannot
reach (docs/manual-smoke.md): the desktop app driving the real
commands, the real database writes and the real file syncs.
`scripts/real-ipc-session.sh` is the scripted form of that run — one
synchronous call per scenario (DECISIONS.md D-472):

```sh
scripts/real-ipc-session.sh scripts/real-ipc/smoke-s3b.sh    # S3b's halves
scripts/real-ipc-session.sh scripts/real-ipc/smoke-s4-s6.sh  # S4's and S6's halves
# S6's fault arm (the staged refusal and the recovery walk):
scripts/real-ipc-session.sh scripts/real-ipc/smoke-s6-fault.sh
scripts/real-ipc-session.sh scripts/real-ipc/smoke-s5.sh     # S5's halves
scripts/real-ipc-session.sh scripts/real-ipc/smoke-s7.sh     # S7's full run
scripts/real-ipc-session.sh scripts/real-ipc/smoke-s9.sh     # S9's halves
scripts/real-ipc-session.sh scripts/real-ipc/smoke-s10.sh    # S10's backup failure
# The two-launch sessions (T-551/D-495 — the first launch leaves the
# world, the second reads it cold: §9.4's confirm arm and the
# mid-run Cancel walk / S10's cold-start read):
scripts/real-ipc-session.sh scripts/real-ipc/smoke-s7-confirm.sh
scripts/real-ipc-session.sh scripts/real-ipc/smoke-s10-coldstart.sh
```

- **Port rule**: the session builds the dev binary against a DEDICATED
  port (default 1429, next-free fallback) — never 1420, the mock
  servers' port. The dev URL is embedded at compile time
  (`TAURI_CONFIG` merge; the rebuild is automatic), so the app loads
  the session's own Vite server even when a foreign server holds 1420.
- **Isolation**: the app runs with its own `XDG_DATA_HOME`
  (the scratch data directory under `target/real-ipc-smoke/`) and
  inside its own `dbus-run-session`, so a running user instance and
  the user's data directory are never touched.
- **Driving**: the scenario walks the app through its accessibility
  tree (`scripts/real-ipc/a11y-drive.py` over AT-SPI — the controls'
  aria labels are the driver names), not through blind coordinates;
  the frame grabs and tree dumps land in the scenario's `shots/`
  directory as the evidence, and the state assertions read the live
  SQLite database, the synced files or the app's own journal/log.
  Text the a11y tree cannot name on WebKitGTK (span/table text) is
  read from the frames by tesseract — the automated read of the
  visual evidence, never a state oracle; and S7's mid-run
  close-confirmation is driven by the WM protocol message itself
  (`scripts/real-ipc/wm-close.py`).
- **Prerequisites**: Xvfb, x11-utils (xwininfo/xdpyinfo),
  xautomation (xte), ffmpeg, sqlite3, dbus (dbus-run-session, gdbus),
  tesseract and python3-gi with the Atspi bindings — plus python3-pil
  for the live-desktop form's frame reads; the launchers' preflights
  name anything missing.
- **Scenarios**: `smoke-s3b.sh`, `smoke-s4-s6.sh`, `smoke-s5.sh`,
  `smoke-s7.sh`, `smoke-s9.sh` and `smoke-s10.sh` seed their world
  through the store's own migrations (crates/eunomia-store/migrations/)
  plus INSERT rows, then walk the checklist steps; a scenario's exit
  status is its verdict. New scenarios follow the same `stage`/`run`
  contract (the launcher's header documents it). A scenario whose
  branches need a restart declares a multi-launch session in its
  `stage` hook (a positive integer in `<scratch>/launches`): the
  session relaunches the app that many times inside the one
  Vite/Xvfb/D-Bus world, each launch re-runs the readiness gates and
  calls the run hook with `SMOKE_LAUNCH` in the environment, and the
  session fails if any launch's run failed — `smoke-s7-confirm.sh`
  and `smoke-s10-coldstart.sh` are the two-launch walkers (§9.4's
  confirm arm with the mid-run Cancel walk, and S10's cold-start
  read; DECISIONS.md D-495).
- **Live-desktop form** (`scripts/real-ipc/live/live-session.sh <label>`,
  DECISIONS.md D-505): the live-desktop sibling of the launcher above —
  the same app, the same dedicated-port dev build, private D-Bus
  session and isolated `XDG_DATA_HOME`, but launched against the
  machine's REAL Wayland session (the login session's XWayland `:0`
  plus its auth file, `GDK_BACKEND=x11`) instead of Xvfb: the engine
  the release runs, composited by mutter. One synchronous call builds,
  stages a minimal seeded world and walks the minimal live smoke —
  launched app's own window up (pid-tied), the grid entering the a11y
  tree, the lesson-8 focus step, a NON-BLANK window frame with its
  body region gated (the toolbar-only shape fails), the tree dump,
  the static-text walk and the seeded-row probe — failing on the
  first broken step; the evidence lands under
  `target/live-smoke/<label>/`. The live-only
  protocol (window-scoped XGetImage frames, the subtree-size
  application-node pick, no synthetic keys) is recorded in the
  `live/` scripts' headers with their D-references (D-479/D-485). The
  Xvfb scenarios above stay the default smoke form; the live form is
  the engine check for tasks that need the real compositor.
- **Focus-verdict pin** (`python3 scripts/real-ipc/a11y-focus-pin.py`,
  DECISIONS.md D-507, D-510): the bus-free regression pin of the a11y
  focus verdict's classes (D-503/T-573, the success shoulders T-578) —
  a stub harness that drives the real `a11y-drive.py` `focus` command
  in a child process with only `matches` stubbed (no bridge, no app,
  no bus; python3-gi is the only prerequisite) and asserts BOTH the
  exit code and the reason line of all five arms: seen-then-flap
  answers rc 3 with the seen-reason, budget-ends-on-transient answers
  rc 3 with the budget-ended reason, clean-empty answers rc 1 NO
  MATCH, grab-succeeds answers rc 0 grabbed, press-refused answers
  rc 2 with the refused press. Run it after any `a11y-drive.py`
  refactor: exit 0 means all five arms are pinned (~13 s); a class
  merge or a reason swap reddens exactly the arms whose contract
  broke.

## Localization

The UI is localized with vue-i18n (spec UI-020): one catalog per locale
under `src/locales/` (`en.json` today — the app's single locale), wired in
Composition API mode (`legacy: false`) by `src/i18n/index.ts`. Keys live
in a nested namespace per UI feature (`app.title`,
`app.trackedProjects`; later screens add `project.*`, `library.*`, …),
pluralization uses vue-i18n's pipe plural forms (`zero | one | other`
for English), parameters interpolate as `{name}`, and counts go through
the composer's `n()` so numbers format per locale (1,000).

Every user-visible string in a `.vue` template must come from a key: the
`eunomia/no-raw-ui-text` ESLint rule (eslint.config.js) fails lint on
raw template text, on literals of user-facing attributes (`alt`,
`title`, `placeholder`, `aria-label`, …), and on string-literal
interpolations (`{{ 'Save' }}`) — including copy prefixes around
interpolations like `v{{ version }}` (use a message with a placeholder
instead). The rule is pinned by `src/i18n/no-raw-ui-text.spec.ts`, and
key typos (a missing key renders as the literal key string) are caught
by the catalog-coverage test in `src/i18n/i18n.spec.ts`.

## License

EunomiaSync is dual-licensed under your choice of:

- MIT License ([LICENSE-MIT](LICENSE-MIT))
- Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE))
