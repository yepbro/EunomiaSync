/*
 * Seed archived projects (T-366): the frozen prototype's demo list
 * (docs/prototype/app.js ARCHIVED, ~4164) typed by ./types.ts. The
 * demo stores `addedVia` as display wording; the seed carries the
 * origin value instead and the rendering maps it to the same two
 * wordings the settings modal's "Added" row uses.
 *
 * T-166's behavior card widened the rows onto the facts the restore
 * flow consumes: each demo row carries an `id` shaped like the wire's
 * DB-002 UUIDv7 (these name NO mock fixture row — restoring one in the
 * dev gallery drives the real command and lands the mock's typed
 * unknown-id refusal in the window's error region), and `color` moved
 * from the demo's raw hex onto the DB-040 member vocabulary (T-146;
 * the hues match the demo's values: #8b5cf6 → violet, #f59e0b →
 * amber, #06b6d4 → cyan).
 */

import type { ArchivedProject } from './types'

/** The demo archived projects, in the demo's order. */
export const archivedProjects: readonly ArchivedProject[] = [
  {
    id: '0195ae7e-8a10-7cc1-bc21-3f6d5a9e4b01',
    name: 'old-crm',
    path: '~/projects/legacy/old-crm',
    color: 'violet',
    archivedAt: '3 Nov 2026',
    origin: 'scan',
  },
  {
    id: '0195ae7e-8a10-7cc1-bc21-3f6d5a9e4b02',
    name: 'legacy-parser',
    path: '~/projects/legacy/legacy-parser',
    color: 'amber',
    archivedAt: '28 Oct 2026',
    origin: 'manual',
  },
  {
    id: '0195ae7e-8a10-7cc1-bc21-3f6d5a9e4b03',
    name: 'wiki-bot',
    path: '~/projects/apps/wiki-bot',
    color: 'cyan',
    archivedAt: '12 Oct 2026',
    origin: 'scan',
  },
]
