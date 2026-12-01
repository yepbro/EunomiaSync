/*
 * The seed bundle (T-363): the one import point for the mock data —
 * only containers may import it (App.vue, DevGallery.vue); components
 * take props. The family cards T-364…T-367 extend the modules here
 * with their screens' data (T-364 matrix, T-365 history/preview,
 * T-366 scan/archived/exclusions/backups/file-preview, T-367 the sync
 * summary, activity, help and about).
 *
 * The bundle reaches the app through a DEV-only dynamic import
 * (App.vue), so the whole directory is absent from the production
 * bundle; the build's dist/ grep is the proof (T-363's record in
 * DECISIONS.md).
 */

export * from './types'
export * from './projects'
export * from './library'
export * from './assignments'
/* The settings family's demo data left with T-206: the Settings
   window is live over the settings store (D-317 reading 1) — the §6.5
   map is the wire's, the range table is the store's own
   (stores/settings/types, D-284), and the demo range-error state had
   no renderer left (the range-error arm is T-207's). */
/* The library family's history demo died with T-195: the panel is
   live over the wire (LIB-026/027) and its view-models are the
   library store's own (D-303 reading 1). The editor Preview's static
   sample (preview.ts) left with T-190: the tab renders
   markdown_preview's real output (D-265). */
/* The projects family's additions (T-366): the archived projects and
   the file-preview sample. The scan walk's end state left with T-158
   — the window is live over the wire (D-295 reading 10). The
   Backups-tab rows left with T-164: the tab reads its own page
   through the paged `backups_list` (D-308), so the demo display
   strings had no renderer left. The exclusions left with T-167: the
   window reads its own `exclusions_list` (D-310 reading 1), and the
   confirm's showcase names a literal demo path. The archived projects
   left with T-439: the window reads the projects store's
   include_archived list (D-396 readings 1/3 — the ExcludedShowcase
   posture; the gallery stages the fixture world), and the confirm's
   showcase names a literal demo name. */
/* The sync summary/pending demo rows left with T-203: the summary
   window is live over the sync store's `lastRun` (the run's own answer
   and the `sync_last_result` fold — D-357 reading 1), and the pending
   view's live window is UnsyncedChangesDialog since T-200 — the
   gallery's entries stage the real mock world (the HistoryShowcase
   posture), so the static rows had no renderer left. The row TYPES
   live in stores/sync/types (the seed re-export left with them —
   nothing in the seed reads the shapes anymore). */
/* The file-preview sample left with T-359: the window reads its own
   `project_build_preview` and renders markdown_preview's real output
   (MAIN-033, the M2 pipeline ruling) — the static ALG-020/022 blocks
   had no renderer left (the editor Preview sample's T-190 precedent). */
/* The service screens' additions (T-367): the sync summary's demo rows
   left with T-203 (see the note above — the windows are live over the
   stores). (The activity log's seed left with T-213: the live window
   serves the mock fixtures; the help corpus's typed blocks left with
   T-214 — the articles are app-resources Markdown in
   src/components/help/articles/, D-306 reading 2. The About facts
   left with T-212: the window reads its own `app_info` (D-326 reading
   1), the static pair moved to components/about/about-facts (D-326
   reading 3), and the update-metadata pair was already unconsumed —
   the update demo verdicts live in the mock state.) The sync panel's
   static pair (the last-sync stamp string and the derived dirty
   count) left with T-199: the panel is live over the sync store's
   own facts (D-339), not the seed's display strings. */
