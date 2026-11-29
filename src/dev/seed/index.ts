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
export * from './settings'
/* The library family's addition (T-365): the history panel's demo
   revisions. The editor Preview's static sample (preview.ts) left
   with T-190: the tab renders markdown_preview's real output
   (D-265). */
export * from './history'
/* The projects family's additions (T-366): the archived projects, the
   exclusions, the Backups-tab rows and the file-preview sample. The
   scan walk's end state left with T-158 — the window is live over the
   wire (D-295 reading 10). */
export * from './archived'
export * from './exclusions'
export * from './backups'
export * from './file-preview'
/* The service screens' additions (T-367): the sync summary and pending
   rows, the help articles and the About facts. (The activity log's
   seed left with T-213: the live window serves the mock fixtures.) */
export * from './sync'
export * from './help'
export * from './about'
